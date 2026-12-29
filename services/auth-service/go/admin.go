package main

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func adminRoutes(add registrar) {
	add("GET /api/v1/admin/users", admin, func(q *request) (any, error) { return q.list("SELECT " + profileFields + " FROM users") })
	add("POST /api/v1/admin/users", admin, (*request).adminCreate)
	add("PUT /api/v1/admin/users/{id}", admin, (*request).adminUpdate)
	add("DELETE /api/v1/admin/users/{id}", admin, (*request).adminDelete)
	add("GET /api/v1/admin/health", admin, (*request).health)
	add("GET /api/v1/admin/health-check", admin, (*request).services)
	add("GET /api/v1/admin/analytics/growth", admin, (*request).growth)
	add("GET /api/v1/admin/operations/cases", admin, (*request).operations)
	add("PATCH /api/v1/admin/operations/cases/{id}", admin, (*request).updateCase)
	add("GET /api/v1/admin/operations/audit", admin, (*request).operations)
	add("GET /api/v1/admin/operations/notification-failures", admin, (*request).failures)
}

func (q *request) adminCreate() (any, error) {
	b := q.body
	if !validEmail(b.str("email")) {
		return nil, bad("Invalid email")
	}
	hash, err := hashPassword(b.str("password"))
	if err != nil {
		return nil, err
	}
	var id string
	err = q.row(`INSERT INTO users(email,hashed_password,full_name,role,is_active,is_verified)
 VALUES($1,$2,$3,coalesce($4,'ROLE_USER'),true,true) RETURNING id::text`, b["email"], hash, b["full_name"], b["role"]).Scan(&id)
	if err != nil {
		return nil, err
	}
	return q.one("SELECT "+profileFields+" FROM users WHERE id=$1", id)
}

func (q *request) adminUpdate() (any, error) {
	id := q.r.PathValue("id")
	b := q.body
	if b["role"] != nil && strings.TrimSpace(b.str("role")) == "" {
		return nil, bad("Role cannot be empty")
	}
	if _, ok := b["is_active"].(bool); !ok && b["is_active"] != nil {
		return nil, bad("Invalid is_active")
	}
	number, err := phone(b["phone_number"], false)
	if err != nil {
		return nil, err
	}
	err = q.exec(`UPDATE users SET full_name=coalesce($2,full_name),phone_number=CASE WHEN $3 THEN $4 ELSE phone_number END,
 is_active=coalesce($5,is_active),role=coalesce($6,role),updated_at=now() WHERE id=$1`, id, b["full_name"], b.has("phone_number"), number, b["is_active"], b["role"])
	if err != nil {
		return nil, err
	}
	return q.one("SELECT "+profileFields+" FROM users WHERE id=$1", id)
}

func (q *request) health() (any, error) {
	result, err := q.one(`SELECT extract(epoch FROM now()-pg_postmaster_start_time()) AS uptime_seconds,
 (SELECT count(*) FROM pg_stat_activity WHERE state='active') AS active_connections,'UP' AS status`)
	if err != nil {
		return object{"status": "DOWN"}, nil
	}
	return result, nil
}

func (q *request) services() (any, error) {
	names := []string{"auth", "ride", "gps", "websocket", "chat", "ai", "routing", "media", "notification"}
	type report struct{ name, status string }
	results := make(chan report, len(names))
	ctx, cancel := context.WithTimeout(q.ctx, 3*time.Second)
	defer cancel()
	for i, name := range names {
		go func() {
			service := name + "-service"
			item := report{service, "DOWN"}
			defer func() { results <- item }()
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("http://%s:%d/", service, 8081+i), nil)
			if err != nil {
				return
			}
			if resp, err := http.DefaultClient.Do(req); err == nil {
				resp.Body.Close()
				item.status = "UP"
			}
		}()
	}
	status := object{}
	for range names {
		r := <-results
		status[r.name] = r.status
	}
	return status, nil
}

func (q *request) growth() (any, error) {
	raw := q.r.URL.Query().Get("days")
	if raw == "" {
		raw = "7"
	}
	days, err := strconv.ParseInt(raw, 10, 32)
	if err != nil {
		return nil, bad("Invalid days")
	}
	return q.list(`SELECT to_char(created_at,'YYYY-MM-DD') AS date,count(id) AS count
 FROM users WHERE created_at>=now()-make_interval(days=>$1) GROUP BY 1 ORDER BY 1`, int(days))
}

func caseStatus(s string) bool {
	return s == "OPEN" || s == "IN_REVIEW" || s == "RESOLVED" || s == "REJECTED"
}

func (q *request) operations() (any, error) {
	args := q.r.URL.Query()
	raw := args.Get("page")
	if raw == "" {
		raw = "0"
	}
	page, err := strconv.Atoi(raw)
	if err != nil || page < 0 || page > 100000 {
		return nil, bad("Invalid page")
	}
	selectFields := "id,actor_id,action,target_id,detail,created_at"
	from := " FROM audit_log"
	params := []any{}
	if strings.HasSuffix(q.r.URL.Path, "/cases") {
		status := args.Get("status")
		if status == "" {
			status = "OPEN"
		}
		if !caseStatus(status) {
			return nil, bad("Invalid case status")
		}
		selectFields = "id,user_id,category,subject,reference,description,status,resolution,created_at,updated_at"
		from = " FROM support_cases WHERE status=$1"
		params = append(params, status)
	}
	items, err := q.list("SELECT "+selectFields+from+" ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET "+strconv.Itoa(page*25), params...)
	if err != nil || !strings.EqualFold(args.Get("paginate"), "true") {
		return items, err
	}
	var pages int
	err = q.row("SELECT (count(*)+24)/25"+from, params...).Scan(&pages)
	return object{"items": items, "page_count": pages}, err
}

func (q *request) updateCase() (any, error) {
	id := q.r.PathValue("id")
	status := q.body.str("status")
	resolution := strings.TrimSpace(q.body.str("resolution"))
	if resolution == "" || textLength(resolution) > 2000 {
		return nil, bad("Required text is missing or too long")
	}
	if !caseStatus(status) {
		return nil, bad("Invalid case status")
	}
	tag, err := q.db.Exec(q.ctx, "UPDATE support_cases SET status=$2,resolution=$3,updated_at=now() WHERE id=$1", id, status, resolution)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, reject(404, "Case not found")
	}
	return object{"status": status}, q.audit("CASE_"+status, id, resolution)
}

func (q *request) failures() (any, error) {
	return q.list(`SELECT id,topic,error_count,created_at,CASE WHEN published THEN 'HANDED_OFF' ELSE 'RETRYING' END AS delivery_state
 FROM outbox_events WHERE error_count>0 AND topic IN ` + mailTopics + " ORDER BY created_at DESC LIMIT 100")
}

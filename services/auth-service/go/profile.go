package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func profileRoutes(add registrar) {
	add("GET /api/v1/users/me", authenticated, (*request).profile)
	add("PATCH /api/v1/users/me", authenticated, (*request).updateProfile)
	add("POST /api/v1/users/me/change-password", authenticated, (*request).changePassword)
	add("GET /api/v1/users/me/motorcycles", authenticated, (*request).motorcycles)
	add("POST /api/v1/users/me/motorcycles", authenticated, (*request).saveBike)
	add("PUT /api/v1/users/me/motorcycles/{id}", authenticated, (*request).saveBike)
	add("DELETE /api/v1/users/me/motorcycles/{id}", authenticated, (*request).deleteBike)
	add("GET /api/v1/users/me/emergency-contacts", authenticated, (*request).contacts)
	add("POST /api/v1/users/me/emergency-contacts", authenticated, (*request).saveContact)
	add("PUT /api/v1/users/me/emergency-contacts/{id}", authenticated, (*request).saveContact)
	add("DELETE /api/v1/users/me/emergency-contacts/{id}", authenticated, (*request).deleteContact)
}

func (q *request) byEmail() (any, error) {
	email := q.r.URL.Query().Get("email")
	if email == "" {
		return nil, bad("Email required")
	}
	return q.one("SELECT "+profileFields+" FROM users WHERE email=$1", email)
}

func (q *request) batch() (any, error) {
	ids := []string{}
	if !q.r.URL.Query().Has("ids") {
		return nil, bad("IDs required")
	}
	for _, items := range q.r.URL.Query()["ids"] {
		for item := range strings.SplitSeq(items, ",") {
			if item == "" {
				continue
			}
			id, err := uuid.Parse(strings.TrimSpace(item))
			if err != nil {
				return nil, bad("Invalid user ID")
			}
			ids = append(ids, id.String())
		}
	}
	return q.list("SELECT "+profileFields+" FROM users WHERE id=ANY($1::text[]::uuid[])", ids)
}

func (q *request) updateProfile() (any, error) {
	b := q.body
	if b["full_name"] != nil && strings.TrimSpace(b.str("full_name")) == "" {
		return nil, bad("Full name is required")
	}
	for field, n := range map[string]int{"full_name": 255, "avatar_url": 2048, "nationality": 255, "blood_group": 50, "gender": 50, "address": 4000} {
		if textLength(b.str(field)) > n {
			return nil, bad("Invalid " + field)
		}
	}
	if raw := b.str("avatar_url"); strings.TrimSpace(raw) != "" {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || strings.ContainsAny(raw, " \t\n\r") {
			return nil, bad("Avatar must be an HTTP or HTTPS URL")
		}
	}
	if b["date_of_birth"] != nil {
		birth, err := time.Parse(time.DateOnly, b.str("date_of_birth"))
		if err != nil || birth.After(time.Now()) {
			return nil, bad("Invalid date of birth")
		}
	}
	number, err := phone(b["phone_number"], false)
	if err != nil {
		return nil, err
	}
	err = q.exec(`UPDATE users SET full_name=coalesce($2,full_name),avatar_url=coalesce($3,avatar_url),
 nationality=coalesce($4,nationality),blood_group=coalesce($5,blood_group),gender=coalesce($6,gender),address=coalesce($7,address),
 phone_number=CASE WHEN $8 THEN $9 ELSE phone_number END,
 date_of_birth=CASE WHEN $10 THEN $11::text::date ELSE date_of_birth END,updated_at=now() WHERE id=$1`,
		q.user, b["full_name"], b["avatar_url"], b["nationality"], b["blood_group"], b["gender"], b["address"], b.has("phone_number"), number, b.has("date_of_birth"), b["date_of_birth"])
	if err != nil {
		return nil, err
	}
	return q.profile()
}

func (q *request) changePassword() (any, error) {
	var hash string
	if err := q.row("SELECT hashed_password FROM users WHERE id=$1 FOR UPDATE", q.user).Scan(&hash); err != nil {
		return nil, err
	}
	current := q.body.str("current_password")
	if !matches(hash, current) {
		return nil, bad("Incorrect current password")
	}
	if current == q.body.str("new_password") {
		return nil, bad("Choose a different new password")
	}
	return message("Password changed successfully"), q.replacePassword()
}

const bikes = `SELECT id,user_id,make,model,license_plate,color,is_primary,owner_name,
 CASE WHEN year BETWEEN 1885 AND extract(year FROM now())+1 THEN year END AS year,
 CASE WHEN displacement_cc BETWEEN 1 AND 10000 THEN displacement_cc END AS engine_cc
 FROM motorcycles WHERE user_id=$1`
const contacts = "SELECT id,user_id,name,relationship,phone_number FROM emergency_contacts WHERE user_id=$1"

func (q *request) motorcycles() (any, error) { return q.list(bikes, q.user) }
func (q *request) contacts() (any, error)    { return q.list(contacts, q.user) }

func (b object) number(field string, min, max int64) (any, error) {
	if b[field] == nil {
		return nil, nil
	}
	n, ok := b[field].(json.Number)
	if ok {
		value, err := n.Int64()
		if err == nil && value >= min && value <= max {
			return int(value), nil
		}
	}
	return nil, bad(fmt.Sprintf("%s must be a whole number between %d and %d, or null.", field, min, max))
}

func (q *request) saveBike() (any, error) {
	b := q.body
	if strings.TrimSpace(b.str("make")) == "" || strings.TrimSpace(b.str("model")) == "" {
		return nil, bad("Make and model are required")
	}
	year, err := b.number("year", 1885, int64(time.Now().UTC().Year()+1))
	if err != nil {
		return nil, err
	}
	cc, err := b.number("engine_cc", 1, 10000)
	if err != nil {
		return nil, err
	}
	if _, ok := b["is_primary"].(bool); !ok && b["is_primary"] != nil {
		return nil, bad("Invalid is_primary")
	}
	if err = q.lockUser(); err != nil {
		return nil, err
	}
	if b["is_primary"] == true {
		if err = q.exec("UPDATE motorcycles SET is_primary=false,updated_at=now() WHERE user_id=$1 AND is_primary", q.user); err != nil {
			return nil, err
		}
	}
	args := []any{q.user, b["make"], b["model"], year, b["license_plate"], b["color"], cc, b["is_primary"], b["owner_name"]}
	id := q.r.PathValue("id")
	if id == "" {
		err = q.row(`INSERT INTO motorcycles(user_id,make,model,year,license_plate,color,displacement_cc,is_primary,owner_name)
 VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8,false),$9) RETURNING id::text`, args...).Scan(&id)
	} else {
		args = append(args, id, b.has("year"), b.has("license_plate"), b.has("color"), b.has("engine_cc"), b.has("owner_name"))
		err = q.row(`UPDATE motorcycles SET make=$2,model=$3,year=CASE WHEN $11 THEN $4 ELSE year END,
 license_plate=CASE WHEN $12 THEN $5 ELSE license_plate END,color=CASE WHEN $13 THEN $6 ELSE color END,
 displacement_cc=CASE WHEN $14 THEN $7 ELSE displacement_cc END,is_primary=coalesce($8,is_primary),
 owner_name=CASE WHEN $15 THEN $9 ELSE owner_name END,updated_at=now() WHERE user_id=$1 AND id=$10 RETURNING id::text`, args...).Scan(&id)
	}
	if err != nil {
		return nil, err
	}
	return q.one(bikes+" AND id=$2", q.user, id)
}

func (q *request) saveContact() (any, error) {
	id := q.r.PathValue("id")
	b := q.body
	if strings.TrimSpace(b.str("name")) == "" {
		return nil, bad("Name required")
	}
	number, err := phone(b["phone_number"], true)
	if err != nil {
		return nil, err
	}
	if err = q.lockUser(); err != nil {
		return nil, err
	}
	rows, err := q.db.Query(q.ctx, "SELECT phone_number FROM emergency_contacts WHERE user_id=$1 AND id::text<>$2", q.user, id)
	if err != nil {
		return nil, err
	}
	existing, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	for _, n := range existing {
		if canonicalPhone(n) == number {
			return nil, reject(409, "phone_number: This number is already saved in your safety contacts.")
		}
	}
	if id == "" {
		err = q.row("INSERT INTO emergency_contacts(user_id,name,relationship,phone_number) VALUES($1,$2,$3,$4) RETURNING id::text", q.user, b["name"], b["relationship"], number).Scan(&id)
	} else {
		err = q.exec("UPDATE emergency_contacts SET name=$3,relationship=$4,phone_number=$5 WHERE user_id=$1 AND id=$2", q.user, id, b["name"], b["relationship"], number)
	}
	if err != nil {
		return nil, err
	}
	return q.one(contacts+" AND id=$2", q.user, id)
}

func (q *request) deleteBike() (any, error) {
	return nil, q.row("DELETE FROM motorcycles WHERE user_id=$1 AND id=$2 RETURNING 1", q.user, q.r.PathValue("id")).Scan(new(int))
}
func (q *request) deleteContact() (any, error) {
	return nil, q.row("DELETE FROM emergency_contacts WHERE user_id=$1 AND id=$2 RETURNING 1", q.user, q.r.PathValue("id")).Scan(new(int))
}

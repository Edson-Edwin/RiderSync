package main

import (
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func accountRoutes(add registrar) {
	add("GET /api/v1/users/me/sessions", authenticated, (*request).sessions)
	add("DELETE /api/v1/users/me/sessions/{id}", authenticated, (*request).revoke)
	add("GET /api/v1/users/me/security-events", authenticated, (*request).events)
	add("GET /api/v1/users/me/mfa", authenticated, (*request).mfaStatus)
	add("POST /api/v1/users/me/mfa/setup", authenticated, (*request).setupMFA)
	add("POST /api/v1/users/me/mfa/enable", authenticated, (*request).enableMFA)
	add("POST /api/v1/users/me/mfa/disable", authenticated, (*request).disableMFA)
	add("POST /api/v1/users/me/export", authenticated, (*request).export)
	add("GET /api/v1/users/me/support-cases", authenticated, (*request).cases)
	add("POST /api/v1/users/me/support-cases", authenticated, (*request).createCase)
	add("POST /api/v1/users/me/deletion-request", authenticated, (*request).requestDeletion)
}

func (q *request) audit(action, target, detail string) error {
	return q.exec("INSERT INTO audit_log(id,actor_id,action,target_id,detail) VALUES(gen_random_uuid(),$1,$2,$3,$4)", q.user, action, target, detail)
}

func (q *request) sessions() (any, error) {
	return q.list(`SELECT id,user_agent,ip_address,created_at,last_used_at,expires_at FROM refresh_tokens
 WHERE user_id=$1 AND expires_at>now() ORDER BY last_used_at DESC LIMIT 100`, q.user)
}

func (q *request) revoke() (any, error) {
	if err := q.lockUser(); err != nil {
		return nil, err
	}
	id := q.r.PathValue("id")
	tag, err := q.db.Exec(q.ctx, "DELETE FROM refresh_tokens WHERE user_id=$1 AND id=$2", q.user, id)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, reject(404, "Session already expired or revoked")
	}
	return message("Session renewal revoked. Existing access expires automatically."), q.audit("SESSION_REVOKED", id, "Refresh access revoked")
}

func (q *request) events() (any, error) {
	return q.list("SELECT action,detail,created_at FROM audit_log WHERE actor_id=$1 ORDER BY created_at DESC LIMIT 50", q.user)
}

func (q *request) cases() (any, error) {
	return q.list(`SELECT id,category,subject,reference,description,status,resolution,created_at,updated_at
 FROM support_cases WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, q.user)
}

func (q *request) export() (any, error) {
	if err := q.confirmAccount(); err != nil {
		return nil, err
	}
	if err := q.audit("ACCOUNT_EXPORT", q.user, "Profile, garage, emergency contacts, security events and support cases exported"); err != nil {
		return nil, err
	}
	result := object{"exported_at": time.Now().UTC()}
	for name, read := range map[string]func() (any, error){"profile": q.profile, "motorcycles": q.motorcycles, "emergency_contacts": q.contacts, "security_events": q.events, "support_cases": q.cases} {
		data, err := read()
		if err != nil {
			return nil, err
		}
		result[name] = data
	}
	return result, nil
}

func (q *request) createCase() (any, error) {
	if err := q.securityLimit(); err != nil {
		return nil, err
	}
	b := q.body
	category := b.str("category")
	if !b.has("category") {
		category = "SUPPORT"
	}
	switch category {
	case "SUPPORT", "MODERATION", "DISPUTE":
	default:
		return nil, bad("Choose a valid support category")
	}
	subject, ref, desc := strings.TrimSpace(b.str("subject")), strings.TrimSpace(b.str("reference")), strings.TrimSpace(b.str("description"))
	if subject == "" || desc == "" || textLength(subject) > 160 || textLength(ref) > 200 || textLength(desc) > 4000 {
		return nil, bad("Required text is missing or too long")
	}
	return q.saveCase(category, subject, ref, desc)
}

func (q *request) saveCase(category, subject, reference, description string) (any, error) {
	id := uuid.NewString()
	err := q.exec("INSERT INTO support_cases(id,user_id,category,subject,reference,description) VALUES($1,$2,$3,$4,$5,$6)", id, q.user, category, subject, reference, description)
	if err != nil {
		return nil, err
	}
	return object{"id": id, "status": "OPEN"}, q.audit("CASE_OPENED", id, category)
}

func (q *request) requestDeletion() (any, error) {
	if err := q.confirmAccount(); err != nil {
		return nil, err
	}
	if q.body.str("confirmation") != "DELETE" {
		return nil, bad("Type DELETE to confirm your request")
	}
	if q.role == "ROLE_ADMIN" {
		return nil, reject(409, "Transfer administrator responsibilities before requesting account deletion")
	}
	existing, err := q.one("SELECT id,status FROM support_cases WHERE user_id=$1 AND category='ACCOUNT_DELETION' AND status IN ('OPEN','IN_REVIEW')", q.user)
	if !errors.Is(err, pgx.ErrNoRows) {
		return existing, err
	}
	return q.saveCase("ACCOUNT_DELETION", "Account deletion request", q.user, "The account owner requested deletion. Review active bookings, disputes and records requiring retention before removing account data.")
}

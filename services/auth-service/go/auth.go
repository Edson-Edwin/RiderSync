package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"math/big"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/nyaruka/phonenumbers"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

// Explicit projection shared by profile, authentication and internal lookups.
const profileFields = "id,email,full_name,phone_number,avatar_url,nationality,blood_group,gender,date_of_birth,address,is_active,is_verified,role,created_at"

func (q *request) profile() (any, error) {
	return q.one("SELECT "+profileFields+" FROM users WHERE id=$1", q.user)
}

func textLength(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:min(len(r), n)])
}

func validEmail(s string) bool {
	a, err := mail.ParseAddress(s)
	return err == nil && a.Address == s && len(s) <= 255
}

func hashPassword(p string) (string, error) {
	if strings.TrimSpace(p) == "" || textLength(p) < 6 {
		return "", bad("Password must contain at least 6 characters")
	}
	if len(p) > 72 {
		return "", bad("Password must be no more than 72 bytes")
	}
	b, err := bcrypt.GenerateFromPassword([]byte(p), bcrypt.DefaultCost)
	return string(b), err
}
func matches(hash, p string) bool {
	return len(p) > 0 && len(p) <= 72 && bcrypt.CompareHashAndPassword([]byte(hash), []byte(p)) == nil
}

var phonePattern = regexp.MustCompile(`^\+?[0-9 ()-]+$`)
var stripPhone = strings.NewReplacer(" ", "", "(", "", ")", "", "-", "")

func canonicalPhone(s string) string {
	if len(s) > 64 {
		return ""
	}
	s = strings.TrimSpace(s)
	if !phonePattern.MatchString(s) {
		return ""
	}
	digits := stripPhone.Replace(s)
	if strings.HasPrefix(digits, "00") {
		return ""
	}
	n, err := phonenumbers.Parse(digits, "IN")
	if err != nil || !phonenumbers.IsValidNumber(n) {
		return ""
	}
	return phonenumbers.Format(n, phonenumbers.E164)
}
func phone(input any, required bool) (any, error) {
	s, ok := input.(string)
	if !required && (input == nil || (ok && strings.TrimSpace(s) == "")) {
		return nil, nil
	}
	number := canonicalPhone(s)
	if number == "" {
		return nil, bad("phone_number: Enter a complete Indian number or an international number starting with + and its country code.")
	}
	return number, nil
}

func (q *request) lockEmail() (string, error) {
	email := q.body.str("email")
	if !validEmail(email) {
		return "", bad("Invalid email")
	}
	return email, q.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", email)
}

func (q *request) register() (any, error) {
	email, err := q.lockEmail()
	if err != nil {
		return nil, err
	}
	number, err := phone(q.body["phone_number"], false)
	if err != nil {
		return nil, err
	}
	var exists bool
	if err = q.row("SELECT EXISTS(SELECT 1 FROM users WHERE email=$1)", email).Scan(&exists); err != nil {
		return nil, err
	}
	if exists {
		return nil, bad("Email already registered")
	}
	if textLength(q.body.str("full_name")) > 255 {
		return nil, bad("Full name is too long")
	}
	hash, err := hashPassword(q.body.str("password"))
	if err != nil {
		return nil, err
	}
	pending, err := json.Marshal(object{"email": email, "phone_number": number, "full_name": q.body["full_name"], "password": hash})
	if err != nil {
		return nil, err
	}
	data := string(pending)
	return message("Registration pending. Your OTP email is queued for delivery. Enter the code when it arrives."), q.sendOTP(email, &data)
}

func (q *request) sendOTP(email string, pending *string) error {
	random, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return err
	}
	otp := random.Add(random, big.NewInt(100000)).String()
	hash, err := hashPassword(otp)
	if err != nil {
		return err
	}
	expiry := time.Now().UTC().Add(10 * time.Minute)
	err = q.exec(`INSERT INTO otp_tokens(id,email,hashed_otp,expires_at,pending_registration)
 VALUES(gen_random_uuid(),$1,$2,$3,$4) ON CONFLICT(email) DO UPDATE SET hashed_otp=excluded.hashed_otp,
 expires_at=excluded.expires_at,pending_registration=excluded.pending_registration,failed_attempts=0,created_at=now()`, email, hash, expiry, pending)
	if err != nil {
		return err
	}
	return q.enqueue("otp.requested", object{"email": email, "otp": otp, "expiresAt": expiry})
}

func (q *request) legacy(email string, pending *string) (*string, error) {
	if pending != nil {
		return pending, nil
	}
	text, err := q.redis.Get(q.ctx, "pending_user:"+email).Result()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	return &text, err
}

func (q *request) resend() (any, error) {
	email, err := q.lockEmail()
	if err != nil {
		return nil, err
	}
	var verified bool
	err = q.row("SELECT is_verified FROM users WHERE email=$1", email).Scan(&verified)
	exists := err == nil
	if !exists && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if verified {
		return nil, bad("Email is already verified.")
	}
	var pending *string
	err = q.row("SELECT pending_registration FROM otp_tokens WHERE email=$1", email).Scan(&pending)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	pending, err = q.legacy(email, pending)
	if err != nil {
		return nil, err
	}
	if pending == nil && !exists {
		return nil, reject(404, "No pending registration found for this email.")
	}
	return message("A new OTP email is queued for delivery. Use the latest code when it arrives."), q.sendOTP(email, pending)
}

var wrongOTP = bad("Invalid OTP. Use the newest code; earlier codes stop working after a resend.")

func (q *request) verify() (any, error) {
	email, err := q.lockEmail()
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(q.body.str("otp")) == "" {
		return nil, bad("OTP required")
	}
	var pending *string
	var hash string
	var expired bool
	var attempts int
	err = q.row("SELECT pending_registration,hashed_otp,expires_at<=clock_timestamp(),failed_attempts FROM otp_tokens WHERE email=$1 FOR UPDATE", email).Scan(&pending, &hash, &expired, &attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("No pending OTP verification found for this email.")
	}
	if err != nil {
		return nil, err
	}
	if expired {
		return nil, bad("OTP has expired. Please request a new one.")
	}
	if attempts >= 5 {
		return nil, reject(429, "Too many incorrect codes. Request a new OTP.")
	}
	if !matches(hash, q.body.str("otp")) {
		if err = q.exec("UPDATE otp_tokens SET failed_attempts=failed_attempts+1 WHERE email=$1", email); err != nil {
			return nil, err
		}
		return nil, wrongOTP
	}
	pending, err = q.legacy(email, pending)
	if err != nil {
		return nil, err
	}
	if pending == nil {
		var verified bool
		err = q.row("SELECT id::text,is_verified FROM users WHERE email=$1 FOR UPDATE", email).Scan(&q.user, &verified)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, bad("Registration session expired. Please register again.")
		}
		if err != nil {
			return nil, err
		}
		if verified {
			return nil, bad("Email is already verified.")
		}
		err = q.exec("UPDATE users SET is_verified=true,updated_at=now() WHERE id=$1", q.user)
	} else {
		var data object
		if json.Unmarshal([]byte(*pending), &data) != nil || data.str("email") != email {
			return nil, errors.New("invalid registration data")
		}
		var number any
		if n := canonicalPhone(data.str("phone_number")); n != "" {
			number = n
		}
		err = q.row(`INSERT INTO users(email,hashed_password,full_name,phone_number,is_active,is_verified)
 VALUES($1,$2,$3,$4,true,true) RETURNING id::text`, email, data.str("password"), data["full_name"], number).Scan(&q.user)
		if err != nil {
			return nil, err
		}
		err = q.enqueue("user.created", object{"userId": q.user, "email": email, "fullName": data["full_name"]})
	}
	if err != nil {
		return nil, err
	}
	if err = q.exec("DELETE FROM otp_tokens WHERE email=$1", email); err != nil {
		return nil, err
	}
	return q.issue("")
}

func (q *request) login() (any, error) {
	email := q.body.str("email")
	if !validEmail(email) || strings.TrimSpace(q.body.str("password")) == "" {
		return nil, bad("Email and password are required")
	}
	var active, verified bool
	var hash string
	err := q.row("SELECT id::text,hashed_password,is_active,is_verified FROM users WHERE email=$1 FOR UPDATE", email).Scan(&q.user, &hash, &active, &verified)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if !matches(hash, q.body.str("password")) {
		return nil, reject(401, "Invalid credentials")
	}
	if !active {
		return nil, reject(403, "Account is disabled")
	}
	if !verified {
		return nil, reject(403, "Verify your email before signing in.")
	}
	if err = q.verifyMFA(); err != nil {
		return nil, err
	}
	device := q.agent
	if device == "" {
		device = "Unknown device"
	}
	if err = q.audit("SIGN_IN", q.user, truncate(device, 500)); err != nil {
		return nil, err
	}
	if err = q.enqueue("security.login", object{"email": email, "device": device, "time": time.Now().UTC()}); err != nil {
		return nil, err
	}
	return q.issue("")
}

func (s *service) sign(profile object) (string, error) {
	now := time.Now()
	method := jwt.SigningMethodHS256
	if len(s.key) >= 64 {
		method = jwt.SigningMethodHS512
	} else if len(s.key) >= 48 {
		method = jwt.SigningMethodHS384
	}
	// Revocation is keyed by the encoded token. A second login in the same
	// second must have its own identity even with identical profile claims.
	return jwt.NewWithClaims(method, jwt.MapClaims{
		"jti": uuid.NewString(), "sub": profile["id"], "email": profile["email"],
		"role": profile["role"], "iat": now.Unix(), "exp": now.Add(s.ttl).Unix(),
	}).SignedString(s.key)
}

func (q *request) issue(previous string) (any, error) {
	profile, err := q.one("SELECT "+profileFields+" FROM users WHERE id=$1", q.user)
	if err != nil {
		return nil, err
	}
	token, err := q.sign(profile)
	if err != nil {
		return nil, err
	}
	refresh := uuid.NewString()
	if previous == "" {
		err = q.exec(`INSERT INTO refresh_tokens(id,user_id,token,ip_address,user_agent,expires_at)
 VALUES(gen_random_uuid(),$1,$2,$3,NULLIF($4,''),now()+interval '30 days')`, q.user, refresh, q.ip, q.agent)
	} else {
		tag, e := q.db.Exec(q.ctx, `UPDATE refresh_tokens SET token=$2,ip_address=$3,user_agent=NULLIF($4,''),expires_at=now()+interval '30 days',last_used_at=now()
 WHERE user_id=$1 AND token=$5 AND expires_at>clock_timestamp()`, q.user, refresh, q.ip, q.agent, previous)
		if e != nil {
			return nil, e
		}
		if tag.RowsAffected() != 1 {
			return nil, reject(401, "Invalid refresh token")
		}
	}
	if err != nil {
		return nil, err
	}
	result := object{"access_token": token, "token_type": "bearer"}
	if q.r.URL.Path != "/api/v1/auth/token" {
		result["refresh_token"] = refresh
		result["user"] = profile
	}
	return result, nil
}

func (q *request) refresh() (any, error) {
	previous := q.body.str("refresh_token")
	if strings.TrimSpace(previous) == "" {
		return nil, bad("Refresh token is required")
	}
	var expired, active bool
	err := q.row(`SELECT u.id::text,t.expires_at<=clock_timestamp(),u.is_active FROM refresh_tokens t
 JOIN users u ON t.user_id=u.id WHERE t.token=$1 FOR UPDATE OF u`, previous).Scan(&q.user, &expired, &active)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, reject(401, "Invalid refresh token")
	}
	if err != nil {
		return nil, err
	}
	if expired {
		return nil, reject(401, "Refresh token expired")
	}
	if !active {
		return nil, reject(403, "Account is disabled")
	}
	return q.issue(previous)
}

func (q *request) lockUser() error {
	return q.row("SELECT id::text FROM users WHERE id=$1 FOR UPDATE", q.user).Scan(&q.user)
}
func (q *request) revokeAll() error {
	return q.exec("DELETE FROM refresh_tokens WHERE user_id=$1", q.user)
}
func (q *request) logout() (any, error) {
	if err := q.lockUser(); err != nil {
		return nil, err
	}
	if err := q.revokeAll(); err != nil {
		return nil, err
	}
	if ttl := time.Until(q.expires); ttl > 0 {
		if err := q.redis.Set(q.ctx, "jwt:blacklist:"+q.bearer, "revoked", ttl).Err(); err != nil {
			return nil, err
		}
	}
	return message("Logged out successfully"), nil
}

func (q *request) resetRequest() (any, error) {
	email := q.body.str("email")
	if !validEmail(email) {
		return nil, bad("Invalid email")
	}
	token := uuid.NewString()
	expiry := time.Now().UTC().Add(time.Hour)
	tag, err := q.db.Exec(q.ctx, `INSERT INTO password_reset_tokens(user_id,token,expires_at)
 SELECT id,$2,$3 FROM users WHERE email=$1`, email, token, expiry)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 1 {
		err = q.enqueue("password.reset.requested", object{"email": email, "resetToken": token, "expiresAt": expiry})
	}
	return message("If this email is registered, password reset instructions have been sent."), err
}

func (q *request) resetConfirm() (any, error) {
	token := q.body.str("token")
	var expired bool
	err := q.row(`SELECT u.id::text,t.used OR t.expires_at<=clock_timestamp() FROM password_reset_tokens t JOIN users u ON t.user_id=u.id
 WHERE t.token=$1 FOR UPDATE OF u`, token).Scan(&q.user, &expired)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Invalid reset token")
	}
	if err != nil {
		return nil, err
	}
	if expired {
		return nil, bad("Expired or already used token")
	}
	tag, err := q.db.Exec(q.ctx, "UPDATE password_reset_tokens SET used=true WHERE token=$1 AND NOT used AND expires_at>clock_timestamp()", token)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, bad("Expired or already used token")
	}
	return message("Password reset successful"), q.replacePassword()
}

func (q *request) replacePassword() error {
	hash, err := hashPassword(q.body.str("new_password"))
	if err != nil {
		return err
	}
	if err = q.exec("UPDATE users SET hashed_password=$1,updated_at=now() WHERE id=$2", hash, q.user); err != nil {
		return err
	}
	return q.revokeAll()
}

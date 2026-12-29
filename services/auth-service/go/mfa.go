package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pquerna/otp/hotp"
)

// Match the persisted Java envelope: SHA-256 domain-separated AES key,
// 12-byte nonce followed by ciphertext and 16-byte authentication tag.
func (s *service) mfaCipher() (cipher.AEAD, error) {
	key := os.Getenv("MFA_ENCRYPTION_KEY")
	if key == "" {
		key = string(s.key)
	}
	digest := sha256.Sum256([]byte("ridersync-mfa-v1:" + key))
	block, err := aes.NewCipher(digest[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (s *service) seal(secret string) (string, error) {
	aead, err := s.mfaCipher()
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(aead.Seal(nil, nil, []byte(secret), nil)), nil
}

func (s *service) open(envelope string) (string, error) {
	unavailable := reject(503, "Authenticator configuration is unavailable. Contact support.")
	aead, err := s.mfaCipher()
	if err != nil {
		return "", unavailable
	}
	raw, err := base64.StdEncoding.DecodeString(envelope)
	if err != nil {
		return "", unavailable
	}
	plain, err := aead.Open(nil, nil, raw, nil)
	if err != nil {
		return "", unavailable
	}
	return string(plain), nil
}

func validCounter(secret, code string, previous int64, now time.Time) int64 {
	if len(code) != 6 {
		return -1
	}
	current := now.Unix() / 30
	for i := current - 1; i <= current+1; i++ {
		if i <= previous {
			continue
		}
		expected, err := hotp.GenerateCode(secret, uint64(i))
		if err == nil && subtle.ConstantTimeCompare([]byte(expected), []byte(code)) == 1 {
			return i
		}
	}
	return -1
}

func recoveryHash(code string) string {
	digest := sha256.Sum256([]byte(code))
	return hex.EncodeToString(digest[:])
}

func (q *request) securityLimit() error {
	key := fmt.Sprintf("account-security-attempts:%s:%d", q.user, time.Now().Unix()/60)
	pipe := q.redis.TxPipeline()
	count := pipe.Incr(q.ctx, key)
	pipe.Expire(q.ctx, key, 2*time.Minute)
	if _, err := pipe.Exec(q.ctx); err != nil {
		return reject(503, "Security checks unavailable")
	}
	if count.Val() > 10 {
		return reject(429, "Too many security attempts. Try again in a minute.")
	}
	return nil
}

func (q *request) confirmPassword() (string, error) {
	if err := q.securityLimit(); err != nil {
		return "", err
	}
	var email, hash string
	err := q.row("SELECT email,hashed_password,role FROM users WHERE id=$1 FOR UPDATE", q.user).Scan(&email, &hash, &q.role)
	if err != nil {
		return "", err
	}
	if !matches(hash, q.body.str("password")) {
		return "", bad("Current password is incorrect")
	}
	return email, nil
}

func (q *request) confirmAccount() error {
	if _, err := q.confirmPassword(); err != nil {
		return err
	}
	return q.verifyMFA()
}

func (q *request) mfaStatus() (any, error) {
	var enabled bool
	err := q.row("SELECT EXISTS(SELECT FROM account_mfa WHERE user_id=$1 AND enabled)", q.user).Scan(&enabled)
	return object{"enabled": enabled}, err
}

func (q *request) setupMFA() (any, error) {
	email, err := q.confirmPassword()
	if err != nil {
		return nil, err
	}
	raw := make([]byte, 20)
	rand.Read(raw)
	secret := base32.StdEncoding.EncodeToString(raw)
	sealed, err := q.seal(secret)
	if err != nil {
		return nil, err
	}
	tag, err := q.db.Exec(q.ctx, `INSERT INTO account_mfa(user_id,secret) VALUES($1,$2)
 ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,setup_expires_at=now()+interval '10 minutes',last_counter=-1
 WHERE NOT account_mfa.enabled`, q.user, sealed)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, reject(409, "Two-step verification is already enabled")
	}
	return object{"secret": secret, "uri": "otpauth://totp/RiderSync:" + url.QueryEscape(email) + "?secret=" + secret + "&issuer=RiderSync&algorithm=SHA1&digits=6&period=30"}, nil
}

func (q *request) enableMFA() (any, error) {
	if _, err := q.confirmPassword(); err != nil {
		return nil, err
	}
	var sealed string
	err := q.row("SELECT secret FROM account_mfa WHERE user_id=$1 AND NOT enabled AND setup_expires_at>clock_timestamp() FOR UPDATE", q.user).Scan(&sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Start a new authenticator setup")
	}
	if err != nil {
		return nil, err
	}
	secret, err := q.open(sealed)
	if err != nil {
		return nil, err
	}
	counter := validCounter(secret, q.body.str("code"), -1, time.Now())
	if counter < 0 {
		return nil, bad("Authenticator code is incorrect")
	}
	codes, hashes := make([]string, 10), make([]string, 10)
	for i := range codes {
		codes[i] = strings.ReplaceAll(uuid.NewString(), "-", "")
		hashes[i] = recoveryHash(codes[i])
	}
	err = q.exec("UPDATE account_mfa SET enabled=true,last_counter=$2,recovery_hashes=$3 WHERE user_id=$1", q.user, counter, strings.Join(hashes, ","))
	if err != nil {
		return nil, err
	}
	if err = q.revokeAll(); err != nil {
		return nil, err
	}
	return object{"recovery_codes": codes}, q.audit("MFA_ENABLED", q.user, "Existing refresh sessions revoked")
}

func (q *request) verifyMFA() error {
	var sealed, hashes string
	var previous int64
	err := q.row("SELECT secret,recovery_hashes,last_counter FROM account_mfa WHERE user_id=$1 AND enabled FOR UPDATE", q.user).Scan(&sealed, &hashes, &previous)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if err = q.securityLimit(); err != nil {
		return err
	}
	code := q.body.str("code")
	if len(code) == 32 {
		candidate := recoveryHash(code)
		list := strings.Split(hashes, ",")
		for i, v := range list {
			if subtle.ConstantTimeCompare([]byte(candidate), []byte(v)) == 1 {
				list = append(list[:i], list[i+1:]...)
				if err = q.exec("UPDATE account_mfa SET recovery_hashes=$2 WHERE user_id=$1", q.user, strings.Join(list, ",")); err != nil {
					return err
				}
				return q.audit("MFA_RECOVERY_USED", q.user, "Recovery code consumed")
			}
		}
	}
	secret, err := q.open(sealed)
	if err != nil {
		return err
	}
	counter := validCounter(secret, code, previous, time.Now())
	if counter < 0 {
		return reject(403, "Enter a fresh authenticator code or an unused recovery code")
	}
	return q.exec("UPDATE account_mfa SET last_counter=$2 WHERE user_id=$1", q.user, counter)
}

func (q *request) disableMFA() (any, error) {
	if err := q.confirmAccount(); err != nil {
		return nil, err
	}
	if err := q.exec("DELETE FROM account_mfa WHERE user_id=$1", q.user); err != nil {
		return nil, err
	}
	if err := q.revokeAll(); err != nil {
		return nil, err
	}
	return message("Two-step verification disabled. Sign in again."), q.audit("MFA_DISABLED", q.user, "Existing refresh sessions revoked")
}

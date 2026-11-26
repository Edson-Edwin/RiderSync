// Package identity verifies Auth-issued access tokens with a pinned public key ring.
package identity

import (
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"os"
	"strings"
	"sync"

	"github.com/golang-jwt/jwt/v5"
)

type keyRing map[string]*rsa.PublicKey

var configured = sync.OnceValues(func() (keyRing, error) {
	ring := strings.TrimSpace(os.Getenv("JWT_VERIFICATION_KEYS"))
	if path := os.Getenv("JWT_VERIFICATION_KEYS_FILE"); path != "" && ring == "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, errors.New("cannot read JWT verification keys file")
		}
		ring = strings.TrimSpace(string(data))
	}
	return parseKeys(ring)
})

func parseKeys(encodedKeys string) (keyRing, error) {
	keys := make(keyRing)
	if encodedKeys == "" {
		return keys, nil
	}
	for _, encoded := range strings.Split(encodedKeys, ",") {
		der, err := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
		if err != nil {
			return nil, errors.New("invalid JWT verification key encoding")
		}
		key, err := x509.ParsePKIXPublicKey(der)
		pub, ok := key.(*rsa.PublicKey)
		if err != nil || !ok || pub.N.BitLen() < 2048 {
			return nil, errors.New("JWT verification keys require RSA public keys of at least 2048 bits")
		}
		digest := sha256.Sum256(der)
		keys[base64.RawURLEncoding.EncodeToString(digest[:])] = pub
	}
	return keys, nil
}

func CheckConfig(legacy string) error {
	keys, err := configured()
	if err != nil {
		return err
	}
	if legacy != "" && len(legacy) < 32 {
		return errors.New("legacy JWT secret must contain at least 32 bytes")
	}
	if len(keys) == 0 && legacy == "" {
		return errors.New("JWT verification keys are required")
	}
	return nil
}

// Verify accepts historical HMAC tokens while a rollout explicitly supplies the old secret.
func Verify(raw, legacy string, claims jwt.Claims) error {
	keys, err := configured()
	if err != nil {
		return err
	}
	return keys.verify(raw, legacy, claims)
}

func (keys keyRing) verify(raw, legacy string, claims jwt.Claims) error {
	_, err := jwt.ParseWithClaims(raw, claims, func(t *jwt.Token) (any, error) {
		switch t.Method {
		case jwt.SigningMethodRS256:
			kid, _ := t.Header["kid"].(string)
			if key := keys[kid]; key != nil {
				return key, nil
			}
		case jwt.SigningMethodHS256, jwt.SigningMethodHS384, jwt.SigningMethodHS512:
			if len(legacy) >= 32 && t.Header["kid"] == nil {
				return []byte(legacy), nil
			}
		}
		return nil, errors.New("unknown JWT signing key")
	}, jwt.WithValidMethods([]string{"RS256", "HS256", "HS384", "HS512"}), jwt.WithExpirationRequired())
	return err
}

func BearerUserID(header, legacy string) string {
	parts := strings.Fields(header)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	claims := &jwt.RegisteredClaims{}
	if Verify(parts[1], legacy, claims) != nil {
		return ""
	}
	return strings.TrimSpace(claims.Subject)
}

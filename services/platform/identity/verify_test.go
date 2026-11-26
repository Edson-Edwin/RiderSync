package identity

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestPublicKeyRotation(t *testing.T) {
	key := func() (*rsa.PrivateKey, string, string) {
		t.Helper()
		k, err := rsa.GenerateKey(rand.Reader, 2048)
		if err != nil {
			t.Fatal(err)
		}
		der, err := x509.MarshalPKIXPublicKey(&k.PublicKey)
		if err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256(der)
		return k, base64.StdEncoding.EncodeToString(der), base64.RawURLEncoding.EncodeToString(sum[:])
	}
	sign := func(k *rsa.PrivateKey, kid string) string {
		t.Helper()
		token := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.RegisteredClaims{Subject: "test-rider", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute))})
		token.Header["kid"] = kid
		raw, err := token.SignedString(k)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	a, ap, aid := key()
	b, bp, bid := key()
	first, second := sign(a, aid), sign(b, bid)
	accepts := func(ring, token string) bool {
		keys, err := parseKeys(ring)
		if err != nil {
			t.Fatal(err)
		}
		var claims jwt.RegisteredClaims
		return keys.verify(token, "", &claims) == nil && claims.Subject == "test-rider"
	}
	if !accepts(ap+","+bp, first) || !accepts(ap+","+bp, second) {
		t.Fatal("overlap did not accept both issuers")
	}
	if accepts(bp, first) || !accepts(bp, second) {
		t.Fatal("retirement did not remove old signing authority")
	}
}

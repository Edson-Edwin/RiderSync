// Package testsession provides a disposable auth authority for service tests.
package testsession

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Serve echoes the subject of locally verified fixture tokens. Call the
// returned function to simulate a later revocation or a dependency outage.
func Serve(t *testing.T) func(int) {
	t.Helper()
	var status atomic.Int32
	status.Store(http.StatusOK)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/auth/session-identity" || r.Method != http.MethodGet {
			http.NotFound(w, r)
			return
		}
		if code := int(status.Load()); code != http.StatusOK {
			w.WriteHeader(code)
			return
		}
		fields := strings.Fields(r.Header.Get("Authorization"))
		if len(fields) != 2 {
			w.WriteHeader(401)
			return
		}
		segments := strings.Split(fields[1], ".")
		if len(segments) != 3 {
			w.WriteHeader(401)
			return
		}
		claims, err := base64.RawURLEncoding.DecodeString(segments[1])
		var subject struct {
			ID     string `json:"sub"`
			Legacy string `json:"user_id"`
		}
		if err != nil || json.Unmarshal(claims, &subject) != nil {
			w.WriteHeader(401)
			return
		}
		if subject.ID == "" {
			subject.ID = subject.Legacy
		}
		json.NewEncoder(w).Encode(map[string]string{"user_id": subject.ID})
	}))
	t.Cleanup(server.Close)
	t.Setenv("AUTH_SERVICE_URL", server.URL)
	return func(code int) { status.Store(int32(code)) }
}

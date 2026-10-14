package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRoutingPublicPreviewAndProtectedAuthentication(t *testing.T) {
	jwtSecret = testAuthSecret
	old := rdb
	rdb = nil
	defer func() { rdb = old }()
	handler := func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) }
	for _, test := range []struct {
		public bool
		auth   string
		want   int
	}{
		{true, "", 200}, {true, "Bearer a.b.c", 401}, {false, "", 401}, {false, "Bearer a.b.c", 401},
	} {
		req := httptest.NewRequest("GET", "/", nil)
		req.Header.Set("Authorization", test.auth)
		w := httptest.NewRecorder()
		if test.public {
			withOptionalAuth(handler)(w, req)
		} else {
			withAuth(handler)(w, req)
		}
		if w.Code != test.want {
			t.Fatalf("public=%v status=%d want=%d", test.public, w.Code, test.want)
		}
	}
}

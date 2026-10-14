package middleware

import (
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORSPreflightAndRejectedOrigin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(CORS("https://frontend.example"))
	router.POST("/events", func(c *gin.Context) { c.Status(http.StatusCreated) })
	for _, check := range []struct {
		origin string
		status int
	}{
		{"https://frontend.example", http.StatusNoContent},
		{"https://attacker.example", http.StatusForbidden},
	} {
		request := httptest.NewRequest(http.MethodOptions, "/events", nil)
		request.Header.Set("Origin", check.origin)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != check.status {
			t.Fatalf("origin %s: status %d", check.origin, response.Code)
		}
		if check.status == http.StatusNoContent && response.Header().Get("Access-Control-Allow-Origin") != check.origin {
			t.Fatal("missing allowed origin")
		}
	}
}

package handlers

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestVenueSchedulePreview(t *testing.T) {
	router := gin.New()
	router.POST("/schedule/resolve", ResolveVenueSchedule)
	request := func(body string, status int) string {
		t.Helper()
		req := httptest.NewRequest("POST", "/schedule/resolve", strings.NewReader(body))
		reply := httptest.NewRecorder()
		router.ServeHTTP(reply, req)
		require.Equal(t, status, reply.Code, reply.Body.String())
		require.Equal(t, "private, no-store", reply.Header().Get("Cache-Control"))
		return reply.Body.String()
	}
	t.Run("project instant and preserve precision", func(t *testing.T) {
		require.JSONEq(t, `{"start":[{"instant":"2099-08-14T18:30:42.023768Z","venue_time":"2099-08-15T00:15:42.023768+05:45"}]}`,
			request(`{"venue_time_zone":"Asia/Kathmandu","start_instant":"2099-08-15T00:00:42.023768+05:30"}`, 200))
	})
	t.Run("gap, repeated hour, and missing end", func(t *testing.T) {
		require.JSONEq(t, `{"start":[]}`, request(`{"venue_time_zone":"America/New_York","start_local":"2027-03-14T02:30"}`, 200))
		require.JSONEq(t, `{"start":[{"instant":"2027-11-07T05:30:00Z","venue_time":"2027-11-07T01:30:00-04:00"},
			{"instant":"2027-11-07T06:30:00Z","venue_time":"2027-11-07T01:30:00-05:00"}]}`,
			request(`{"venue_time_zone":"America/New_York","start_local":"2027-11-07T01:30"}`, 200))
	})
	t.Run("invalid or conflicting fields", func(t *testing.T) {
		require.JSONEq(t, `{}`, request(`{"venue_time_zone":"Asia/Kolkata"}`, 200))
		require.Contains(t, request(`{"venue_time_zone":"Local"}`, 400), `"field":"venue_time_zone"`)
		require.Contains(t, request(`{"venue_time_zone":"UTC","end_local":"tomorrow"}`, 400), `"field":"end_at"`)
		require.Contains(t, request(`{"venue_time_zone":"UTC","start_local":"2027-04-10T08:00","start_instant":"2027-04-10T08:00:00Z"}`, 400), `"field":"start_at"`)
		request(`{"venue_time_zone":"UTC"} {}`, 400)
		request(`{"venue_time_zone":"`+strings.Repeat("X", 2048)+`"}`, 400)
	})
}

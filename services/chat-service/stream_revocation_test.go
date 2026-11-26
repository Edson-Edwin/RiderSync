package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestOpenChatStreamClosesAfterRevocation(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	var removed atomic.Bool
	rides := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if removed.Load() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		fmt.Fprint(w, `{"member":true,"status":"ACCEPTED","role":"MEMBER"}`)
	}))
	defer rides.Close()
	t.Setenv("RIDE_SERVICE_URL", rides.URL)
	chat := httptest.NewServer(http.HandlerFunc(handleChatEvents))
	defer chat.Close()
	for _, tc := range []struct {
		name   string
		notify bool
		limit  time.Duration
	}{
		{"activity", true, 3 * time.Second}, {"idle", false, 18 * time.Second},
	} {
		t.Run(tc.name, func(t *testing.T) {
			removed.Store(false)
			req, _ := http.NewRequest("GET", chat.URL+"?ride_id=ride", nil)
			req.Header.Set("Authorization", "Bearer "+validAuthToken(t, "rider", time.Now().Add(time.Hour)))
			response, err := (&http.Client{Timeout: tc.limit + 4*time.Second}).Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			reader := bufio.NewReader(response.Body)
			for _, want := range []string{"event: ready\n", "data: {}\n", "\n"} {
				if got, err := reader.ReadString('\n'); err != nil || got != want {
					t.Fatalf("expected ready stream, status %d", response.StatusCode)
				}
			}
			removed.Store(true)
			since := time.Now()
			if tc.notify {
				chatEvents.publish("ride")
			}
			if line, err := reader.ReadString('\n'); err != io.EOF || line != "" {
				t.Fatalf("revoked stream delivered data or failed to close: %v", err)
			}
			if elapsed := time.Since(since); elapsed > tc.limit {
				t.Fatalf("revocation took %v", elapsed)
			} else {
				t.Logf("stream closed after %v", elapsed)
			}
		})
	}
}

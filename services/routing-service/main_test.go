package main

import (
	"encoding/json"
	"github.com/redis/go-redis/v9"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHandleHealth(t *testing.T) {
	old := rdb
	rdb = nil
	defer func() { rdb = old }()
	req, err := http.NewRequest("GET", "/health", nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()
	handler := http.HandlerFunc(handleHealth)

	handler.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf("handler returned wrong status code: got %v want %v",
			status, http.StatusOK)
	}

	var response map[string]interface{}
	err = json.Unmarshal(rr.Body.Bytes(), &response)
	if err != nil {
		t.Fatalf("could not parse response JSON: %v", err)
	}

	if response["status"] != "UP" {
		t.Errorf("handler returned wrong status: got %v want %v", response["status"], "UP")
	}
}

func TestProviderOriginAndObservedAverage(t *testing.T) {
	t.Setenv("OSRM_BASE_URL", "http://example.invalid")
	if _, err := providerOrigin("OSRM_BASE_URL", ""); err == nil {
		t.Fatal("accepted external plaintext origin")
	}
	t.Setenv("OSRM_BASE_URL", "https://routes.example.invalid/")
	if got, err := providerOrigin("OSRM_BASE_URL", ""); err != nil || got != "https://routes.example.invalid" {
		t.Fatal("custom origin lost")
	}
	total, count := routeLatencyMs, routeLatencySamples
	defer func() { routeLatencyMs, routeLatencySamples = total, count }()
	routeLatencyMs, routeLatencySamples = 0, 0
	recordRouteLatency(7)
	recordRouteLatency(31)
	if averageRouteLatency() != 19 {
		t.Fatal("metric did not average samples")
	}
}

func TestReadinessTracksLimiterIndependentlyOfOSRM(t *testing.T) {
	old := rdb
	rdb = redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", MaxRetries: -1})
	defer func() { rdb.Close(); rdb = old }()
	provider := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("health check generated an upstream route") }))
	defer provider.Close()
	original := osrmBaseURL
	osrmBaseURL = provider.URL
	defer func() { osrmBaseURL = original }()
	result := httptest.NewRecorder()
	handleHealth(result, httptest.NewRequest("GET", "/health", nil))
	if result.Code != http.StatusServiceUnavailable {
		t.Fatal("unavailable limiter reported ready")
	}
}

func TestProviderRequestsDoNotDowngradeTLS(t *testing.T) {
	httpsRequest := httptest.NewRequest(http.MethodGet, "https://example.invalid/path", nil)
	httpRequest := httptest.NewRequest(http.MethodGet, "http://example.invalid/path", nil)
	if providerHTTPClient(0).CheckRedirect(httpRequest, []*http.Request{httpsRequest}) != http.ErrUseLastResponse {
		t.Fatal("plaintext redirect forwarded")
	}
	if osrmBaseURL != "https://router.project-osrm.org" {
		t.Fatal("public router must default to HTTPS")
	}
}

func TestMetricsRequireCurrentSession(t *testing.T) {
	oldRedis := rdb
	rdb = nil
	t.Cleanup(func() { rdb = oldRedis })
	previous := jwtSecret
	jwtSecret = testAuthSecret
	t.Cleanup(func() { jwtSecret = previous })
	status := http.StatusOK
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"user_id":"rider"}`))
	}))
	defer auth.Close()
	t.Setenv("AUTH_SERVICE_URL", auth.URL)
	handler := withAuth(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	for _, want := range []int{http.StatusOK, http.StatusUnauthorized, http.StatusServiceUnavailable} {
		status = want
		req := httptest.NewRequest(http.MethodGet, "/api/v1/metrics", nil)
		req.Header.Set("Authorization", "Bearer "+validAuthToken(t, "rider", time.Now().Add(time.Hour)))
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		if response.Code != want {
			t.Errorf("authority %d: got %d", want, response.Code)
		}
	}
}

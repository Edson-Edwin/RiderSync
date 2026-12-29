package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRoutingAnalyticsIsAnExplicitOptOut(t *testing.T) {
	previous := routeEvents
	t.Cleanup(func() { routeEvents = previous })
	for _, setting := range []string{"", "true", "unknown", "false", " FALSE "} {
		t.Run(setting, func(t *testing.T) {
			t.Setenv("ROUTE_EVENTS_ENABLED", setting)
			writer, queue := newRouteEventPublisher()
			if setting == "false" || setting == " FALSE " {
				if writer != nil || queue != nil {
					t.Fatal("disabled analytics allocated a writer or queue")
				}
				routeEvents = queue
				if got := testing.AllocsPerRun(10, func() { publishRouteEvent("route", "user", false, 0) }); got != 0 {
					t.Fatalf("disabled publisher allocated %v times per request", got)
				}
				return
			}
			if writer == nil || writer.Topic != "route_calculated_events" || cap(queue) != 32 {
				t.Fatal("expected the existing producer and bounded analytics queue")
			}
			defer writer.Close()
			routeEvents = queue
			publishRouteEvent("route", "user", true, 7)
			if len(queue) != 1 {
				t.Fatal("missing route event")
			}
			if event := <-queue; event.RouteID != "route" || event.UserId != "user" || !event.CacheHit || event.LatencyMs != 7 {
				t.Fatal("analytics event changed")
			}
		})
	}
}

func TestHandleHealth(t *testing.T) {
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

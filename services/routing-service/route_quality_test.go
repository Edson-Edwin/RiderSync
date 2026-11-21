package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRouteQualityDescribesActualProfileAndFailsClosedForInvalidRoadData(t *testing.T) {
	var req FrontendRouteRequest
	if err := json.Unmarshal([]byte(`{"vehicle_profile":"scooter","waypoints":[{"latitude":9,"longitude":76},{"latitude":10,"longitude":77}]}`), &req); err != nil || req.Validate() != nil {
		t.Fatal(err)
	}
	good := `{"code":"Ok","routes":[{"distance":200,"duration":35,"geometry":{"type":"LineString","coordinates":[[76,9],[77,10]]}}]}`
	reply := good
	host := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/route/v1/driving/76.000000,9.000000;77.000000,10.000000" {
			t.Errorf("wrong effective routing profile: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(reply))
	}))
	defer host.Close()
	previous := osrmBaseURL
	osrmBaseURL = host.URL
	defer func() { osrmBaseURL = previous }()
	road := fetchRoad(context.Background(), req)
	if road.Approximate || road.Routing != (RoutingDetails{RequestedProfile: "scooter", Provider: "osrm", EffectiveProfile: "driving", RouteKind: "road"}) || len(road.Instructions) != 0 || road.EtaFormatted != "1 mins" {
		t.Fatalf("unexpected road projection: %+v", road)
	}
	for _, broken := range []string{
		`{"code":"NoRoute"}`, `{"code":"Ok","routes":[]}`,
		`{"code":"Ok","routes":[{"geometry":{"type":"LineString","coordinates":[[76,9],[77,10]]}}]}`,
		`{"code":"Ok","routes":[{"distance":200,"duration":35,"geometry":{"type":"LineString","coordinates":[[76,null],[77,10]]}}]}`,
	} {
		reply = broken
		result := fetchRoad(context.Background(), req)
		if !result.Approximate || result.Routing.Provider != "haversine" || result.Routing.RouteKind != "straight_line" || result.Routing.EffectiveProfile != "" || len(result.Instructions) != 0 || result.DurationSeconds != 0 || result.EtaFormatted != "Road ETA unavailable" {
			t.Fatalf("invalid provider response yielded directions: %+v", result)
		}
		if len(result.Geometry.Coordinates) != 2 || result.Geometry.Coordinates[1][0] != 77 {
			t.Fatal("lost agreed stop in preview")
		}
	}
	for _, profile := range []string{"bike", "foot", "unknown"} {
		req.VehicleProfile = profile
		if req.Validate() == nil {
			t.Fatalf("%s accepted by car-only dataset", profile)
		}
	}
	if err := json.Unmarshal([]byte(`{"waypoints":[{"latitude":9},{"longitude":76}]}`), &req); err == nil {
		t.Fatal("missing coordinates became valid coordinates")
	}
}

package main

import (
	"crypto/md5"
	"fmt"
	"testing"
)

func testRoute() FrontendRouteRequest {
	var route FrontendRouteRequest
	route.VehicleProfile = "motorcycle"
	route.Waypoints = make([]struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	}, 25)
	for i := range route.Waypoints {
		route.Waypoints[i].Latitude = 10 + float64(i)/1234
		route.Waypoints[i].Longitude = -20 + float64(i)/9876
	}
	return route
}

func TestRouteKeyIncludesProfileAndWaypointOrder(t *testing.T) {
	r := testRoute()
	legacy := r.VehicleProfile + ":"
	for _, wp := range r.Waypoints {
		legacy += fmt.Sprintf("%f,%f;", wp.Longitude, wp.Latitude)
	}
	key, coords := routeCacheInput(r)
	if string(coords) != legacy[len(r.VehicleProfile)+1:len(legacy)-1] {
		t.Fatal("provider coordinates changed")
	}
	if key != fmt.Sprintf("%x", md5.Sum([]byte(legacy))) {
		t.Fatal("cache key changed")
	}
	other := r
	other.VehicleProfile = "foot"
	if candidate, _ := routeCacheInput(other); key == candidate {
		t.Fatal("different profiles share key")
	}
	r.Waypoints[0], r.Waypoints[1] = r.Waypoints[1], r.Waypoints[0]
	if candidate, _ := routeCacheInput(r); key == candidate {
		t.Fatal("waypoint order missing")
	}
}

func BenchmarkRouteKey(b *testing.B) {
	r := testRoute()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		routeCacheInput(r)
	}
}

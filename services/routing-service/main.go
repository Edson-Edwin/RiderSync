package main

import (
	"context"
	"crypto/md5"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/segmentio/kafka-go"
)

var (
	rdb         *redis.Client
	kafkaWriter *kafka.Writer
	ctx         = context.Background()
)

type RouteCalculatedEvent struct {
	RouteID        string  `json:"route_id"`
	DistanceMeters float64 `json:"distance_meters"`
	Timestamp      string  `json:"timestamp"`
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8087"
	}

	// Initialize Redis
	redisURL := os.Getenv("REDIS_URL")
	if redisURL == "" {
		redisURL = "redis:6379"
	}
	rdb = redis.NewClient(&redis.Options{
		Addr: redisURL,
	})

	// Initialize Kafka
	kafkaURL := os.Getenv("KAFKA_URL")
	if kafkaURL == "" {
		kafkaURL = "kafka:9092"
	}
	kafkaWriter = &kafka.Writer{
		Addr:     kafka.TCP(kafkaURL),
		Topic:    "route_calculated_events",
		Balancer: &kafka.LeastBytes{},
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "routing-service"})
	})

	http.HandleFunc("/api/v1/routing/calculate-route", handleCalculateRoute)
	http.HandleFunc("/api/v1/geocoding/search", handleSearch)
	http.HandleFunc("/api/v1/geocoding/reverse", handleReverse)

	log.Printf("Starting routing-service on port %s...", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}

type FrontendRouteRequest struct {
	Waypoints []struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"waypoints"`
	VehicleProfile string `json:"vehicle_profile"`
}

type OSRMResponse struct {
	Code   string `json:"code"`
	Routes []struct {
		Distance float64 `json:"distance"`
		Duration float64 `json:"duration"`
		Geometry struct {
			Type        string      `json:"type"`
			Coordinates [][]float64 `json:"coordinates"`
		} `json:"geometry"`
		Legs []struct {
			Steps []struct {
				Name     string `json:"name"`
				Maneuver struct {
					Type     string `json:"type"`
					Modifier string `json:"modifier"`
				} `json:"maneuver"`
			} `json:"steps"`
		} `json:"legs"`
	} `json:"routes"`
}

type FrontendRouteResponse struct {
	Geometry struct {
		Type        string      `json:"type"`
		Coordinates [][]float64 `json:"coordinates"`
	} `json:"geometry"`
	DistanceMeters float64 `json:"distance_meters"`
	EtaFormatted   string  `json:"eta_formatted"`
	Instructions   []struct {
		Text string `json:"text"`
	} `json:"instructions"`
}

// Haversine formula for straight-line fallback
func haversine(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371e3 // Earth radius in meters
	phi1 := lat1 * math.Pi / 180
	phi2 := lat2 * math.Pi / 180
	deltaPhi := (lat2 - lat1) * math.Pi / 180
	deltaLambda := (lon2 - lon1) * math.Pi / 180

	a := math.Sin(deltaPhi/2)*math.Sin(deltaPhi/2) +
		math.Cos(phi1)*math.Cos(phi2)*
			math.Sin(deltaLambda/2)*math.Sin(deltaLambda/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))

	return R * c
}

func handleCalculateRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req FrontendRouteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Could not read body", http.StatusBadRequest)
		return
	}

	if len(req.Waypoints) < 2 {
		http.Error(w, "At least 2 waypoints required", http.StatusBadRequest)
		return
	}

	// Generate Hash for Redis Cache
	coordStr := ""
	for i, wp := range req.Waypoints {
		if i > 0 {
			coordStr += ";"
		}
		coordStr += fmt.Sprintf("%f,%f", wp.Longitude, wp.Latitude)
	}
	routeHash := fmt.Sprintf("%x", md5.Sum([]byte(coordStr)))

	// Check Redis Cache
	cachedRoute, err := rdb.Get(ctx, "route:"+routeHash).Result()
	if err == nil && cachedRoute != "" {
		// Cache Hit
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(cachedRoute))
		return
	}

	// Cache Miss - Use OSRM Public API
	osrmURL := fmt.Sprintf("http://router.project-osrm.org/route/v1/driving/%s?overview=full&geometries=geojson&steps=true", coordStr)
	
	client := http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(osrmURL)
	
	var frontendResp FrontendRouteResponse

	if err != nil || resp.StatusCode != 200 {
		// FALLBACK: Circuit Breaker / Haversine Distance
		log.Printf("OSRM request failed, falling back to Haversine. Error: %v", err)
		
		dist := 0.0
		var coords [][]float64
		for i := 0; i < len(req.Waypoints)-1; i++ {
			p1 := req.Waypoints[i]
			p2 := req.Waypoints[i+1]
			dist += haversine(p1.Latitude, p1.Longitude, p2.Latitude, p2.Longitude)
			coords = append(coords, []float64{p1.Longitude, p1.Latitude})
		}
		coords = append(coords, []float64{req.Waypoints[len(req.Waypoints)-1].Longitude, req.Waypoints[len(req.Waypoints)-1].Latitude})
		
		frontendResp = FrontendRouteResponse{
			DistanceMeters: dist,
			EtaFormatted:   "Fallback (Straight Line)",
		}
		frontendResp.Geometry.Type = "LineString"
		frontendResp.Geometry.Coordinates = coords
		frontendResp.Instructions = append(frontendResp.Instructions, struct{ Text string `json:"text"` }{Text: "Straight line routing (API Fallback)"})
	} else {
		defer resp.Body.Close()
		var osrmResp OSRMResponse
		if err := json.NewDecoder(resp.Body).Decode(&osrmResp); err != nil || osrmResp.Code != "Ok" || len(osrmResp.Routes) == 0 {
			http.Error(w, "Failed to parse OSRM response", http.StatusInternalServerError)
			return
		}

		route := osrmResp.Routes[0]
		
		mins := int64(route.Duration) / 60
		hours := mins / 60
		mins = mins % 60
		etaStr := fmt.Sprintf("%d mins", mins)
		if hours > 0 {
			etaStr = fmt.Sprintf("%d hrs %d mins", hours, mins)
		}

		frontendResp = FrontendRouteResponse{
			DistanceMeters: route.Distance,
			EtaFormatted:   etaStr,
		}
		frontendResp.Geometry.Type = route.Geometry.Type
		frontendResp.Geometry.Coordinates = route.Geometry.Coordinates

		if len(route.Legs) > 0 {
			for _, step := range route.Legs[0].Steps {
				instruction := fmt.Sprintf("%s %s %s", step.Maneuver.Type, step.Maneuver.Modifier, step.Name)
				frontendResp.Instructions = append(frontendResp.Instructions, struct{ Text string `json:"text"` }{Text: instruction})
			}
		}
		if len(frontendResp.Instructions) == 0 {
			frontendResp.Instructions = append(frontendResp.Instructions, struct{ Text string `json:"text"` }{Text: "Continue along route"})
		}
	}

	respJSON, _ := json.Marshal(frontendResp)

	// Save to Redis (7 days TTL)
	rdb.Set(ctx, "route:"+routeHash, respJSON, 7*24*time.Hour)

	// Publish Telemetry to Kafka
	go func() {
		event := RouteCalculatedEvent{
			RouteID:        routeHash,
			DistanceMeters: frontendResp.DistanceMeters,
			Timestamp:      time.Now().Format(time.RFC3339),
		}
		eventJSON, _ := json.Marshal(event)
		
		err := kafkaWriter.WriteMessages(ctx, kafka.Message{
			Key:   []byte(routeHash),
			Value: eventJSON,
		})
		if err != nil {
			log.Printf("Failed to publish to Kafka: %v", err)
		}
	}()

	w.Header().Set("Content-Type", "application/json")
	w.Write(respJSON)
}

type PhotonResponse struct {
	Features []struct {
		Geometry struct {
			Coordinates []float64 `json:"coordinates"`
		} `json:"geometry"`
		Properties struct {
			Name     string `json:"name"`
			City     string `json:"city"`
			State    string `json:"state"`
			Country  string `json:"country"`
			Street   string `json:"street"`
			OsmValue string `json:"osm_value"`
		} `json:"properties"`
	} `json:"features"`
}

type SearchResult struct {
	Name      string  `json:"name"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	City      string  `json:"city,omitempty"`
	State     string  `json:"state,omitempty"`
	Country   string  `json:"country,omitempty"`
	Category  string  `json:"category,omitempty"`
}

type SearchResponse struct {
	Hits    []SearchResult `json:"hits"`
	Results []SearchResult `json:"results"`
}

func handleSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	query := r.URL.Query().Get("q")
	if query == "" {
		http.Error(w, "Missing 'q' query parameter", http.StatusBadRequest)
		return
	}

	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")

	photonURL := fmt.Sprintf("https://photon.komoot.io/api/?q=%s&limit=5", url.QueryEscape(query))
	if lat != "" && lon != "" {
		photonURL += fmt.Sprintf("&lat=%s&lon=%s", lat, lon)
	}

	resp, err := http.Get(photonURL)
	if err != nil {
		http.Error(w, fmt.Sprintf("Photon request failed: %v", err), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	var photonResp PhotonResponse
	if err := json.NewDecoder(resp.Body).Decode(&photonResp); err != nil {
		http.Error(w, "Failed to parse geocoding response", http.StatusInternalServerError)
		return
	}

	var searchResp SearchResponse
	searchResp.Results = []SearchResult{}
	searchResp.Hits = []SearchResult{}

	for _, f := range photonResp.Features {
		if len(f.Geometry.Coordinates) < 2 {
			continue
		}
		
		nameParts := []string{}
		if f.Properties.Name != "" {
			nameParts = append(nameParts, f.Properties.Name)
		} else if f.Properties.Street != "" {
			nameParts = append(nameParts, f.Properties.Street)
		}
		
		if f.Properties.City != "" && f.Properties.City != f.Properties.Name {
			nameParts = append(nameParts, f.Properties.City)
		}
		if f.Properties.State != "" {
			nameParts = append(nameParts, f.Properties.State)
		}
		if f.Properties.Country != "" {
			nameParts = append(nameParts, f.Properties.Country)
		}
		
		fullName := ""
		if len(nameParts) > 0 {
			fullName = nameParts[0]
			for i := 1; i < len(nameParts); i++ {
				fullName += ", " + nameParts[i]
			}
		} else {
			fullName = "Unknown Location"
		}
		
		res := SearchResult{
			Name:      fullName,
			Longitude: f.Geometry.Coordinates[0],
			Latitude:  f.Geometry.Coordinates[1],
			Lat:       f.Geometry.Coordinates[1],
			Lon:       f.Geometry.Coordinates[0],
			City:      f.Properties.City,
			State:     f.Properties.State,
			Country:   f.Properties.Country,
			Category:  f.Properties.OsmValue,
		}

		searchResp.Results = append(searchResp.Results, res)
		searchResp.Hits = append(searchResp.Hits, res)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(searchResp)
}

func handleReverse(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")
	if lat == "" || lon == "" {
		http.Error(w, "Missing 'lat' or 'lon' query parameter", http.StatusBadRequest)
		return
	}

	photonURL := fmt.Sprintf("https://photon.komoot.io/reverse?lat=%s&lon=%s", lat, lon)
	resp, err := http.Get(photonURL)
	if err != nil {
		http.Error(w, fmt.Sprintf("Photon request failed: %v", err), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	var photonResp PhotonResponse
	if err := json.NewDecoder(resp.Body).Decode(&photonResp); err != nil {
		http.Error(w, "Failed to parse geocoding response", http.StatusInternalServerError)
		return
	}

	var result SearchResult
	if len(photonResp.Features) > 0 {
		f := photonResp.Features[0]
		nameParts := []string{}
		if f.Properties.Name != "" {
			nameParts = append(nameParts, f.Properties.Name)
		} else if f.Properties.Street != "" {
			nameParts = append(nameParts, f.Properties.Street)
		}
		
		if f.Properties.City != "" && f.Properties.City != f.Properties.Name {
			nameParts = append(nameParts, f.Properties.City)
		}
		if f.Properties.State != "" {
			nameParts = append(nameParts, f.Properties.State)
		}
		if f.Properties.Country != "" {
			nameParts = append(nameParts, f.Properties.Country)
		}
		
		fullName := ""
		if len(nameParts) > 0 {
			fullName = nameParts[0]
			for i := 1; i < len(nameParts); i++ {
				fullName += ", " + nameParts[i]
			}
		} else {
			fullName = fmt.Sprintf("Location (%.4f, %.4f)", f.Geometry.Coordinates[1], f.Geometry.Coordinates[0])
		}
		
		result.Name = fullName
		if len(f.Geometry.Coordinates) >= 2 {
			result.Longitude = f.Geometry.Coordinates[0]
			result.Latitude = f.Geometry.Coordinates[1]
			result.Lon = f.Geometry.Coordinates[0]
			result.Lat = f.Geometry.Coordinates[1]
		}
		result.City = f.Properties.City
		result.State = f.Properties.State
		result.Country = f.Properties.Country
		result.Category = f.Properties.OsmValue
	} else {
		result.Name = "Unknown Location"
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(result)
}

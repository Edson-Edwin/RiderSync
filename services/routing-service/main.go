package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
)

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8087"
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

func getGraphHopperURL() string {
	ghHost := os.Getenv("GRAPHHOPPER_URL")
	if ghHost == "" {
		ghHost = "http://graphhopper:8989"
	}
	return ghHost
}

type FrontendRouteRequest struct {
	Waypoints []struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"waypoints"`
	VehicleProfile string `json:"vehicle_profile"`
}

type GraphHopperRequest struct {
	Points       [][]float64 `json:"points"`
	Profile      string      `json:"profile"`
	Elevation    bool        `json:"elevation"`
	Instructions bool        `json:"instructions"`
	Locale       string      `json:"locale"`
	PointsEncoded bool       `json:"points_encoded"`
}

type GraphHopperResponse struct {
	Paths []struct {
		Distance     float64 `json:"distance"`
		Time         int64   `json:"time"`
		Instructions []struct {
			Text string `json:"text"`
		} `json:"instructions"`
		Points struct {
			Type        string      `json:"type"`
			Coordinates [][]float64 `json:"coordinates"`
		} `json:"points"`
	} `json:"paths"`
	Message string `json:"message"`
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

	ghReq := GraphHopperRequest{
		Profile:       req.VehicleProfile,
		Elevation:     false,
		Instructions:  true,
		Locale:        "en",
		PointsEncoded: false,
	}

	// Map motorcycle to car since GraphHopper doesn't configure motorcycle by default
	if ghReq.Profile == "motorcycle" || ghReq.Profile == "" {
		ghReq.Profile = "car"
	}

	for _, wp := range req.Waypoints {
		ghReq.Points = append(ghReq.Points, []float64{wp.Longitude, wp.Latitude})
	}

	ghBody, _ := json.Marshal(ghReq)
	ghURL := fmt.Sprintf("%s/route", getGraphHopperURL())
	
	resp, err := http.Post(ghURL, "application/json", bytes.NewBuffer(ghBody))
	if err != nil {
		http.Error(w, fmt.Sprintf("GraphHopper request failed: %v", err), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		errorBody, _ := io.ReadAll(resp.Body)
		http.Error(w, fmt.Sprintf("GraphHopper error: %s", string(errorBody)), resp.StatusCode)
		return
	}

	var ghResp GraphHopperResponse
	if err := json.NewDecoder(resp.Body).Decode(&ghResp); err != nil {
		http.Error(w, "Failed to parse GraphHopper response", http.StatusInternalServerError)
		return
	}

	if len(ghResp.Paths) == 0 {
		http.Error(w, "No route found", http.StatusNotFound)
		return
	}

	path := ghResp.Paths[0]
	
	// Format ETA (Time is in milliseconds)
	mins := path.Time / 60000
	hours := mins / 60
	mins = mins % 60
	
	etaStr := fmt.Sprintf("%d mins", mins)
	if hours > 0 {
		etaStr = fmt.Sprintf("%d hrs %d mins", hours, mins)
	}

	frontendResp := FrontendRouteResponse{
		DistanceMeters: path.Distance,
		EtaFormatted:   etaStr,
		Instructions:   path.Instructions,
	}
	frontendResp.Geometry.Type = path.Points.Type
	frontendResp.Geometry.Coordinates = path.Points.Coordinates

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(frontendResp)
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

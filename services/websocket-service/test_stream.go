//go:build ignore

package main

import (
	"log"
	"net/url"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
	"github.com/ridersync/websocket-service/proto"
	pb "google.golang.org/protobuf/proto"
)

func generateToken(userID string) string {
	secret := []byte("roadsync-secret-key-change-in-production-min-32-chars-long")
	claims := jwt.MapClaims{
		"user_id": userID,
		"role":    "user",
		"exp":     time.Now().Add(time.Hour).Unix(),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	tokenString, _ := token.SignedString(secret)
	return tokenString
}

func main() {
	userID := "test-user-123"
	rideID := "ride-456"
	token := generateToken(userID)

	u := url.URL{Scheme: "ws", Host: "localhost:8000", Path: "/api/v1/ws/ingest", RawQuery: "token=" + token}
	log.Printf("Connecting to %s", u.String())

	c, _, err := websocket.DefaultDialer.Dial(u.String(), nil)
	if err != nil {
		log.Fatal("dial error:", err)
	}
	defer c.Close()

	loc := &proto.LocationUpdate{
		UserId:    userID,
		RideId:    rideID,
		Latitude:  12.9716,
		Longitude: 77.5946,
		SpeedKmh:  45.5,
		Heading:   90.0,
		Timestamp: time.Now().UnixMilli(),
	}

	payload, err := pb.Marshal(loc)
	if err != nil {
		log.Fatal("marshal error:", err)
	}

	err = c.WriteMessage(websocket.BinaryMessage, payload)
	if err != nil {
		log.Fatal("write error:", err)
	}
	
	log.Printf("Successfully streamed Protobuf location for user %s!", userID)
	
	// Keep connection open for a second so server processes it
	time.Sleep(1 * time.Second)
}

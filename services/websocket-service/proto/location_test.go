package proto

import (
	"testing"
	"google.golang.org/protobuf/proto"
)

func TestLocationUpdate_MarshalUnmarshal(t *testing.T) {
	tests := []struct {
		name string
		msg  *LocationUpdate
	}{
		{
			name: "Valid LocationUpdate",
			msg: &LocationUpdate{
				UserId:    "user123",
				RideId:    "ride456",
				Latitude:  37.7749,
				Longitude: -122.4194,
				SpeedKmh:  60.5,
				Heading:   180.0,
				Timestamp: 1633024800,
			},
		},
		{
			name: "Empty LocationUpdate",
			msg:  &LocationUpdate{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			data, err := proto.Marshal(tt.msg)
			if err != nil {
				t.Fatalf("Failed to marshal: %v", err)
			}

			unmarshaled := &LocationUpdate{}
			err = proto.Unmarshal(data, unmarshaled)
			if err != nil {
				t.Fatalf("Failed to unmarshal: %v", err)
			}

			if unmarshaled.UserId != tt.msg.UserId {
				t.Errorf("Expected UserId %s, got %s", tt.msg.UserId, unmarshaled.UserId)
			}
			if unmarshaled.RideId != tt.msg.RideId {
				t.Errorf("Expected RideId %s, got %s", tt.msg.RideId, unmarshaled.RideId)
			}
			if unmarshaled.Latitude != tt.msg.Latitude {
				t.Errorf("Expected Latitude %f, got %f", tt.msg.Latitude, unmarshaled.Latitude)
			}
			if unmarshaled.Longitude != tt.msg.Longitude {
				t.Errorf("Expected Longitude %f, got %f", tt.msg.Longitude, unmarshaled.Longitude)
			}
			if unmarshaled.SpeedKmh != tt.msg.SpeedKmh {
				t.Errorf("Expected SpeedKmh %f, got %f", tt.msg.SpeedKmh, unmarshaled.SpeedKmh)
			}
			if unmarshaled.Heading != tt.msg.Heading {
				t.Errorf("Expected Heading %f, got %f", tt.msg.Heading, unmarshaled.Heading)
			}
			if unmarshaled.Timestamp != tt.msg.Timestamp {
				t.Errorf("Expected Timestamp %d, got %d", tt.msg.Timestamp, unmarshaled.Timestamp)
			}
		})
	}
}

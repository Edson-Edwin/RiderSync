package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/ridersync/platform"
	"time"
)

func (s *GPSStore) readRidePositions(ctx context.Context, ride string) ([]LocationUpdate, error) {
	if s.redisClient == nil {
		if platform.Hosted() {
			return nil, fmt.Errorf("shared storage required")
		}
		return s.GetRidePositions(ctx, ride), nil
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	users, err := s.redisClient.SMembers(ctx, "ride:"+ride+":riders").Result()
	if err != nil {
		return nil, err
	}
	result := make([]LocationUpdate, 0)
	// Bound each Redis response; never scan other rides' global GEO state.
	for start := 0; start < len(users); start += 128 {
		end := start + 128
		if end > len(users) {
			end = len(users)
		}
		keys := make([]string, 0, end-start)
		for _, user := range users[start:end] {
			keys = append(keys, "rider:"+user+":loc")
		}
		values, err := s.redisClient.MGet(ctx, keys...).Result()
		if err != nil {
			return nil, err
		}
		for _, value := range values {
			raw, ok := value.(string)
			if !ok {
				continue
			}
			var loc LocationUpdate
			if json.Unmarshal([]byte(raw), &loc) != nil {
				return nil, fmt.Errorf("invalid stored location")
			}
			if loc.RideID == ride && loc.SpeedKmh != -1 && time.Since(loc.Timestamp) < 5*time.Minute {
				result = append(result, loc)
			}
		}
	}
	return result, nil
}

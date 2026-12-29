package main

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/ridersync/platform"
)

func (s *GPSStore) readRidePositions(ctx context.Context, ride string) ([]LocationUpdate, error) {
	if s.redisClient == nil {
		if s.authority || platform.Hosted() {
			return nil, fmt.Errorf("shared storage required")
		}
		return s.GetRidePositions(ctx, ride), nil
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if s.authority {
		// Realtime bounds the hash by ride. Never fall back to the legacy
		// user index, which can retain fixes from before a stop or removal.
		values, err := s.redisClient.HGetAll(ctx, platform.LivePrefix(ride)+":latest").Result()
		if err != nil {
			return nil, err
		}
		result := make([]LocationUpdate, 0, len(values))
		now := time.Now()
		for id, raw := range values {
			var loc LocationUpdate
			if json.Unmarshal([]byte(raw), &loc) != nil {
				return nil, fmt.Errorf("invalid stored location")
			}
			if id != "" && id == loc.UserID && loc.RideID == ride && loc.SpeedKmh != -1 &&
				now.Sub(loc.Timestamp) < 5*time.Minute && !loc.Timestamp.After(now.Add(5*time.Second)) {
				result = append(result, loc)
			}
		}
		return result, nil
	}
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

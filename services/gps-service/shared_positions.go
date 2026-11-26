package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/redis/go-redis/v9"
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
	result := make([]LocationUpdate, 0)
	key := "ride:" + ride + ":riders"
	seen := make(map[string]bool)
	legacy := make([]any, 0, 128)
	var cursor uint64
	for {
		users, next, err := s.redisClient.SScan(ctx, key, cursor, "*", 128).Result()
		if err != nil {
			return nil, err
		}
		cursor = next
		if len(users) == 0 {
			if cursor == 0 {
				break
			}
			continue
		}
		keys := make([]string, len(users))
		for i, user := range users {
			keys[i] = "rider:" + user + ":loc"
		}
		values, err := s.redisClient.MGet(ctx, keys...).Result()
		if err != nil {
			return nil, err
		}
		for i, value := range values {
			raw, ok := value.(string)
			if !ok {
				if len(legacy) < cap(legacy) {
					legacy = append(legacy, users[i])
				}
				continue
			}
			var loc LocationUpdate
			if json.Unmarshal([]byte(raw), &loc) != nil {
				return nil, fmt.Errorf("invalid stored location")
			}
			if (loc.RideID != ride || loc.SpeedKmh == -1) && len(legacy) < cap(legacy) {
				legacy = append(legacy, users[i])
			}
			if !seen[loc.UserID] && loc.RideID == ride && loc.SpeedKmh != -1 && time.Since(loc.Timestamp) < 5*time.Minute {
				result = append(result, loc)
				seen[loc.UserID] = true
			}
		}
		if cursor == 0 {
			break
		}
	}
	if len(legacy) > 0 {
		// Recheck current positions atomically so a returning rider cannot be removed.
		err := pruneLegacyMembers.Run(ctx, s.redisClient, []string{key}, append([]any{ride}, legacy...)...).Err()
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}

var pruneLegacyMembers = redis.NewScript(`
for i=2,#ARGV do
 local raw=redis.call('GET','rider:'..ARGV[i]..':loc')
 local loc=raw and cjson.decode(raw)
 if not loc or loc.ride_id~=ARGV[1] or loc.speed_kmh==-1 then redis.call('SREM',KEYS[1],ARGV[i]) end
end
return 1`)

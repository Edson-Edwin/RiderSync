package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/redis/go-redis/v9"
	"math"
	"time"
)

type GPSLocation struct {
	GrantID   string    `json:"sharing_grant,omitempty"`
	UserID    string    `json:"user_id"`
	RideID    string    `json:"ride_id"`
	Latitude  float64   `json:"latitude"`
	Longitude float64   `json:"longitude"`
	SpeedKmh  float64   `json:"speed_kmh"`
	Heading   float64   `json:"heading"`
	Timestamp time.Time `json:"timestamp"`
}

// Redis mode is request-driven: AppSail never needs to run a background consumer.
// Kafka mode remains available for existing always-on installations.
func TelemetryMode() (string, error) {
	mode := Env("TELEMETRY_MODE", "kafka")
	if mode != "redis" && mode != "kafka" {
		return "", fmt.Errorf("TELEMETRY_MODE must be redis or kafka")
	}
	return mode, nil
}

// SaveGPSLocation acknowledges only after shared storage accepts the update.
// Ordering and stop tombstones prevent delayed frames from resurrecting sharing.
func SaveGPSLocation(ctx context.Context, client *redis.Client, update GPSLocation) error {
	if client == nil {
		return fmt.Errorf("GPS storage unavailable")
	}
	if update.UserID == "" || update.RideID == "" || update.Timestamp.IsZero() ||
		math.IsNaN(update.Latitude) || math.IsNaN(update.Longitude) || math.Abs(update.Latitude) > 90 || math.Abs(update.Longitude) > 180 {
		return fmt.Errorf("invalid GPS location")
	}
	payload, err := json.Marshal(update)
	if err != nil {
		return err
	}
	return saveGPSLocation.Run(ctx, client,
		[]string{"rider:" + update.UserID + ":loc", "riders:geo", "ride:" + update.RideID + ":riders", "rider:" + update.UserID + ":ts", "gps:active:timestamps", "ride:" + update.RideID + ":rider-activity"},
		update.Timestamp.UnixMicro(), payload, update.Longitude, update.Latitude, update.UserID, update.SpeedKmh, time.Now().Add(-5*time.Minute).UnixMicro()).Err()
}

var saveGPSLocation = redis.NewScript(`
-- Bound the legacy GEO index even when only HTTP ride-scoped reads are used.
local stale=redis.call('ZRANGEBYSCORE',KEYS[5],'-inf',ARGV[7],'LIMIT',0,128)
for _,user in ipairs(stale) do
 redis.call('ZREM',KEYS[2],user)
 redis.call('ZREM',KEYS[5],user)
end
local old=tonumber(redis.call('GET',KEYS[4]) or '0')
if old>tonumber(ARGV[1]) then return 0 end
if old==tonumber(ARGV[1]) then
 local existing=redis.call('GET',KEYS[1])
 if existing and cjson.decode(existing).speed_kmh == -1 then return 0 end
end
redis.call('SET',KEYS[4],ARGV[1],'EX',300)
redis.call('SET',KEYS[1],ARGV[2],'EX',300)
if tonumber(ARGV[6]) ~= -1 and math.abs(tonumber(ARGV[4]))<=85.05112878 then
 redis.call('GEOADD',KEYS[2],ARGV[3],ARGV[4],ARGV[5])
else redis.call('ZREM',KEYS[2],ARGV[5]) end
redis.call('ZADD',KEYS[5],ARGV[1],ARGV[5])
redis.call('EXPIRE',KEYS[2],300)
redis.call('EXPIRE',KEYS[5],300)
local staleMembers=redis.call('ZRANGEBYSCORE',KEYS[6],'-inf',ARGV[7],'LIMIT',0,128)
for _,member in ipairs(staleMembers) do
 redis.call('SREM',KEYS[3],member)
 redis.call('ZREM',KEYS[6],member)
end
if tonumber(ARGV[6]) == -1 or tonumber(ARGV[1]) <= tonumber(ARGV[7]) then
 redis.call('SREM',KEYS[3],ARGV[5])
 redis.call('ZREM',KEYS[6],ARGV[5])
else
 redis.call('SADD',KEYS[3],ARGV[5])
 redis.call('ZADD',KEYS[6],ARGV[1],ARGV[5])
end
redis.call('EXPIRE',KEYS[3],300)
redis.call('EXPIRE',KEYS[6],300)
return 1`)

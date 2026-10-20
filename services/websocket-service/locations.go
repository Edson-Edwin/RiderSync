package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

var errLocationCapacity = errors.New("live location capacity reached")

const locationTTL = 2 * time.Minute
const liveFreshness = 30 * time.Second
const lastLocationRetention = 24 * time.Hour
const maxLocalLocations = 4096

type locationKey struct{ ride, user string }
type locationState struct {
	msg      LocationBroadcast
	revision uint64
}

type latestLocations struct {
	mu       sync.RWMutex
	rides    map[string]map[string]locationState
	count    int
	revision uint64
}

func newLatestLocations() *latestLocations {
	return &latestLocations{rides: make(map[string]map[string]locationState)}
}

func (s *latestLocations) pruneLocked(now time.Time) {
	for ride, riders := range s.rides {
		for user, state := range riders {
			if now.Sub(state.msg.Timestamp) > lastLocationRetention || (state.msg.SpeedKmh == -1 && now.Sub(state.msg.Timestamp) > locationTTL) {
				delete(riders, user)
				s.count--
			}
		}
		if len(riders) == 0 {
			delete(s.rides, ride)
		}
	}
}

func (s *latestLocations) set(msg LocationBroadcast) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	riders := s.rides[msg.RideID]
	if old, ok := riders[msg.UserID]; ok {
		if !isNewerLocation(msg, old.msg) {
			return false, nil
		}
	} else {
		if s.count >= maxLocalLocations {
			s.pruneLocked(time.Now())
			if s.count >= maxLocalLocations {
				return false, errLocationCapacity
			}
		}
		s.count++
	}
	// Pruning may have removed this ride's last expired entry.
	riders = s.rides[msg.RideID]
	if riders == nil {
		riders = make(map[string]locationState)
		s.rides[msg.RideID] = riders
	}
	s.revision++
	riders[msg.UserID] = locationState{msg, s.revision}
	return true, nil
}

func (s *latestLocations) snapshot(ride string, includeStopped bool, includeOffline ...bool) []LocationBroadcast {
	now := time.Now()
	s.mu.RLock()
	result := make([]LocationBroadcast, 0, len(s.rides[ride]))
	for _, state := range s.rides[ride] {
		msg := state.msg
		msg.AgeSeconds = now.Sub(msg.Timestamp).Seconds()
		msg.Offline = now.Sub(msg.Timestamp) > liveFreshness
		retainOffline := len(includeOffline) > 0 && includeOffline[0] && msg.SpeedKmh != -1
		if (now.Sub(msg.Timestamp) <= locationTTL || (retainOffline && now.Sub(msg.Timestamp) <= lastLocationRetention)) && (includeStopped || msg.SpeedKmh != -1) {
			if msg.Offline && !retainOffline && msg.SpeedKmh != -1 {
				continue
			}
			result = append(result, msg)
		}
	}
	s.mu.RUnlock()
	sort.Slice(result, func(i, j int) bool { return result[i].UserID < result[j].UserID })
	return result
}

// A stream holds one revision cursor, rather than retaining a map of every
// rider's last message per viewer. Latest rider state is shared by the hub.
func (s *latestLocations) updates(ride string, after uint64) []locationState {
	now := time.Now().UTC()
	s.mu.Lock()
	result := make([]locationState, 0)
	for user, state := range s.rides[ride] {
		if now.Sub(state.msg.Timestamp) > liveFreshness && state.msg.SpeedKmh != -1 && !state.msg.Offline {
			// Preserve the actual last fix; disconnecting is not consent to
			// invent a new location or an explicit request to stop sharing.
			state.msg.Offline = true
			s.revision++
			state.revision = s.revision
			s.rides[ride][user] = state
		}
		if state.revision > after && ((state.msg.SpeedKmh != -1 && now.Sub(state.msg.Timestamp) <= lastLocationRetention) || now.Sub(state.msg.Timestamp) <= locationTTL) {
			state.msg.AgeSeconds = now.Sub(state.msg.Timestamp).Seconds()
			result = append(result, state)
		}
	}
	s.mu.Unlock()
	sort.Slice(result, func(i, j int) bool { return result[i].revision < result[j].revision })
	return result
}

// State and notification are committed together. Tombstones prevent an older
// delayed update from resurrecting a rider who switched location sharing off.
var saveLiveLocation = redis.NewScript(`
 local previous=redis.call('ZSCORE',KEYS[2],ARGV[1])
 if previous and tonumber(previous)>tonumber(ARGV[2]) then return 0 end
 if previous and tonumber(previous)==tonumber(ARGV[2]) then
  local existing=redis.call('HGET',KEYS[1],ARGV[1])
  if existing and cjson.decode(existing).speed_kmh == -1 then return 0 end
 end
 local stale=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',ARGV[4])
 for _,id in ipairs(stale) do redis.call('HDEL',KEYS[1],id) end
 redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',ARGV[4])
 redis.call('HSET',KEYS[1],ARGV[1],ARGV[3])
 redis.call('ZADD',KEYS[2],ARGV[2],ARGV[1])
 redis.call('EXPIRE',KEYS[1],86400)
 redis.call('EXPIRE',KEYS[2],86400)
 redis.call('PUBLISH',KEYS[3],ARGV[3])
 return 1
`)

func liveKeys(ride string) []string {
	prefix := "ride:tracking:{" + ride + "}"
	return []string{prefix + ":latest", prefix + ":timestamps", "ride:tracking:" + ride}
}

func (h *Hub) Snapshot(ctx context.Context, ride string, includeStopped bool, includeOffline ...bool) ([]LocationBroadcast, error) {
	if h.redisClient != nil {
		lookupCtx, cancel := context.WithTimeout(ctx, time.Second)
		defer cancel()
		values, err := h.redisClient.HGetAll(lookupCtx, liveKeys(ride)[0]).Result()
		if err != nil {
			return h.locations.snapshot(ride, includeStopped, includeOffline...), fmt.Errorf("live snapshot unavailable: %w", err)
		}
		for _, payload := range values {
			var msg LocationBroadcast
			// These payloads were validated at ingress. Do not apply the live
			// upload age limit to a retained, explicitly offline snapshot.
			if json.Unmarshal([]byte(payload), &msg) == nil && msg.RideID == ride && !msg.Timestamp.IsZero() && time.Since(msg.Timestamp) <= lastLocationRetention {
				_, _ = h.locations.set(msg)
			}
		}
	}
	return h.locations.snapshot(ride, includeStopped, includeOffline...), nil
}

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
)

var errSuperseded = errors.New("superseded observation")

// The latest observation remains the only coordinate-bearing entry. The
// sorted set is a short index of changed riders, coalesced by rider. A stop
// remains authoritative well beyond expiry of the change index. All keys
// have the same ride hash tag; the Pub/Sub topic is not a Redis key.
var commitPosition = redis.NewScript(`
local fence=redis.call('HGET',KEYS[4],ARGV[1])
if fence then
 if tonumber(ARGV[2])<=tonumber(fence) then return 'denied' end
 if fence~=ARGV[7] then return 'check:'..fence end
end
local session=redis.call('HGET',KEYS[7],ARGV[1])
local previous=redis.call('ZSCORE',KEYS[2],ARGV[1])
local stop=ARGV[5]=='-1'
local start=ARGV[9]=='1'
if not stop then
 if start then
  if session=='!'..ARGV[8] then return 'denied' end
 elseif session and session~=ARGV[8] then return 'denied'
 elseif not session and (fence or ARGV[8]~='' or previous or redis.call('HEXISTS',KEYS[1],ARGV[1])==1) then
  -- No proof that this legacy request belongs to the previous session.
  return 'denied'
 end
elseif session and ARGV[8]~='' and session~=ARGV[8] and session~='!'..ARGV[8] then
 return 'denied'
end
if previous and tonumber(previous)>tonumber(ARGV[2]) then return 'superseded' end
if previous and tonumber(previous)==tonumber(ARGV[2]) then
 local current=redis.call('HGET',KEYS[1],ARGV[1])
 if current==ARGV[3] and (not start or session==ARGV[8]) then return 'stale' end
 if current and cjson.decode(current).speed_kmh==-1 then return 'superseded' end
end
local now=redis.call('TIME')
local micros=tonumber(now[1])*1000000+tonumber(now[2])
local expired=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',micros-86400000000)
for _,id in ipairs(expired) do
 redis.call('HDEL',KEYS[1],id)
 redis.call('HDEL',KEYS[3],id)
 redis.call('HDEL',KEYS[7],id)
 redis.call('ZREM',KEYS[2],id)
end
if not previous and redis.call('HLEN',KEYS[1])>=256 then return 'full' end
local version=math.max(micros,tonumber(redis.call('GET',KEYS[6]) or '0')+1)
redis.call('HSET',KEYS[1],ARGV[1],ARGV[3])
redis.call('ZADD',KEYS[2],ARGV[2],ARGV[1])
if stop and (not session or string.sub(session,1,1)~='!') then
 redis.call('HSET',KEYS[7],ARGV[1],'!'..(session or ARGV[8]))
elseif start or not session then
 redis.call('HSET',KEYS[7],ARGV[1],ARGV[8])
end
if not stop then redis.call('HSET',KEYS[3],ARGV[1],ARGV[4]) end
redis.call('EXPIRE',KEYS[7],86400)
redis.call('ZREMRANGEBYSCORE',KEYS[5],'-inf',micros-30000000)
redis.call('ZADD',KEYS[5],version,ARGV[1])
redis.call('SET',KEYS[6],string.format('%.0f',version),'EX',30)
redis.call('EXPIRE',KEYS[5],30)
redis.call('EXPIRE',KEYS[1],86400)
redis.call('EXPIRE',KEYS[2],86400)
redis.call('EXPIRE',KEYS[3],86400)
redis.call('PUBLISH',ARGV[6],ARGV[3])
return 'accepted'
`)

func authorityKeys(ride string) []string {
	p := platform.LivePrefix(ride)
	return []string{p + ":latest", p + ":timestamps", p + ":seen", p + ":fences", p + ":changes", p + ":cursor", p + ":sessions"}
}

func (h *Hub) commit(ctx context.Context, msg LocationBroadcast) error {
	if h.redisClient == nil {
		return errors.New("live authority unavailable")
	}
	raw, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	keys := authorityKeys(msg.RideID)
	fence := ""
	for attempt := 0; attempt < 2; attempt++ {
		result, err := commitPosition.Run(ctx, h.redisClient, keys, msg.UserID, msg.Timestamp.UnixMicro(), raw,
			msg.Timestamp.UTC().Format(time.RFC3339Nano), msg.SpeedKmh, "ride:tracking:"+msg.RideID, fence, msg.session, msg.start).Text()
		if err != nil {
			return fmt.Errorf("live commit failed: %w", err)
		}
		switch result {
		case "stale":
			return nil
		case "superseded":
			return errSuperseded
		case "denied":
			return errMembershipDenied
		case "full":
			return errLocationCapacity
		case "accepted":
			// Subscribed rooms receive the ordered publication. Dispatching
			// responses too could race a newer revocation on this same process.
			return nil
		default:
			// Never trust a cached pre-removal grant. Retry only if the same
			// fence is still present after a successful fresh check.
			if len(result) <= 6 || result[:6] != "check:" || attempt != 0 || extractBearerTokenFromContext(ctx) == "" {
				return errMembershipDenied
			}
			fence = result[6:]
			if err := checkRideMembership(ctx, msg.UserID, msg.RideID, false); err != nil {
				return err
			}
		}
	}
	return errMembershipDenied
}

// Always read full state for a newly joined viewer. For background repair,
// query each changed rider only once, even after many missed notifications.
// An absent or expired cursor forces a full snapshot. Read the fence set
// alongside the data so a lost removal notification is also repaired.
var readPositionChanges = redis.NewScript(`
local v=redis.call('GET',KEYS[3]) or '0'
local now=redis.call('TIME')
local after=tonumber(ARGV[1])
local data={}
local full=after==0 or after>tonumber(v) or after<=tonumber(now[1])*1000000+tonumber(now[2])-30000000 or redis.call('EXISTS',KEYS[2])==0
if full then
 data=redis.call('HGETALL',KEYS[1])
else
 local ids=redis.call('ZRANGEBYSCORE',KEYS[2],'('..ARGV[1],'+inf')
 for _,id in ipairs(ids) do
  local value=redis.call('HGET',KEYS[1],id)
  if value then table.insert(data,id);table.insert(data,value) end
 end
end
return {v,data,redis.call('HGETALL',KEYS[4]),full and 1 or 0}
`)

func (h *Hub) sharedChanges(ctx context.Context, ride string, after int64) (map[string]string, int64, error) {
	h.locations.mu.RLock()
	barrier := h.locations.revision
	h.locations.mu.RUnlock()
	keys := authorityKeys(ride)
	rows, err := readPositionChanges.Run(ctx, h.redisClient, []string{keys[0], keys[4], keys[5], keys[3]}, after).Slice()
	if err != nil {
		return nil, 0, err
	}
	bad := errors.New("invalid live reconciliation result")
	if len(rows) != 4 {
		return nil, 0, bad
	}
	version, ok := rows[0].(string)
	if !ok {
		return nil, 0, bad
	}
	cursor, err := strconv.ParseInt(version, 10, 64)
	if err != nil {
		return nil, 0, bad
	}
	data, ok := rows[1].([]any)
	fences, ok2 := rows[2].([]any)
	if !ok || !ok2 || len(data)%2 != 0 || len(fences)%2 != 0 {
		return nil, 0, bad
	}
	values := make(map[string]string, len(data)/2)
	for i := 0; i < len(data); i += 2 {
		id, ok := data[i].(string)
		payload, ok2 := data[i+1].(string)
		if !ok || !ok2 {
			return nil, 0, bad
		}
		values[id] = payload
	}
	for i := 0; i < len(fences); i += 2 {
		id, ok := fences[i].(string)
		raw, ok2 := fences[i+1].(string)
		cutoff, err := strconv.ParseInt(raw, 10, 64)
		if !ok || !ok2 || err != nil {
			return nil, 0, bad
		}
		h.revoke(ride, id, time.UnixMicro(cutoff).UTC())
	}
	if rows[3] == int64(1) {
		h.dropMissing(ride, barrier, values)
	}
	return values, cursor, nil
}

// A full read replaces data lost on a store reset. Preserve concurrent
// publications and wake existing viewers with a coordinate-free removal.
func (h *Hub) dropMissing(ride string, barrier uint64, values map[string]string) {
	s := h.locations
	s.mu.Lock()
	var wake *LocationBroadcast
	for user, state := range s.rides[ride] {
		if _, ok := values[user]; ok || state.revision > barrier || state.msg.SpeedKmh == -1 {
			continue
		}
		stop := LocationBroadcast{RideID: ride, UserID: user, SpeedKmh: -1, Timestamp: state.msg.Timestamp}
		s.revision++
		s.rides[ride][user] = newLocationState(stop, s.revision)
		delete(s.views, ride)
		wake = &stop
	}
	s.mu.Unlock()
	if wake != nil {
		h.notify(ride, *wake)
	}
}

// A membership removal must also cancel open streams for that rider. A
// subsequent, independently authorized session can reconnect after the fence.
func (h *Hub) revoke(ride, user string, at time.Time) {
	h.RLock()
	for c := range h.rooms[ride] {
		if c.user == user && !c.opened.After(at) && c.close != nil {
			c.close()
		}
	}
	h.RUnlock()
	_ = h.DispatchLocal(ride, LocationBroadcast{RideID: ride, UserID: user, SpeedKmh: -1, Timestamp: at})
}

func (h *Hub) repair(ctx context.Context, ride string, after int64) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	values, cursor, err := h.sharedChanges(ctx, ride, after)
	if err != nil {
		return 0, err
	}
	if err = h.mergeLocations(ride, values); err != nil {
		return 0, err
	}
	return cursor, nil
}

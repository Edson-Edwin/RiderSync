package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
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
	msg                    LocationBroadcast
	revision               uint64
	prefixOnce             sync.Once
	prefix                 []byte
	compactOnce, tupleOnce sync.Once
	compact, tuple         []byte
}

func newLocationState(msg LocationBroadcast, revision uint64) *locationState {
	// Only the observation age varies by viewer. Keep the encoded prefix immutable.
	msg.AgeSeconds = 0
	return &locationState{msg: msg, revision: revision}
}

// A negotiated live frame inherits ride and freshness from the subscription.
// Never shorten a retained observation or a stop. Encode each requested form
// once per fix, regardless of the number of viewers sharing the room.
func (state *locationState) compactFrame(tuple bool) []byte {
	msg := state.msg
	if msg.Offline || msg.SpeedKmh == -1 {
		return nil
	}
	if tuple {
		state.tupleOnce.Do(func() {
			// Position in this tuple is the v2 wire contract. JSON escaping,
			// timestamp precision, optional accuracy and float precision must
			// be identical for every client. Inputs are validated on ingest.
			id, err := json.Marshal(msg.UserID)
			if err != nil {
				return
			}
			frame := make([]byte, 0, 136+len(id))
			frame = append(frame, "data: ["...)
			frame = append(frame, id...)
			frame = append(frame, ',', '"')
			frame = msg.Timestamp.AppendFormat(frame, time.RFC3339Nano)
			frame = append(frame, '"')
			for _, v := range [...]float64{msg.Latitude, msg.Longitude, msg.SpeedKmh, msg.Heading} {
				frame = strconv.AppendFloat(append(frame, ','), v, 'g', -1, 64)
			}
			if msg.Accuracy == nil {
				frame = append(frame, ",null"...)
			} else {
				frame = strconv.AppendFloat(append(frame, ','), *msg.Accuracy, 'g', -1, 64)
			}
			state.tuple = append(frame, ']', '\n', '\n')
		})
		return state.tuple
	}
	state.compactOnce.Do(func() {
		payload, err := json.Marshal(struct {
			UserID    string    `json:"user_id"`
			Timestamp time.Time `json:"timestamp"`
			Latitude  float64   `json:"latitude"`
			Longitude float64   `json:"longitude"`
			Speed     float64   `json:"speed_kmh,omitempty"`
			Heading   float64   `json:"heading,omitempty"`
			Accuracy  *float64  `json:"accuracy,omitempty"`
		}{msg.UserID, msg.Timestamp, msg.Latitude, msg.Longitude, msg.SpeedKmh, msg.Heading, msg.Accuracy})
		if err == nil {
			state.compact = append(append([]byte("data: "), payload...), '\n', '\n')
		}
	})
	return state.compact
}

func (state *locationState) frame(dst []byte, now time.Time) ([]byte, error) {
	// Most subscribers negotiate compact events. Materialize the full prefix
	// only for a legacy reader, a stop or a retained offline observation.
	state.prefixOnce.Do(func() {
		payload, err := json.Marshal(state.msg)
		if err == nil {
			state.prefix = append([]byte("data: "), payload[:len(payload)-1]...)
		}
	})
	if state.prefix == nil {
		return nil, errors.New("invalid live event")
	}
	dst = append(dst[:0], state.prefix...)
	dst = append(dst, `,"age_seconds":`...)
	dst = strconv.AppendFloat(dst, max(0, now.Sub(state.msg.Timestamp).Seconds()), 'f', -1, 64)
	return append(dst, "}\n\n"...), nil
}

type roomView struct {
	ordered []*locationState
	expires time.Time
	// While pending, only the writer owns ordered. The first reader seals it.
	pending bool
}

// replace moves an existing rider to the newest revision. Copy the pointer
// slice only on the first change after a read. Expiry, stops and roster
// changes take the full rebuild path. Keep the old earliest deadline even
// when the changed rider moved it forward, so expiration is never postponed.
func (v roomView) replace(old, next *locationState, now time.Time) (roomView, bool) {
	if old == nil || next.msg.Offline || next.msg.SpeedKmh == -1 || !now.Before(v.expires) || !now.Before(next.msg.Timestamp.Add(liveFreshness)) {
		return roomView{}, false
	}
	i := sort.Search(len(v.ordered), func(i int) bool { return v.ordered[i].revision >= old.revision })
	if i == len(v.ordered) || v.ordered[i] != old {
		return roomView{}, false
	}
	if !v.pending {
		v.ordered = slices.Clone(v.ordered)
		v.pending = true
	}
	copy(v.ordered[i:], v.ordered[i+1:])
	v.ordered[len(v.ordered)-1] = next
	if until := next.msg.Timestamp.Add(liveFreshness); until.Before(v.expires) {
		v.expires = until
	}
	return v, true
}

type latestLocations struct {
	mu       sync.RWMutex
	rides    map[string]map[string]*locationState
	views    map[string]roomView
	count    int
	revision uint64
}

func newLatestLocations() *latestLocations {
	return &latestLocations{views: make(map[string]roomView), rides: make(map[string]map[string]*locationState)}
}

func (s *latestLocations) pruneLocked(now time.Time) {
	for ride, riders := range s.rides {
		for user, state := range riders {
			if now.Sub(state.msg.Timestamp) > lastLocationRetention || (state.msg.SpeedKmh == -1 && now.Sub(state.msg.Timestamp) > locationTTL) {
				delete(s.views, ride)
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
		// The shared hash retains stops for 24h. Only an existing cached fix
		// needs suppression beyond the live upload/replay interval.
		if msg.SpeedKmh == -1 && time.Since(msg.Timestamp) > locationTTL {
			return false, nil
		}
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
		riders = make(map[string]*locationState)
		s.rides[msg.RideID] = riders
	}
	s.revision++
	next := newLocationState(msg, s.revision)
	if view, ok := s.views[msg.RideID]; ok {
		if updated, valid := view.replace(riders[msg.UserID], next, time.Now()); valid {
			s.views[msg.RideID] = updated
		} else {
			delete(s.views, msg.RideID)
		}
	}
	riders[msg.UserID] = next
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
func (v roomView) since(after uint64) []*locationState {
	i := sort.Search(len(v.ordered), func(i int) bool { return v.ordered[i].revision > after })
	return v.ordered[i:]
}

func (s *latestLocations) updates(ride string, after uint64) []*locationState {
	now := time.Now()
	s.mu.RLock()
	view, ok := s.views[ride]
	s.mu.RUnlock()
	if ok && !view.pending && now.Before(view.expires) {
		return view.since(after)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now = time.Now()
	if view, ok = s.views[ride]; ok && now.Before(view.expires) {
		if view.pending {
			view.pending = false
			s.views[ride] = view
		}
		return view.since(after)
	}
	riders := s.rides[ride]
	if len(riders) == 0 {
		return nil
	}
	// Rebuild once per roster change or freshness boundary. A slow writer may still
	// reference the previous view, so never mutate a published entry or slice.
	view = roomView{ordered: make([]*locationState, 0, len(riders)), expires: now.Add(lastLocationRetention)}
	for user, state := range riders {
		msg := state.msg
		until := msg.Timestamp.Add(lastLocationRetention)
		if msg.SpeedKmh == -1 {
			until = msg.Timestamp.Add(locationTTL)
		} else if !msg.Offline {
			freshUntil := msg.Timestamp.Add(liveFreshness)
			if now.Before(freshUntil) {
				until = freshUntil
			} else {
				msg.Offline = true
				s.revision++
				state = newLocationState(msg, s.revision)
				riders[user] = state
			}
		}
		if !now.Before(until) {
			continue
		}
		if until.Before(view.expires) {
			view.expires = until
		}
		view.ordered = append(view.ordered, state)
	}
	slices.SortFunc(view.ordered, func(a, b *locationState) int { return cmp.Compare(a.revision, b.revision) })
	s.views[ride] = view
	return view.since(after)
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
	err := h.refreshRide(ctx, ride)
	return h.locations.snapshot(ride, includeStopped, includeOffline...), err
}

func (h *Hub) refreshRide(ctx context.Context, ride string) error {
	if h.redisClient == nil {
		if h.authority {
			return errors.New("shared live state unavailable")
		}
		return nil
	}
	// Scope sharing to raw ride state. The caller owns authorization and
	// visibility. One disconnect must not cancel another viewer's refresh.
	result := h.refreshes.DoChan(ride, func() (any, error) {
		lookupCtx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if h.authority {
			_, err := h.repair(lookupCtx, ride, 0)
			return nil, err
		}
		values, err := h.redisClient.HGetAll(lookupCtx, liveKeys(ride)[0]).Result()
		if err != nil {
			return nil, fmt.Errorf("live snapshot unavailable: %w", err)
		}
		return nil, h.mergeLocations(ride, values)
	})
	select {
	case <-ctx.Done():
		return ctx.Err()
	case r := <-result:
		return r.Err
	}
}

func (h *Hub) mergeLocations(ride string, values map[string]string) error {
	var mergeErr error
	var wake *LocationBroadcast
	// A full cache can still accept updates and stops for existing riders.
	// Finish reconciling before waking streams, even on partial capacity.
	for user, payload := range values {
		var msg LocationBroadcast
		if json.Unmarshal([]byte(payload), &msg) != nil || msg.RideID != ride || msg.UserID != user || msg.Timestamp.IsZero() {
			if h.authority {
				return errors.New("invalid authoritative observation")
			}
			continue
		}
		if time.Since(msg.Timestamp) > lastLocationRetention {
			continue
		}
		accepted, err := h.cachePosition(msg)
		if err != nil && mergeErr == nil {
			mergeErr = err
		}
		if accepted && (wake == nil || msg.SpeedKmh == -1) {
			wake = &msg
		}
	}
	if wake != nil {
		h.notify(ride, *wake)
	}
	return mergeErr
}

// Reclaim only dormant rooms on pressure. A new subscriber hydrates from
// shared state, so live accuracy and offline retention remain unchanged.
func (h *Hub) cachePosition(msg LocationBroadcast) (bool, error) {
	accepted, err := h.locations.set(msg)
	if !h.authority || !errors.Is(err, errLocationCapacity) {
		return accepted, err
	}
	h.RLock()
	s := h.locations
	s.mu.Lock()
	for ride, states := range s.rides {
		if ride == msg.RideID || len(h.rooms[ride]) != 0 {
			continue
		}
		s.count -= len(states)
		delete(s.views, ride)
		delete(s.rides, ride)
	}
	s.mu.Unlock()
	h.RUnlock()
	return s.set(msg)
}

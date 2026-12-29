package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
	"golang.org/x/sync/singleflight"
)

const maxInstanceStreams = 256

type Hub struct {
	refreshes      singleflight.Group
	authority      bool
	window         time.Duration
	pending        map[string]*time.Timer
	maxRideStreams int
	sync.RWMutex
	rooms       map[string]map[*SSEClient]bool
	redisClient *redis.Client
	subs        map[string]*redis.PubSub
	cancels     map[string]context.CancelFunc
	locations   *latestLocations
	closed      bool
}

func newHub(redisAddr string) *Hub {
	maxRideStreams, err := strconv.Atoi(platform.Env("WS_MAX_STREAMS_PER_RIDE", "64"))
	if err != nil || maxRideStreams < 1 || maxRideStreams > maxInstanceStreams {
		log.Fatalf("WS_MAX_STREAMS_PER_RIDE must be between 1 and %d", maxInstanceStreams)
	}
	window, err := strconv.Atoi(platform.Env("WS_FANOUT_WINDOW_MS", "0"))
	if err != nil || window < 0 || window > 20 {
		log.Fatal("WS_FANOUT_WINDOW_MS must be between 0 and 20")
	}
	h := &Hub{
		authority:      platform.LiveAuthorityEnabled(),
		window:         time.Duration(window) * time.Millisecond,
		pending:        make(map[string]*time.Timer),
		maxRideStreams: maxRideStreams,
		locations:      newLatestLocations(),
		rooms:          make(map[string]map[*SSEClient]bool),
		subs:           make(map[string]*redis.PubSub),
		cancels:        make(map[string]context.CancelFunc),
	}
	if strings.TrimSpace(redisAddr) != "" {
		options, err := platform.RedisOptions(redisAddr)
		if err != nil {
			log.Fatal(err)
		}
		if h.authority {
			// A subscription is held per active ride. Live fixes are small.
			// The Redis reader can still assemble larger snapshot replies.
			options.ReadBufferSize = 4096
			options.WriteBufferSize = 4096
		}
		rdb := redis.NewClient(options)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := rdb.Ping(ctx).Err(); err != nil {
			log.Printf("[WARN] Redis is not ready: %v. Distributed delivery is unavailable.", err)
		} else {
			log.Print("Connected to Redis Pub/Sub")
		}
		h.redisClient = rdb
	}
	return h
}

var hub = newHub(platform.Env("REDIS_URL", os.Getenv("REDIS_ADDR")))

func (h *Hub) Register(client *SSEClient) bool {
	h.Lock()
	total := 0
	for _, clients := range h.rooms {
		total += len(clients)
	}
	if h.closed || total >= maxInstanceStreams || len(h.rooms[client.ride]) >= h.maxRideStreams {
		h.Unlock()
		if client.close != nil {
			client.close()
		}
		return false
	}
	room, exists := h.rooms[client.ride]
	var subCtx context.Context
	if !exists {
		room = make(map[*SSEClient]bool)
		h.rooms[client.ride] = room
		if h.redisClient != nil {
			var cancel context.CancelFunc
			subCtx, cancel = context.WithCancel(context.Background())
			h.cancels[client.ride] = cancel
		}
	}
	room[client] = true
	h.Unlock()
	if subCtx != nil {
		// Subscription setup performs I/O outside the hub lock. Confirm readiness
		// before loading the initial snapshot, avoiding a subscribe/snapshot gap.
		pubsub := h.redisClient.Subscribe(subCtx, "ride:tracking:"+client.ride)
		readyCtx, cancel := context.WithTimeout(subCtx, time.Second)
		_, err := pubsub.Receive(readyCtx)
		cancel()
		h.Lock()
		if subCtx.Err() != nil || h.closed {
			h.Unlock()
			_ = pubsub.Close()
			h.Unregister(client)
			return false
		}
		h.subs[client.ride] = pubsub
		h.Unlock()
		if err != nil {
			log.Printf("[WARN] Live subscription setup: %v", err)
		}
		go h.listenRedis(subCtx, client.ride, pubsub)
		go h.reconcileRoom(subCtx, client.ride)
	}
	return true
}

func (h *Hub) Unregister(client *SSEClient) {
	h.Lock()
	var cancel context.CancelFunc
	var pubsub *redis.PubSub
	room := h.rooms[client.ride]
	if !room[client] {
		h.Unlock()
		return
	}
	delete(room, client)
	if len(room) == 0 {
		delete(h.rooms, client.ride)
		h.cancelPending(client.ride)
		cancel = h.cancels[client.ride]
		delete(h.cancels, client.ride)
		pubsub = h.subs[client.ride]
		delete(h.subs, client.ride)
	}
	close(client.ch)
	h.Unlock()
	if cancel != nil {
		cancel()
	}
	if pubsub != nil {
		_ = pubsub.Close()
	}
}

func (h *Hub) Close() {
	h.Lock()
	h.closed = true
	for ride := range h.pending {
		h.cancelPending(ride)
	}
	var clients []*SSEClient
	var cancels []context.CancelFunc
	var subscriptions []*redis.PubSub
	for _, room := range h.rooms {
		for client := range room {
			clients = append(clients, client)
		}
	}
	for _, cancel := range h.cancels {
		cancels = append(cancels, cancel)
	}
	for _, sub := range h.subs {
		subscriptions = append(subscriptions, sub)
	}
	h.Unlock()
	for _, client := range clients {
		if client.close != nil {
			client.close()
		}
	}
	for _, cancel := range cancels {
		cancel()
	}
	for _, sub := range subscriptions {
		_ = sub.Close()
	}
	if h.redisClient != nil {
		_ = h.redisClient.Close()
	}
}

func (h *Hub) Broadcast(ctx context.Context, msg LocationBroadcast) error {
	if msg.SpeedKmh == -1 {
		msg.Latitude = 0
		msg.Longitude = 0
		msg.Heading = 0
		msg.Accuracy = nil
	}
	if h.authority {
		return h.commit(ctx, msg)
	}
	if platform.Env("TELEMETRY_MODE", "kafka") == "redis" {
		saveCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		err := platform.SaveGPSLocation(saveCtx, h.redisClient, platform.GPSLocation{
			UserID: msg.UserID, RideID: msg.RideID, Latitude: msg.Latitude, Longitude: msg.Longitude,
			SpeedKmh: msg.SpeedKmh, Heading: msg.Heading, Timestamp: msg.Timestamp,
		})
		cancel()
		if err != nil {
			return fmt.Errorf("GPS storage unavailable: %w", err)
		}
	}
	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("marshal location broadcast: %w", err)
	}
	if h.redisClient != nil {
		publishCtx, cancel := context.WithTimeout(ctx, time.Second)
		accepted, err := saveLiveLocation.Run(publishCtx, h.redisClient, liveKeys(msg.RideID), msg.UserID, msg.Timestamp.UnixMicro(), payload, time.Now().Add(-lastLocationRetention).UnixMicro()).Int()
		cancel()
		if err == nil {
			if accepted != 0 {
				return h.DispatchLocal(msg.RideID, msg)
			}
			return nil
		}
		// Keep viewers on this instance live even when distributed delivery fails.
		if localErr := h.DispatchLocal(msg.RideID, msg); localErr != nil {
			return localErr
		}
		log.Printf("[WARN] Distributed live delivery unavailable: %v", err)
		return err
	}
	return h.DispatchLocal(msg.RideID, msg)
}

func (h *Hub) listenRedis(ctx context.Context, rideID string, pubsub *redis.PubSub) {
	ch := pubsub.Channel(redis.WithChannelSize(16))
	for {
		select {
		case <-ctx.Done():
			return
		case redisMsg, ok := <-ch:
			if !ok {
				return
			}
			var event struct {
				LocationBroadcast
				Revoked bool `json:"revoked"`
			}
			msg := &event.LocationBroadcast
			if json.Unmarshal([]byte(redisMsg.Payload), &event) != nil || msg.RideID != rideID || msg.Timestamp.IsZero() {
				continue
			}
			observed := msg.Timestamp
			if validateLocationBroadcast(msg, msg.UserID) != nil {
				continue
			}
			// Ingest has already normalized the timestamp. Clock skew on a
			// subscriber must not change ordering relative to the shared state.
			msg.Timestamp = observed
			if event.Revoked && msg.SpeedKmh == -1 {
				h.revoke(rideID, msg.UserID, msg.Timestamp)
				continue
			}
			h.DispatchLocal(rideID, *msg)
		}
	}
}

func (h *Hub) DispatchLocal(rideID string, msg LocationBroadcast) error {
	accepted, err := h.cachePosition(msg)
	if err != nil {
		log.Printf("[WARN] %v", err)
		return err
	}
	if accepted {
		h.notify(rideID, msg)
	}
	return nil
}

func (h *Hub) notify(rideID string, msg LocationBroadcast) {
	h.Lock()
	defer h.Unlock()
	if h.closed || len(h.rooms[rideID]) == 0 {
		return
	}
	if h.window > 0 && msg.SpeedKmh != -1 {
		// A fixed window, never a resetting debounce. Continuous traffic cannot
		// postpone the flush. A stop wakes the whole room immediately.
		if h.pending[rideID] == nil {
			var timer *time.Timer
			timer = time.AfterFunc(h.window, func() {
				h.Lock()
				defer h.Unlock()
				if h.pending[rideID] != timer {
					return
				}
				delete(h.pending, rideID)
				h.wakeRoom(rideID, msg)
			})
			h.pending[rideID] = timer
		}
		return
	}
	h.cancelPending(rideID)
	h.wakeRoom(rideID, msg)
	return
}

func (h *Hub) cancelPending(ride string) {
	if timer := h.pending[ride]; timer != nil {
		timer.Stop()
		delete(h.pending, ride)
	}
}

// Caller holds the hub lock. Only the latest-state cursor carries data.
func (h *Hub) wakeRoom(rideID string, msg LocationBroadcast) {
	for client := range h.rooms[rideID] {
		select {
		case client.ch <- msg:
		default:
			// Notifications contain no history: the handler reads the latest state
			// for every rider. A full mailbox must retain the newest notification.
			select {
			case <-client.ch:
			default:
			}
			select {
			case client.ch <- msg:
			default:
			}
		}
	}
}

// Pub/Sub can silently miss a final update. Reconcile independently of
// stream liveness, once per subscribed room, even when no more fixes arrive.
func (h *Hub) reconcileRoom(ctx context.Context, ride string) {
	var cursor int64
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			var err error
			if h.authority {
				cursor, err = h.repair(ctx, ride, cursor)
				if err != nil && ctx.Err() == nil {
					// Clients must reauthorize before resuming after a store outage.
					h.RLock()
					for c := range h.rooms[ride] {
						if c.close != nil {
							c.close()
						}
					}
					h.RUnlock()
				}
			} else {
				err = h.refreshRide(ctx, ride)
			}
			if err != nil && ctx.Err() == nil {
				log.Printf("[WARN] Live reconciliation unavailable: %v", err)
			}
		}
	}
}

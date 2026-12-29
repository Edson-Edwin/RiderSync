package main

import (
	"context"
	"crypto/md5"
	"encoding/json"
	"log"
	"math"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
	"github.com/segmentio/kafka-go"
)

func (c *call) key(suffix string) string         { return "ride:tracking:{" + c.id + "}:" + suffix }
func (c *call) membershipKey(user string) string { return "live-membership:" + c.id + ":" + user }
func unavailable()                               { fail(503, "Live locations unavailable") }
func observed(v any) time.Time {
	t, now := when(v), time.Now()
	if t.Before(now.Add(-24*time.Hour)) || t.After(now.Add(5*time.Second)) {
		return time.Time{}
	}
	return t.UTC()
}

// Same atomic fence, session removal and stop notification as the realtime writer.
// If the SQL transaction subsequently fails, tracking remains stopped.
var revokeScript = redis.NewScript(`
 local seen=redis.call('HGET',KEYS[1],ARGV[1])
 local previous=redis.call('HGET',KEYS[2],ARGV[1])
 if not previous or tonumber(previous)<tonumber(ARGV[2]) then redis.call('HSET',KEYS[2],ARGV[1],ARGV[2]) end
 redis.call('EXPIRE',KEYS[2],86400)
 redis.call('HDEL',KEYS[1],ARGV[1])
 redis.call('HDEL',KEYS[3],ARGV[1])
 redis.call('ZREM',KEYS[4],ARGV[1])
 redis.call('ZREM',KEYS[5],ARGV[1])
 redis.call('HDEL',KEYS[6],ARGV[1])
 redis.call('PUBLISH',ARGV[3],ARGV[4])
 return seen or ''`)

func (c *call) revoke(user string) {
	c.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", c.membershipKey(user))
	now := time.Now().UTC().Truncate(time.Microsecond)
	stop := jsonBytes(obj{"ride_id": c.id, "user_id": user, "timestamp": now, "speed_kmh": -1, "latitude": 0, "longitude": 0, "revoked": true})
	keys := []string{c.key("seen"), c.key("fences"), c.key("latest"), c.key("timestamps"), c.key("changes"), c.key("sessions")}
	last, err := revokeScript.Run(c.ctx, c.cache, keys, user, now.UnixMicro(), "ride:tracking:"+c.id, stop).Text()
	if err != nil {
		unavailable()
	}
	if t := observed(last); !t.IsZero() {
		c.exec("UPDATE roll_call_members SET last_observed_at=greatest(last_observed_at,$3) WHERE ride_id=$1 AND user_id=$2 AND membership_active", c.id, user, t)
	}
}
func (c *call) removeRoom(r obj) {
	for _, uid := range c.tracking(r) {
		c.revoke(uid)
	}
	if c.cache.Del(c.ctx, c.key("latest"), c.key("timestamps"), c.key("seen"), c.key("changes"), c.key("sessions"), c.key("cursor")).Err() != nil {
		unavailable()
	}
}
func coordinates(p obj) bool {
	lat, a := p["latitude"].(float64)
	lon, b := p["longitude"].(float64)
	return a && b && math.Abs(lat) <= 90 && math.Abs(lon) <= 180
}
func (c *call) current(users []string) []obj {
	data := []obj{}
	if len(users) == 0 {
		return data
	}
	vals, err := c.cache.HMGet(c.ctx, c.key("latest"), users...).Result()
	if err != nil || len(vals) != len(users) {
		unavailable()
	}
	for i, v := range vals {
		if v == nil {
			continue
		}
		var point obj
		if json.Unmarshal([]byte(str(v)), &point) != nil {
			unavailable()
		}
		t := observed(point["timestamp"])
		speed, a := point["speed_kmh"].(float64)
		_, b := point["heading"].(float64)
		if point["ride_id"] != c.id || point["user_id"] != users[i] || t.IsZero() || !a || !b || speed < 0 || !coordinates(point) {
			continue
		}
		row := pick(point, "ride_id user_id latitude longitude heading speed_kmh")
		// Java UUID.nameUUIDFromBytes has no namespace prefix.
		digest := md5.Sum([]byte(c.id + ":" + users[i]))
		digest[6] = digest[6]&0xf | 0x30
		digest[8] = digest[8]&0x3f | 0x80
		row["id"], row["created_at"], row["updated_at"] = uuid.UUID(digest).String(), t, t
		data = append(data, row)
	}
	return data
}
func (c *call) locations() any {
	write := c.r.Method == "POST"
	if write {
		c.requestBody()
	}
	c.awaitMembership()
	r := c.ride(false)
	if c.person(c.user)["status"] != "ACCEPTED" {
		fail(403, "User is not a valid participant of this ride")
	}
	const snapshots = "SELECT id,ride_id,user_id,latitude,longitude,speed_kmh,heading,created_at,updated_at FROM ride_location_snapshots WHERE ride_id=$1"
	if !write {
		if c.live {
			return c.current(c.tracking(r))
		}
		return c.rows(snapshots, c.id)
	}
	if r["status"] != "ACTIVE" {
		return nil
	}
	p := c.body
	if !coordinates(p) {
		fail(400, "Valid GPS coordinates are required")
	}
	now := time.Now()
	t := now
	if v, ok := p["timestamp"]; ok {
		t = when(v)
	}
	if t.Before(now.Add(-2*time.Minute)) || t.After(now.Add(5*time.Second)) {
		fail(400, "Invalid location timestamp")
	}
	// Legacy history uploads never republish a stopped realtime position.
	if c.live {
		if rows := c.current([]string{c.user}); len(rows) > 0 {
			return rows[0]
		}
		return nil
	}
	c.exec(`INSERT INTO ride_location_snapshots(ride_id,user_id,latitude,longitude,speed_kmh,heading,observed_at)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(ride_id,user_id) DO UPDATE SET
 latitude=excluded.latitude,longitude=excluded.longitude,speed_kmh=excluded.speed_kmh,heading=excluded.heading,
 updated_at=now(),observed_at=excluded.observed_at WHERE ride_location_snapshots.observed_at<=excluded.observed_at`,
		c.id, c.user, p["latitude"], p["longitude"], number(p["speedKmh"]), number(p["heading"]), t)
	return c.row(snapshots+" AND user_id=$2", c.id, c.user)
}

func (c *call) observations(self string) map[string]time.Time {
	out := map[string]time.Time{}
	if !c.live {
		return out
	}
	if self != "" {
		v, _ := c.cache.HGet(c.ctx, c.key("seen"), self).Result()
		if t := observed(v); !t.IsZero() {
			out[self] = t
		}
		return out
	}
	vals, _ := c.cache.HGetAll(c.ctx, c.key("seen")).Result()
	for uid, v := range vals {
		if t := observed(v); !t.IsZero() {
			out[uid] = t
		}
	}
	return out
}
func (c *call) checkpoint() {
	times := c.observations("")
	if len(times) > 0 {
		c.exec(`UPDATE roll_call_members m SET last_observed_at=t.value::timestamptz FROM jsonb_each_text($1::jsonb) t
 WHERE m.ride_id=$2 AND m.membership_active AND m.user_id::text=t.key AND (m.last_observed_at IS NULL OR m.last_observed_at<t.value::timestamptz)`, times, c.id)
	}
}

func (c *call) event(data obj) {
	key := uuid.NewString()
	data["eventId"], data["rideId"] = key, c.id
	c.exec("INSERT INTO ride_outbox(id,aggregate_key,payload) VALUES($1,$2,$3)", key, c.id, string(jsonBytes(data)))
}

func (s *server) workers(ctx context.Context) {
	transport, err := platform.Transport()
	if err != nil {
		panic(err)
	}
	defer transport.CloseIdleConnections()
	writer := &kafka.Writer{Addr: kafka.TCP(platform.Brokers()...), Topic: "ride.events", Transport: transport, Balancer: &kafka.Murmur2Balancer{}, BatchSize: 1, RequiredAcks: kafka.RequireAll, WriteTimeout: 5 * time.Second, MaxAttempts: 2, AllowAutoTopicCreation: true}
	defer writer.Close()
	relay := time.NewTimer(0)
	defer relay.Stop()
	sync := time.NewTicker(30 * time.Second)
	defer sync.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-relay.C:
			s.relay(ctx, writer)
			relay.Reset(5 * time.Second)
		case <-sync.C:
			if s.live {
				s.checkpointActive(ctx)
			}
		}
	}
}
func (s *server) checkpointActive(ctx context.Context) {
	c := &call{server: s, ctx: ctx, r: &http.Request{Method: "POST", URL: &url.URL{}}}
	defer func() {
		if recover() != nil {
			c.rollback()
			log.Print("roll-call checkpoint deferred")
		}
	}()
	rides := c.rows("SELECT c.ride_id FROM roll_calls c JOIN rides r ON r.id=c.ride_id WHERE r.status='ACTIVE'")
	c.commit()
	for _, r := range rides {
		c.id = str(r["ride_id"])
		c.checkpoint()
		c.commit()
	}
}
func (s *server) relay(ctx context.Context, w *kafka.Writer) {
	for range 20 {
		lease := uuid.NewString()
		var key, aggregate, payload string
		err := s.db.QueryRow(ctx, `WITH pending AS (SELECT id FROM ride_outbox WHERE available_at<=now()
   AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
   UPDATE ride_outbox o SET lease_id=$1,lease_until=now()+interval '30 seconds',attempts=attempts+1
   FROM pending WHERE o.id=pending.id RETURNING o.id::text,o.aggregate_key,o.payload`, lease).Scan(&key, &aggregate, &payload)
		if err != nil {
			return
		}
		send, cancel := context.WithTimeout(ctx, 5*time.Second)
		err = w.WriteMessages(send, kafka.Message{Key: []byte(aggregate), Value: []byte(payload), Headers: []kafka.Header{{Key: "SchemaVersion", Value: []byte("1")}, {Key: "EventID", Value: []byte(key)}}})
		cancel()
		if err != nil {
			_, _ = s.db.Exec(ctx, "UPDATE ride_outbox SET lease_id=NULL,lease_until=NULL,available_at=now()+interval '10 seconds' WHERE id=$1 AND lease_id=$2", key, lease)
			log.Print("ride event delivery deferred")
			return
		}
		if _, err = s.db.Exec(ctx, "DELETE FROM ride_outbox WHERE id=$1 AND lease_id=$2", key, lease); err != nil {
			return
		}
	}
}

package main

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"math"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

func clean(v any) any {
	s := strings.TrimSpace(str(v))
	if s == "" {
		return nil
	}
	return s
}
func briefing(base obj, patch any, departure any) obj {
	if base == nil {
		base = obj{"approval_policy": "OPEN"}
	}
	if patch != nil && object(patch) == nil {
		field("briefing", "Supply a ride briefing object.")
	}
	choices := map[string][]string{
		"experience_level": {"NEW_RIDER_FRIENDLY", "SOME_EXPERIENCE", "EXPERIENCED"},
		"pace_policy":      {"SOCIAL", "STEADY", "REGROUP_AT_STOPS"},
		"terrain":          {"PAVED", "MIXED", "UNPAVED"},
		"pillion_policy":   {"WELCOME", "ASK_FIRST", "SOLO_ONLY"},
		"approval_policy":  {"OPEN", "APPROVAL_REQUIRED"},
	}
	for key, v := range object(patch) {
		name := "briefing." + key
		switch key {
		case "participant_cap":
			if n := number(v); v != nil && (n < 1 || math.Trunc(n) != n || n > math.MaxInt32) {
				field(name, "Enter a positive whole number including the owner.")
			}
		case "required_gear":
			if v != nil && (v != str(v) || utf8.RuneCountInString(strings.TrimSpace(str(v))) > 300) {
				field(name, "Enter at most 300 characters of required gear.")
			}
			v = clean(v)
		case "estimated_return_at":
			if v != nil {
				t := when(v)
				if t.IsZero() {
					field(name, "Include a date, time and UTC offset.")
				}
				if !t.After(time.Now()) {
					field(name, "Choose a future return time.")
				}
			}
		default:
			if choices[key] == nil {
				field(name, "Unknown briefing field.")
			}
			if key == "approval_policy" && v == nil {
				v = "OPEN"
			}
			if v != nil && !oneOf(v, choices[key]...) {
				field(name, "Select one of the available options.")
			}
		}
		base[key] = v
	}
	if base["estimated_return_at"] != nil && departure != nil && !when(base["estimated_return_at"]).After(when(departure)) {
		field("briefing.estimated_return_at", "Choose a return after the planned departure.")
	}
	return base
}
func dateArg(v any) any {
	if v == nil {
		return nil
	}
	return when(v)
}
func (c *call) saveBriefing(b obj) {
	c.exec(`UPDATE rides SET experience_level=$2,pace_policy=$3,terrain=$4,pillion_policy=$5,approval_policy=$6,
 participant_cap=$7,required_gear=$8,estimated_return_at=$9,updated_at=clock_timestamp() WHERE id=$1`,
		c.id, b["experience_level"], b["pace_policy"], b["terrain"], b["pillion_policy"], b["approval_policy"], b["participant_cap"], b["required_gear"], dateArg(b["estimated_return_at"]))
}
func (c *call) updateBriefing() obj {
	b := c.requestBody()
	expected := when(b["expected_updated_at"])
	if expected.IsZero() {
		fail(400, "Expected update time required")
	}
	r := c.ride(true)
	c.owner(r)
	if !planned(r) {
		fail(409, "The ride has already started or ended.")
	}
	if !expected.Equal(when(r["updated_at"])) {
		fail(409, "The ride changed. Refresh the briefing before saving.")
	}
	if len(object(b["briefing"])) == 0 {
		field("briefing", "Supply at least one briefing field.")
	}
	br := briefing(object(r["briefing"]), b["briefing"], r["scheduled_at"])
	if cap := br["participant_cap"]; cap != nil && number(cap) < number(r["participant_count"]) {
		field("briefing.participant_cap", "The cap must include all currently accepted riders and the owner.")
	}
	c.saveBriefing(br)
	return c.ride(false)
}

func stopPlan(v any) any {
	if v == nil {
		return nil
	}
	p := object(v)
	if p == nil {
		field("waypoints.stop_plan", "Provide a stop plan as an object.")
	}
	for name, x := range p {
		switch name {
		case "kind":
			if x != nil && !oneOf(x, "FUEL", "MEAL", "REST") {
				field("waypoints.stop_plan.kind", "Choose a fuel, meal or rest stop.")
			}
		case "dwell_minutes":
			if n, ok := x.(float64); x != nil && (!ok || math.Trunc(n) != n || n < 0 || n > 1440) {
				field("waypoints.stop_plan.dwell_minutes", "Use a whole number of minutes from 0 to 1440.")
			}
		case "facilities":
			if x != nil && (x != str(x) || utf8.RuneCountInString(strings.TrimSpace(str(x))) > 200) {
				field("waypoints.stop_plan.facilities", "Describe the facilities in at most 200 characters.")
			}
			p[name] = clean(x)
		default:
			field("waypoints.stop_plan", "Use kind, dwell_minutes or facilities for a stop plan.")
		}
	}
	if p["kind"] == nil && p["dwell_minutes"] == nil && p["facilities"] == nil {
		return nil
	}
	return p
}
func validateRequest(b obj) {
	if x, ok := b["privacy"]; ok {
		p := strings.ToUpper(str(x))
		if !oneOf(p, "PRIVATE", "PUBLIC") {
			field("privacy", "Choose PUBLIC or PRIVATE for ride privacy.")
		}
		b["privacy"] = p
	}
	for _, key := range []string{"scheduled_at", "expected_updated_at"} {
		if b[key] != nil && when(b[key]).IsZero() {
			field(key, "Use a departure date and time with a UTC offset.")
		}
	}
	points := array(b["waypoints"])
	if len(points) < 2 || len(points) > 25 {
		field("waypoints", "Choose between 2 and 25 stops.")
	}
	for _, raw := range points {
		p := object(raw)
		if !coordinates(p) {
			field("waypoints", "Invalid coordinates.")
		}
		if p["id"] != nil {
			p["id"] = id(p["id"])
		}
		if _, ok := p["is_stopover"]; !ok {
			p["is_stopover"] = false
		}
		if v, ok := p["stop_plan"]; ok {
			p["stop_plan"] = stopPlan(v)
		}
	}
}
func ordered(submitted, previous []any) []obj {
	points := make([]obj, len(submitted))
	seen := map[int]bool{}
	for i, x := range submitted {
		p := object(x)
		order, ok := p["sequence_order"].(float64)
		if !ok || order < 0 || math.Trunc(order) != order || order > math.MaxInt32 {
			field("waypoints", "Give every stop a unique, nonnegative integer sequence_order.")
		}
		if seen[int(order)] {
			field("waypoints", fmt.Sprintf("Multiple stops have sequence_order %d. Give each visit its own position.", int(order)))
		}
		seen[int(order)] = true
		points[i] = p
	}
	sort.Slice(points, func(i, j int) bool { return number(points[i]["sequence_order"]) < number(points[j]["sequence_order"]) })
	used := map[string]bool{}
	for _, p := range points {
		if previous != nil && p["id"] != nil {
			key := str(p["id"])
			if used[key] {
				field("waypoints.id", "A stop is repeated or no longer belongs to this route. Reload the ride.")
			}
			for _, raw := range previous {
				if object(raw)["id"] == key {
					used[key] = true
					break
				}
			}
			if !used[key] {
				field("waypoints.id", "A stop is repeated or no longer belongs to this route. Reload the ride.")
			}
		}
	}
	for i, p := range points {
		_, supplied := p["stop_plan"]
		if i == 0 || i == len(points)-1 {
			if p["stop_plan"] != nil {
				field("waypoints.stop_plan", "Add a stop plan to an intermediate stop.")
			}
		}
		for _, raw := range previous {
			old := object(raw)
			key := str(old["id"])
			if p["id"] == key || p["id"] == nil && !used[key] && p["latitude"] == old["latitude"] && p["longitude"] == old["longitude"] && p["location_name"] == old["location_name"] {
				used[key] = true
				if !supplied && i != 0 && i != len(points)-1 {
					p["stop_plan"] = old["stop_plan"]
				}
				break
			}
		}
	}
	return points
}
func validateDeparture(b, r obj) {
	d := b["scheduled_at"]
	switch b["departure_mode"] {
	case nil:
	case "IMMEDIATE":
		if d != nil {
			field("scheduled_at", "Remove the scheduled departure or choose a scheduled ride.")
		}
	case "SCHEDULED":
		if d == nil {
			field("scheduled_at", "Choose a departure date and time for the scheduled ride.")
		}
	default:
		field("departure_mode", "Choose IMMEDIATE or SCHEDULED for the departure mode.")
	}
	if d != nil && (r == nil || planned(r)) && !when(d).Equal(when(r["scheduled_at"])) && !when(d).Truncate(time.Microsecond).After(time.Now()) {
		field("scheduled_at", "Choose a future departure date and time, or choose an immediate ride.")
	}
}
func (c *call) replaceStops(points []obj) {
	c.exec("DELETE FROM waypoints WHERE ride_id=$1", c.id)
	for i, p := range points {
		plan := object(p["stop_plan"])
		c.exec(`INSERT INTO waypoints(ride_id,sequence_order,location_name,latitude,longitude,is_stopover,stop_kind,dwell_minutes,stop_facilities)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, c.id, i, p["location_name"], p["latitude"], p["longitude"], p["is_stopover"] == true, plan["kind"], plan["dwell_minutes"], plan["facilities"])
	}
}
func (c *call) joinCode(privacy any) any {
	if privacy != "PRIVATE" {
		return nil
	}
	const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
	for {
		var code [8]byte
		for i := range code {
			n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
			check(err)
			code[i] = alphabet[n.Int64()]
		}
		if c.row("SELECT 1 FROM rides WHERE join_code=$1", string(code[:])) == nil {
			return string(code[:])
		}
	}
}

// The previous writer fingerprints a camelCase Jackson DTO with non-null fields.
// Preserve its decimal scale because PostgreSQL hashes the JSONB text form.
func dto(src obj, keys string) obj {
	out := obj{}
	for _, k := range strings.Fields(keys) {
		v := src[k]
		if v == nil {
			continue
		}
		parts := strings.Split(k, "_")
		name := parts[0]
		for _, part := range parts[1:] {
			name += strings.ToUpper(part[:1]) + part[1:]
		}
		switch k {
		case "scheduled_at", "expected_updated_at":
			t := when(v)
			v = json.Number(fmt.Sprintf("%d.%09d", t.Unix(), t.Nanosecond()))
		case "latitude", "longitude":
			raw := strconv.FormatFloat(number(v), 'f', -1, 64)
			if !strings.Contains(raw, ".") {
				raw += ".0"
			}
			v = json.Number(raw)
		case "stop_plan":
			v = dto(object(v), "kind dwell_minutes facilities")
		}
		out[name] = v
	}
	return out
}
func intent(b obj) string {
	data := dto(b, "briefing expected_updated_at title description privacy start_location_name end_location_name vehicle_profile image_url scheduled_at departure_mode")
	points := []obj{}
	for _, v := range array(b["waypoints"]) {
		points = append(points, dto(object(v), "sequence_order location_name latitude longitude is_stopover id stop_plan"))
	}
	data["waypoints"] = points
	return string(jsonBytes([]any{nil, data}))
}
func (c *call) replay(scope, payload string, lock bool) obj {
	if lock {
		c.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", scope)
	}
	row := c.row(`SELECT ride_id,payload_hash=sha256(convert_to($2::jsonb::text,'UTF8')) same_payload FROM ride_publication_receipts
 WHERE intent_hash=sha256(convert_to($1,'UTF8'))`, scope, payload)
	if row == nil {
		return nil
	}
	if row["same_payload"] != true {
		fail(409, "This publication key was used for a different request.")
	}
	if row["ride_id"] == nil {
		fail(410, "This published ride was deleted.")
	}
	c.id = str(row["ride_id"])
	r := c.ride(false)
	c.owner(r)
	return r
}
func (c *call) publish() (result obj) {
	b := c.requestBody()
	validateRequest(b)
	if clean(b["title"]) == nil {
		field("title", "Give the ride a title.")
	}
	var scope, payload string
	if c.r.Header.Values("Idempotency-Key") != nil {
		scope, payload = c.user+"/"+id(c.r.Header.Get("Idempotency-Key")), intent(b)
		if prev := c.replay(scope, payload, false); prev != nil {
			return prev
		}
		c.commit()
		// A parallel attempt may have committed during routing or departure validation.
		defer func() {
			if err := recover(); err != nil {
				if _, ok := err.(failure); ok && c.tx == nil {
					if prev := c.replay(scope, payload, true); prev != nil {
						result = prev
						return
					}
				}
				panic(err)
			}
		}()
	}
	validateDeparture(b, nil)
	br := briefing(nil, b["briefing"], b["scheduled_at"])
	points := ordered(array(b["waypoints"]), nil)
	km, minutes := c.calculate(points)
	if scope != "" {
		if prev := c.replay(scope, payload, true); prev != nil {
			return prev
		}
	}
	c.id = uuid.NewString()
	if b["privacy"] == nil {
		b["privacy"] = "PUBLIC"
	}
	// Apply entity defaults only after fingerprinting the original DTO.
	if b["vehicle_profile"] == nil {
		b["vehicle_profile"] = "motorcycle"
	}
	c.exec(`INSERT INTO rides(id,creator_id,title,description,privacy,join_code,status,start_location_name,end_location_name,vehicle_profile,
 image_url,scheduled_at,immediate_departure,total_distance_km,estimated_duration_min)
 VALUES($1,$2,$3,$4,$5,$6,'PLANNED',$7,$8,$9,$10,$11,$12,$13,$14)`, c.id, c.user, b["title"], b["description"], b["privacy"], c.joinCode(b["privacy"]),
		b["start_location_name"], b["end_location_name"], b["vehicle_profile"], b["image_url"], dateArg(b["scheduled_at"]), b["departure_mode"] == "IMMEDIATE", km, minutes)
	if b["briefing"] != nil {
		c.saveBriefing(br)
	}
	c.replaceStops(points)
	c.exec("INSERT INTO ride_participants(ride_id,user_id,role,status) VALUES($1,$2,'LEADER','ACCEPTED')", c.id, c.user)
	validateDeparture(b, nil)
	c.event(obj{"eventType": "RIDE_CREATED", "creatorId": c.user, "title": b["title"]})
	if scope != "" {
		c.exec(`INSERT INTO ride_publication_receipts(intent_hash,payload_hash,ride_id)
 VALUES(sha256(convert_to($1,'UTF8')),sha256(convert_to($2::jsonb::text,'UTF8')),$3)`, scope, payload, c.id)
	}
	return c.ride(false)
}
func (c *call) edit(optimize bool) obj {
	var b obj
	if !optimize {
		b = c.requestBody()
		validateRequest(b)
		if b["briefing"] != nil {
			field("briefing", "Use the briefing editor to update these fields.")
		}
	}
	before := c.ride(false)
	c.leader(before)
	_, scheduled := b["scheduled_at"]
	departure := scheduled || b["departure_mode"] != nil
	if before["creator_id"] != c.user && (departure || b["title"] != nil || b["description"] != nil || b["privacy"] != nil || b["image_url"] != nil || b["vehicle_profile"] != nil) {
		fail(403, "Only the owner can edit ride settings. Submit route fields only.")
	}
	if b["expected_updated_at"] != nil && !when(b["expected_updated_at"]).Equal(when(before["updated_at"])) {
		fail(409, "The ride changed on another device. Reload the latest route before saving.")
	}
	c.commit()
	previous := array(before["waypoints"])
	var points []obj
	if optimize {
		for _, p := range previous {
			points = append(points, object(p))
		}
		points = c.optimize(points)
	} else {
		points = ordered(array(b["waypoints"]), previous)
	}
	km, min := c.calculate(points)
	r := c.ride(true)
	c.leader(r)
	if before["updated_at"] != r["updated_at"] || before["creator_id"] != r["creator_id"] {
		fail(409, "Ride changed during route calculation. Reload and retry.")
	}
	start, end := b["start_location_name"], b["end_location_name"]
	if optimize {
		start, end = r["start_location_name"], r["end_location_name"]
		if len(points) != len(array(r["waypoints"])) {
			fail(409, "Ride stops changed during optimization. Reload and retry.")
		}
		for i, p := range points {
			if c.exec("UPDATE waypoints SET sequence_order=$3 WHERE ride_id=$1 AND id=$2", c.id, p["id"], i) != 1 {
				fail(409, "Ride stops changed during optimization. Reload and retry.")
			}
			if i == len(points)-1 && p["id"] != object(previous[i])["id"] {
				end = p["location_name"]
			}
		}
	} else {
		if r["creator_id"] == c.user {
			if clean(b["title"]) == nil {
				field("title", "Give the ride a title.")
			}
			validateDeparture(b, r)
			privacy, code := r["privacy"], r["join_code"]
			if b["privacy"] != nil && b["privacy"] != privacy {
				privacy = b["privacy"]
				code = c.joinCode(privacy)
			}
			date, immediate := r["scheduled_at"], r["departure_mode"] == "IMMEDIATE"
			if departure {
				date = b["scheduled_at"]
				if date != nil || b["departure_mode"] != nil {
					immediate = b["departure_mode"] == "IMMEDIATE"
				}
			}
			briefing(object(r["briefing"]), nil, date)
			c.exec(`UPDATE rides SET title=$2,description=$3,privacy=$4,join_code=$5,vehicle_profile=$6,image_url=$7,scheduled_at=$8,immediate_departure=$9
 WHERE id=$1`, c.id, b["title"], b["description"], privacy, code, b["vehicle_profile"], b["image_url"], dateArg(date), immediate)
		}
		c.replaceStops(points)
	}
	c.exec("UPDATE rides SET start_location_name=$2,end_location_name=$3,total_distance_km=$4,estimated_duration_min=$5,updated_at=clock_timestamp() WHERE id=$1", c.id, start, end, km, min)
	return c.ride(false)
}

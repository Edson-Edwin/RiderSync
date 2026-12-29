package main

import (
	"encoding/json"
	"github.com/google/uuid"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

func (c *call) dispatch() any {
	method, path := c.r.Method, c.r.URL.Path
	if strings.HasPrefix(path, "/api/v1/geocoding/") || path == "/api/v1/routing/calculate-route" {
		return c.routing()
	}
	rest, ok := strings.CutPrefix(path, "/api/v1/rides")
	if !ok || rest != "" && !strings.HasPrefix(rest, "/") {
		fail(404, "Not found")
	}
	parts := strings.Split(strings.TrimPrefix(rest, "/"), "/")
	if method == "GET" {
		if rest == "" {
			return c.list()
		}
		if len(parts) == 2 && parts[0] == "code" {
			r := c.byCode(parts[1], false)
			return pick(r, "id title description start_location_name end_location_name total_distance_km waypoints briefing participant_count")
		}
		if len(parts) == 1 && parts[0] != "graphql" {
			c.id = id(parts[0])
			r := c.ride(false)
			c.visible(r)
			return r
		}
	}
	c.requireUser()
	switch method + " " + rest {
	case "POST ":
		return c.publish()
	case "GET /stats/me":
		return c.row(`SELECT count(*) total,count(*) FILTER(WHERE status='COMPLETED') completed,
 count(*) FILTER(WHERE status<>'COMPLETED') upcoming,coalesce(sum(total_distance_km),0) total_distance_km,
 coalesce(sum(estimated_duration_min),0) total_duration_min FROM rides r
 WHERE creator_id=$1 OR EXISTS(SELECT 1 FROM ride_participants p WHERE p.user_id=$1 AND p.ride_id=r.id AND p.status='ACCEPTED')`, c.user)
	case "GET /invitations/me":
		return c.rows(`SELECT me.id,me.ride_id,r.title ride_title,'Ride Leader' inviter_name,me.status,me.joined_at invited_at,`+queuePosition+`
 FROM ride_participants me JOIN rides r ON r.id=me.ride_id WHERE me.user_id=$1 AND me.status IN ('INVITED','REQUESTED','WAITLISTED')`, c.user)
	case "GET /admin/analytics/growth":
		if c.role != "ROLE_ADMIN" {
			fail(403, "Administrator required")
		}
		return c.rows(`SELECT to_char(created_at,'YYYY-MM-DD') date,count(*) count FROM rides
 WHERE created_at>=now()-make_interval(days=>$1) GROUP BY 1 ORDER BY 1`, integer(c.r.URL.Query().Get("days"), 7, 1, 366))
	case "POST /graphql":
		return c.mapPilot("graphql")
	}
	if len(parts) == 2 && method == "POST" && parts[0] == "join-by-code" {
		return c.join(c.byCode(parts[1], true), true)
	}
	c.id = id(parts[0])
	action := strings.Join(parts[1:], "/")
	switch method + " " + action {
	case "PUT ":
		return c.edit(false)
	case "PATCH briefing":
		return c.updateBriefing()
	case "POST optimize":
		return c.edit(true)
	case "DELETE ":
		r := c.ride(true)
		if r["creator_id"] != c.user && c.role != "ROLE_ADMIN" {
			fail(403, "Only ride creator or admin can delete the ride")
		}
		if c.live {
			c.removeRoom(r)
		}
		c.exec("DELETE FROM rides WHERE id=$1", c.id)
		c.code = 204
		return nil
	case "POST start", "POST end":
		r := c.ride(true)
		c.leader(r)
		target := "ACTIVE"
		if action == "end" {
			target = "COMPLETED"
		}
		if issue := str(c.row("SELECT roll_call_transition_error($1,$2) issue", c.id, target)["issue"]); issue != "" {
			fail(409, issue)
		}
		if action == "start" && !planned(r) {
			fail(409, "Ride cannot be started from its current state")
		}
		if action == "end" && r["status"] != "ACTIVE" {
			fail(409, "Ride is not currently active")
		}
		c.exec("UPDATE rides SET status=$2 WHERE id=$1", c.id, target)
		if c.live && action == "end" {
			c.checkpoint()
		}
		return c.ride(false)
	case "POST join":
		return c.join(c.ride(true), false)
	case "POST leave":
		c.remove(c.user, true)
		return obj{"message": "Successfully left the ride"}
	case "POST invite":
		return c.invite()
	case "GET membership":
		c.awaitMembership()
		return c.membership()
	case "GET participants":
		people := c.roster(c.ride(false))
		c.commit()
		c.enrich(people, true)
		return people
	case "GET tracking-members":
		c.awaitMembership()
		r := c.ride(false)
		c.member(r)
		return c.tracking(r)
	case "GET statuses", "PUT statuses/me":
		return c.statuses()
	case "GET locations", "POST locations":
		return c.locations()
	case "GET map", "GET participant-names":
		return c.mapPilot(action)
	case "GET leadership", "POST leadership/offers", "POST leadership/revoke":
		return c.leadership(parts[2:])
	case "GET member-view":
		return obj{"leadership": c.leadership(nil), "ride": c.ride(false), "membership": c.membership(), "roll_call": c.rollCall(false)}
	case "GET roll-call", "POST roll-call/actions":
		return c.rollCall(method == "POST")
	case "GET rejoin", "POST rejoin/actions":
		return c.rejoin(method == "POST")
	}
	if len(parts) == 5 && parts[1] == "leadership" && parts[2] == "offers" && oneOf(parts[4], "accept", "decline", "cancel") && method == "POST" {
		return c.leadership(parts[2:])
	}
	if len(parts) >= 3 && parts[1] == "participants" {
		target := id(parts[2])
		if len(parts) == 3 && method == "DELETE" {
			c.remove(target, false)
			c.code = 204
			return nil
		}
		if len(parts) == 4 && method == "POST" && oneOf(parts[3], "accept", "reject") {
			return c.respond(target, parts[3] == "accept")
		}
	}
	fail(404, "Not found")
	return nil
}

// Build only the client projection. In particular the join code is owner-only.
const projection = `r.id,r.creator_id,r.title,r.description,r.status,r.privacy,
 CASE WHEN r.creator_id=$1 THEN r.join_code END join_code,r.total_distance_km,r.estimated_duration_min,
 r.start_location_name,r.end_location_name,r.vehicle_profile,r.image_url,r.scheduled_at,
 CASE WHEN r.scheduled_at IS NOT NULL THEN 'SCHEDULED' WHEN r.immediate_departure THEN 'IMMEDIATE' END departure_mode,
 r.created_at,r.updated_at,occupied_seats(r.id) participant_count,
 json_build_object('experience_level',r.experience_level,'pace_policy',r.pace_policy,'terrain',r.terrain,
 'estimated_return_at',r.estimated_return_at,'participant_cap',r.participant_cap,'approval_policy',r.approval_policy,
 'pillion_policy',r.pillion_policy,'required_gear',r.required_gear) briefing,
 coalesce((SELECT json_agg(w ORDER BY sequence_order) FROM (
 SELECT id,sequence_order,location_name,latitude,longitude,is_stopover,
 CASE WHEN stop_kind IS NOT NULL OR dwell_minutes IS NOT NULL OR stop_facilities IS NOT NULL
 THEN json_build_object('kind',stop_kind,'dwell_minutes',dwell_minutes,'facilities',stop_facilities) END stop_plan
 FROM waypoints WHERE ride_id=r.id) w),'[]') waypoints`

func (c *call) viewer() any {
	if c.user == "" {
		return nil
	}
	return c.user
}
func (c *call) ride(lock bool) obj {
	if lock {
		// Acquire the ride lock before consulting participant state. Under READ COMMITTED
		// the next statement sees any handover or admission that we waited for.
		c.exec("SELECT set_config('rides.actor',$2,true) FROM rides WHERE id=$1 FOR UPDATE", c.id, c.user)
	}
	r := c.row("SELECT "+projection+" FROM rides r WHERE r.id=$2", c.viewer(), c.id)
	if r == nil {
		fail(404, "Ride not found")
	}
	return r
}
func (c *call) byCode(code string, lock bool) obj {
	sql := "SELECT id FROM rides WHERE join_code=$1 AND privacy='PRIVATE'"
	if lock {
		sql += " FOR UPDATE"
	}
	c.id = str(c.row(sql, code)["id"])
	if c.id == "" {
		fail(404, "Invalid join code")
	}
	return c.ride(false)
}
func planned(r obj) bool { return oneOf(r["status"], "PLANNED", "PUBLISHED") }
func flag(raw string) bool {
	if raw == "" {
		return false
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		fail(400, "Invalid filter")
	}
	return v
}
func (c *call) list() any {
	q := c.r.URL.Query()
	mine, paginate := flag(q.Get("mineOnly")), flag(q.Get("paginate"))
	if mine {
		c.requireUser()
	}
	page, limit := integer(q.Get("page"), 0, 0, 100000), integer(q.Get("limit"), 50, 1, 100)
	view, search, status := q.Get("view"), q.Get("search"), q.Get("status")
	if strings.TrimSpace(status) == "" {
		status = ""
	}
	if !oneOf(view, "", "all", "upcoming", "history") || utf8.RuneCountInString(search) > 200 {
		fail(400, "Invalid pagination or filters")
	}
	const filter = ` FROM rides r WHERE ($2::text='' OR r.status=$2)
 AND CASE WHEN $3::boolean THEN r.creator_id=$1 OR EXISTS(SELECT 1 FROM ride_participants p WHERE p.user_id=$1 AND p.ride_id=r.id AND p.status='ACCEPTED') ELSE r.privacy='PUBLIC' END
 AND ($4::text IN ('','all') OR ($4='history')=(r.status='COMPLETED'))
 AND ($5::text='' OR r.title ILIKE '%'||$5||'%' OR r.description ILIKE '%'||$5||'%' OR r.start_location_name ILIKE '%'||$5||'%' OR r.end_location_name ILIKE '%'||$5||'%')`
	args := []any{c.viewer(), status, mine, view, search}
	// PostgreSQL already produced the exact public DTO. Keep it encoded, so
	// a page of 100 rides never creates a map per waypoint in the Go heap.
	c.begin()
	cursor, err := c.tx.Query(c.ctx, `SELECT row_to_json(page),page.id::text,
 exists(SELECT 1 FROM ride_participants p WHERE p.user_id=$1 AND p.ride_id=page.id AND p.status='ACCEPTED')
 FROM (SELECT `+projection+` FROM (SELECT r.*`+filter+` ORDER BY r.created_at DESC,r.id DESC LIMIT $6 OFFSET $7) r) page
 ORDER BY page.created_at DESC,page.id DESC`, append(args, limit, page*limit)...)
	check(err)
	defer cursor.Close()
	rows := make([]json.RawMessage, 0, limit)
	joined := []string{}
	for cursor.Next() {
		var payload []byte
		var rideID string
		var member bool
		check(cursor.Scan(&payload, &rideID, &member))
		rows = append(rows, payload)
		if member {
			joined = append(joined, rideID)
		}
	}
	check(cursor.Err())
	if !paginate {
		return rows
	}
	total := int(number(c.row("SELECT count(*) total"+filter, args...)["total"]))
	return obj{"data": rows, "joined_ids": joined, "total": total, "total_pages": (total + limit - 1) / limit}
}

const queuePosition = `CASE WHEN me.status='WAITLISTED' THEN (SELECT count(*) FROM ride_participants p WHERE p.ride_id=me.ride_id AND p.status='WAITLISTED' AND p.queue_order<=me.queue_order) END queue_position`

func (c *call) membership() obj {
	r := c.row(`SELECT r.id ride_id,$2::uuid user_id,coalesce(me.role,CASE WHEN r.creator_id=$2 THEN 'CREATOR' ELSE 'GUEST' END) role,
 coalesce(me.status,CASE WHEN r.creator_id=$2 THEN 'ACCEPTED' ELSE 'NOT_MEMBER' END) status,`+queuePosition+`
 FROM rides r LEFT JOIN ride_participants me ON me.ride_id=r.id AND me.user_id=$2 WHERE r.id=$1`, c.id, c.user)
	if r == nil {
		fail(404, "Ride not found")
	}
	r["member"] = r["status"] == "ACCEPTED"
	return r
}
func (c *call) owner(r obj) {
	if c.user == "" || r["creator_id"] != c.user {
		fail(403, "Only the ride owner can do this.")
	}
}
func (c *call) canLead(r obj) bool {
	if c.user == "" || r["creator_id"] == nil {
		return false
	}
	if r["creator_id"] == c.user {
		return true
	}
	m := c.membership()
	return m["member"] == true && m["role"] == "CO_LEADER"
}
func (c *call) leader(r obj) {
	if !c.canLead(r) {
		fail(403, "Only the ride leader can manage this ride")
	}
}
func (c *call) member(r obj) {
	c.requireUser()
	if c.user != r["creator_id"] && c.membership()["member"] != true {
		fail(403, "Accepted ride membership required")
	}
}
func (c *call) visible(r obj) {
	if r["privacy"] != "PUBLIC" {
		c.member(r)
	}
}

const participantFields = "id,ride_id,user_id,role,status,joined_at,NULL AS last_seen_at,NULL AS full_name,NULL AS avatar_url"

func (c *call) person(user string) obj {
	return c.row("SELECT "+participantFields+" FROM ride_participants WHERE ride_id=$1 AND user_id=$2", c.id, user)
}
func (c *call) roster(r obj) []obj {
	c.visible(r)
	people := c.rows("SELECT "+participantFields+" FROM ride_participants WHERE ride_id=$1 AND ($2 OR status='ACCEPTED') ORDER BY joined_at,id", c.id, c.canLead(r))
	for _, person := range people {
		if person["user_id"] == r["creator_id"] {
			return people
		}
	}
	if r["creator_id"] != nil {
		people = append(people, obj{"id": uuid.NewString(), "ride_id": c.id, "user_id": r["creator_id"], "role": "LEADER", "status": "ACCEPTED", "joined_at": r["created_at"], "last_seen_at": nil, "avatar_url": nil})
	}
	return people
}
func (c *call) enrich(people []obj, avatars bool) bool {
	ids := make([]string, len(people))
	for i, p := range people {
		ids[i] = str(p["user_id"])
	}
	profiles, ok := c.profiles(ids)
	for i, p := range people {
		profile := profiles[ids[i]]
		p["full_name"] = profile["fullName"]
		if p["full_name"] == nil {
			p["full_name"] = profile["full_name"]
		}
		if p["full_name"] == nil {
			p["full_name"] = "Unknown"
		}
		if avatars {
			p["avatar_url"] = profile["avatar_url"]
			if p["avatar_url"] == nil {
				p["avatar_url"] = profile["avatarUrl"]
			}
		}
	}
	return ok
}
func (c *call) tracking(r obj) []string {
	rows := c.rows("SELECT user_id FROM ride_participants WHERE ride_id=$1 AND status='ACCEPTED' UNION SELECT $2::uuid WHERE $2 IS NOT NULL ORDER BY 1", c.id, r["creator_id"])
	ids := make([]string, len(rows))
	for i, p := range rows {
		ids[i] = str(p["user_id"])
	}
	return ids
}
func (c *call) seat(r obj) string {
	cap := object(r["briefing"])["participant_cap"]
	if cap != nil && number(r["participant_count"]) >= number(cap) {
		return "WAITLISTED"
	}
	return "ACCEPTED"
}
func (c *call) join(r obj, byCode bool) obj {
	if !planned(r) {
		fail(409, "Ride is no longer accepting new members")
	}
	existing := c.person(c.user)
	if existing["status"] == "ACCEPTED" {
		return existing
	}
	if !byCode && r["privacy"] != "PUBLIC" {
		fail(403, "Use the private ride code or accept your invitation to join")
	}
	if existing != nil {
		if oneOf(existing["status"], "REQUESTED", "WAITLISTED") {
			return existing
		}
		fail(409, "Respond to the invitation or ask the organizer to review your membership.")
	}
	status, role := c.seat(r), "RIDER"
	if c.user == r["creator_id"] {
		role, status = "LEADER", "ACCEPTED"
	} else if object(r["briefing"])["approval_policy"] == "APPROVAL_REQUIRED" {
		status = "REQUESTED"
	}
	c.exec("INSERT INTO ride_participants (ride_id,user_id,role,status) VALUES ($1,$2,$3,$4)", c.id, c.user, role, status)
	return c.admission(c.user, status)
}
func (c *call) admission(user, status string) obj {
	if status == "ACCEPTED" {
		c.event(obj{"eventType": "PARTICIPANT_JOINED", "userId": user})
	}
	return c.person(user)
}
func (c *call) invite() obj {
	b := c.requestBody()
	c.leader(c.ride(false))
	c.commit()
	email := str(b["email"])
	if email == "" {
		email = str(b["invitee_email"])
	}
	var profile obj
	if email == "" || c.authGet("internal/users/by-email?email="+url.QueryEscape(email), "", &profile) != 200 || profile["id"] == nil {
		fail(404, "User not found")
	}
	target := id(profile["id"])
	c.leader(c.ride(true))
	if c.person(target) != nil {
		fail(409, "User is already invited or a member")
	}
	c.exec("INSERT INTO ride_participants(ride_id,user_id,role,status) VALUES($1,$2,'RIDER','INVITED')", c.id, target)
	return c.person(target)
}
func (c *call) respond(target string, accept bool) obj {
	r := c.ride(true)
	if target != c.user {
		c.leader(r)
	}
	p := c.person(target)
	if p == nil {
		fail(404, "Participant not found in this ride")
	}
	if accept && !planned(r) {
		fail(409, "Ride is no longer accepting members")
	}
	if p["status"] == "REQUESTED" || !accept && p["status"] == "WAITLISTED" {
		c.leader(r)
	} else if p["status"] != "INVITED" {
		fail(409, "An outstanding invitation or request is required")
	}
	status := "REJECTED"
	if accept {
		status = c.seat(r)
	}
	c.exec("UPDATE ride_participants SET status=$3,role='RIDER' WHERE ride_id=$1 AND user_id=$2", c.id, target, status)
	return c.admission(target, status)
}
func (c *call) remove(target string, leave bool) {
	r := c.ride(true)
	if !leave {
		c.owner(r)
	}
	if target == r["creator_id"] {
		fail(400, "Transfer ownership before leaving this ride.")
	}
	if c.live && c.person(target)["status"] == "ACCEPTED" {
		c.revoke(target)
	}
	c.exec("DELETE FROM ride_participants WHERE ride_id=$1 AND user_id=$2", c.id, target)
	c.exec("DELETE FROM ride_location_snapshots WHERE ride_id=$1 AND user_id=$2", c.id, target)
}
func (c *call) statuses() any {
	c.member(c.ride(false))
	if c.r.Method == "GET" {
		return c.rows("SELECT user_id,status,updated_at FROM rider_statuses WHERE ride_id=$1 AND updated_at>now()-interval '30 minutes' ORDER BY updated_at DESC LIMIT 500", c.id)
	}
	status := c.requestBody()["status"]
	if !oneOf(status, "READY", "STOPPING", "NEED_FUEL", "NEED_HELP", "RIDING") {
		fail(400, "Choose a valid rider status")
	}
	c.exec("INSERT INTO rider_statuses(ride_id,user_id,status) VALUES($1,$2,$3) ON CONFLICT(ride_id,user_id) DO UPDATE SET status=excluded.status,updated_at=now()", c.id, c.user, status)
	return obj{"status": status}
}

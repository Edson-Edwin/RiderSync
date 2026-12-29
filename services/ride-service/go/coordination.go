package main

import (
	"fmt"
	"github.com/google/uuid"
	"strings"
	"unicode/utf8"
)

func conflict(msg string) { fail(409, msg) }
func (c *call) roleLog(target string, role any, action string) {
	c.exec("INSERT INTO ride_role_history(ride_id,user_id,actor_id,role,action) VALUES($1,$2,$3,$4,$5)", c.id, target, c.user, role, action)
}
func (c *call) acceptedRole(user string) string {
	role := str(c.row("SELECT role FROM ride_participants WHERE ride_id=$1 AND user_id=$2 AND status='ACCEPTED' FOR UPDATE", c.id, user)["role"])
	if role == "" {
		conflict("Choose an accepted ride member.")
	}
	return role
}
func (c *call) action() (obj, int) {
	b := c.requestBody()
	if utf8.RuneCountInString(str(b["note"])) > 400 || utf8.RuneCountInString(str(b["checkpoint_name"])) > 80 {
		fail(400, "Note or checkpoint too long")
	}
	return b, requiredInt(b["revision"], 0, 1<<53-1)
}
func (c *call) leadership(path []string) obj {
	r := c.ride(len(path) > 0)
	c.member(r)
	if len(path) > 0 {
		b, revision := c.action()
		if len(path) == 1 {
			c.owner(r)
		}
		if oneOf(r["status"], "COMPLETED", "CANCELLED") {
			conflict("This ride has ended.")
		}
		if int(number(c.row("SELECT coalesce(max(id),0) rev FROM ride_role_history WHERE ride_id=$1", c.id)["rev"])) != revision {
			conflict("Ride leadership changed. Refresh and review the latest roles.")
		}
		if len(path) == 1 {
			target := id(b["user_id"])
			if target == r["creator_id"] {
				conflict("The owner already leads this ride.")
			}
			current := c.acceptedRole(target)
			if path[0] == "revoke" {
				if !oneOf(current, "CO_LEADER", "SWEEP") {
					conflict("Only an active co-leader or sweep can be revoked.")
				}
				c.cancelOffers(target)
				c.exec("UPDATE ride_participants SET role='RIDER' WHERE ride_id=$1 AND user_id=$2", c.id, target)
				c.roleLog(target, current, "REVOKED")
			} else {
				role := str(b["role"])
				if !oneOf(role, "CO_LEADER", "SWEEP", "OWNER") {
					fail(400, "Invalid role")
				}
				if current == role {
					conflict("The rider already holds this role.")
				}
				if c.row("SELECT 1 FROM ride_role_offers WHERE ride_id=$1 AND (user_id=$2 OR (role=$3 AND role IN ('SWEEP','OWNER')))", c.id, target, role) != nil {
					conflict("Resolve the outstanding offer first.")
				}
				if role == "SWEEP" && c.row("SELECT 1 FROM ride_participants WHERE ride_id=$1 AND role='SWEEP' AND status='ACCEPTED'", c.id) != nil {
					conflict("Revoke the current sweep before offering the role.")
				}
				c.exec("INSERT INTO ride_role_offers(ride_id,user_id,role) VALUES($1,$2,$3)", c.id, target, role)
				c.roleLog(target, role, "OFFERED")
			}
		} else {
			offer := c.row("SELECT user_id,role FROM ride_role_offers WHERE ride_id=$1 AND id=$2", c.id, id(path[1]))
			if offer == nil {
				conflict("This offer is no longer pending.")
			}
			target, role := str(offer["user_id"]), str(offer["role"])
			if path[2] == "cancel" {
				c.owner(r)
			} else if target != c.user {
				fail(403, "Only the invited rider can respond.")
			}
			c.exec("DELETE FROM ride_role_offers WHERE id=$1", path[1])
			switch path[2] {
			case "cancel":
				c.roleLog(target, role, "CANCELLED")
			case "decline":
				c.roleLog(target, role, "DECLINED")
			case "accept":
				old := c.acceptedRole(target)
				if oneOf(old, "CO_LEADER", "SWEEP") {
					c.roleLog(target, old, "REVOKED")
				}
				assigned := role
				if role == "OWNER" {
					owner := str(r["creator_id"])
					c.cancelOffers(nil)
					c.exec(`INSERT INTO ride_participants(ride_id,user_id,role,status) VALUES($1,$2,'RIDER','ACCEPTED')
 ON CONFLICT(ride_id,user_id) DO UPDATE SET role='RIDER',status='ACCEPTED'`, c.id, owner)
					c.roleLog(owner, "OWNER", "REVOKED")
					c.exec("UPDATE rides SET creator_id=$2,updated_at=clock_timestamp() WHERE id=$1", c.id, target)
					r["creator_id"], assigned = target, "LEADER"
				}
				c.exec("UPDATE ride_participants SET role=$3 WHERE ride_id=$1 AND user_id=$2", c.id, target, assigned)
				c.roleLog(target, role, "ACCEPTED")
			}
		}
	}
	roles := obj{}
	for _, p := range c.rows("SELECT user_id,role FROM ride_participants WHERE ride_id=$1 AND status='ACCEPTED'", c.id) {
		role := p["role"]
		if !oneOf(role, "CO_LEADER", "SWEEP") {
			role = "RIDER"
		}
		roles[str(p["user_id"])] = role
	}
	if r["creator_id"] != nil {
		roles[str(r["creator_id"])] = "OWNER"
	}
	offers := c.rows("SELECT id,user_id,role FROM ride_role_offers WHERE ride_id=$1 ORDER BY id", c.id)
	history := c.rows("SELECT id,user_id,actor_id,role,action,created_at FROM ride_role_history WHERE ride_id=$1 ORDER BY id DESC", c.id)
	var revision any = 0
	if len(history) > 0 {
		revision = history[0]["id"]
	}
	return obj{"owner_id": r["creator_id"], "roles": roles, "revision": revision, "offers": offers, "history": history}
}
func (c *call) cancelOffers(target any) {
	c.exec(`WITH expired AS (DELETE FROM ride_role_offers WHERE ride_id=$1 AND ($3::uuid IS NULL OR user_id=$3) RETURNING user_id,role)
 INSERT INTO ride_role_history(ride_id,user_id,actor_id,role,action) SELECT $1,user_id,$2,role,'CANCELLED' FROM expired`, c.id, c.user, target)
}

func (c *call) rollCall(write bool) obj {
	r := c.ride(write)
	c.member(r)
	manager := c.user == r["creator_id"] || oneOf(c.membership()["role"], "CO_LEADER", "SWEEP")
	if write {
		c.attendance(r, manager)
	}
	stage := c.row("SELECT phase,checkpoint_name,checkpoint_number FROM roll_calls WHERE ride_id=$1", c.id)
	out := obj{"enabled": stage != nil, "revision": 0, "ride_status": r["status"], "phase": "DEPARTURE", "checkpoint_name": nil, "can_manage": manager, "members": []obj{}, "history": []obj{}}
	if stage == nil {
		return out
	}
	out["phase"], out["checkpoint_name"] = stage["phase"], stage["checkpoint_name"]
	out["revision"] = c.rollRevision()
	self := ""
	if !manager {
		self = c.user
	}
	times := c.observations(self)
	members := c.rows(`SELECT m.user_id,m.rsvp,m.departure_confirmed,($4::text='CHECKPOINT' AND m.last_checkpoint=$5) checkpoint_confirmed,
 m.finished,m.left_early,m.membership_active,greatest(gps.observed_at,m.last_observed_at) last_seen_at
 FROM roll_call_members m LEFT JOIN ride_location_snapshots gps USING(ride_id,user_id)
 WHERE m.ride_id=$1 AND ($2 OR m.user_id=$3) ORDER BY m.user_id`, c.id, manager, c.user, stage["phase"], stage["checkpoint_number"])
	for _, p := range members {
		if t := times[str(p["user_id"])]; p["membership_active"] == true && t.After(when(p["last_seen_at"])) {
			p["last_seen_at"] = t
		}
	}
	out["members"] = members
	out["history"] = c.rows(`SELECT id,actor_id,user_id,action,note,phase,checkpoint_name,checkpoint_number,created_at FROM roll_call_history
 WHERE ride_id=$1 AND ($2 OR user_id=$3) ORDER BY id DESC`, c.id, manager, c.user)
	return out
}
func (c *call) rollRevision() int {
	return int(number(c.row("SELECT coalesce(max(id),0) rev FROM roll_call_history WHERE ride_id=$1", c.id)["rev"]))
}
func (c *call) attendance(r obj, manager bool) {
	b, rev := c.action()
	action := str(b["action"])
	note, checkpoint := clean(b["note"]), clean(b["checkpoint_name"])
	if !planned(r) && r["status"] != "ACTIVE" {
		conflict("This ride has ended.")
	}
	group := oneOf(action, "ENABLE", "OPEN_CHECKPOINT", "OPEN_FINISH")
	if group && !manager {
		fail(403, "An owner, co-leader or sweep must manage this stop.")
	}
	if group && b["user_id"] != nil {
		fail(400, "This action applies to the whole group.")
	}
	rider := c.user
	if b["user_id"] != nil {
		rider = id(b["user_id"])
	}
	if rider != c.user {
		if !manager || !oneOf(action, "CONFIRM", "LEAVE_EARLY") {
			fail(403, "You can only respond for yourself.")
		}
		if note == nil {
			fail(400, "Add a note describing how you verified the rider in person or by direct contact.")
		}
	}
	if (action == "OPEN_CHECKPOINT") != (checkpoint != nil) {
		fail(400, "Supply a checkpoint name only when opening a checkpoint.")
	}
	if rev != c.rollRevision() && (group || c.row(`SELECT 1 FROM roll_call_history WHERE ride_id=$1 AND id=$2 AND NOT EXISTS
 (SELECT 1 FROM roll_call_history WHERE ride_id=$1 AND id>$2 AND (user_id IS NULL OR user_id=$3))`, c.id, rev, rider) == nil) {
		conflict("Roll call changed. Refresh and review the current stop before responding.")
	}
	stage := c.row("SELECT phase,checkpoint_number FROM roll_calls WHERE ride_id=$1", c.id)
	if action == "ENABLE" {
		if stage != nil {
			conflict("Roll call is already enabled.")
		}
		if r["status"] == "ACTIVE" {
			c.exec("INSERT INTO roll_calls(ride_id,phase,checkpoint_name,checkpoint_number) VALUES($1,'CHECKPOINT','Current regroup',1)", c.id)
		} else {
			c.exec("INSERT INTO roll_calls(ride_id,phase,checkpoint_number) VALUES($1,'DEPARTURE',0)", c.id)
		}
		c.exec(`INSERT INTO roll_call_members(ride_id,user_id) SELECT ride_id,user_id FROM ride_participants WHERE ride_id=$1 AND status='ACCEPTED'
 UNION SELECT id,creator_id FROM rides WHERE id=$1 AND creator_id IS NOT NULL`, c.id)
	} else if stage == nil {
		conflict("Enable roll call before recording a response.")
	} else if group {
		if r["status"] != "ACTIVE" {
			conflict("Start the ride before opening a stop.")
		}
		if stage["phase"] == "FINISH" {
			conflict("The final check-out is already open.")
		}
		if missing := number(c.row("SELECT roll_call_unaccounted($1) n", c.id)["n"]); missing > 0 {
			conflict(fmt.Sprintf("%.0f rider(s) are unaccounted for at this stop. Contact them before advancing.", missing))
		}
		c.exec("UPDATE roll_calls SET phase=$2,checkpoint_name=$3,checkpoint_number=checkpoint_number+1 WHERE ride_id=$1", c.id, strings.TrimPrefix(action, "OPEN_"), checkpoint)
	} else {
		c.riderAction(rider, action, r, stage)
	}
	var user any = rider
	if group {
		user = nil
	}
	c.exec(`INSERT INTO roll_call_history(ride_id,actor_id,user_id,action,note,phase,checkpoint_name,checkpoint_number)
 SELECT ride_id,$2,$3,$4,$5,phase,checkpoint_name,checkpoint_number FROM roll_calls WHERE ride_id=$1`, c.id, c.user, user, action, note)
}
func (c *call) riderAction(user, action string, r, stage obj) {
	p := c.row("SELECT rsvp,departure_confirmed,last_checkpoint,finished,left_early FROM roll_call_members WHERE ride_id=$1 AND user_id=$2", c.id, user)
	if p == nil {
		conflict("That rider is no longer on this roll call.")
	}
	if p["finished"] == true || p["left_early"] == true {
		conflict("The rider already checked out or recorded an early departure.")
	}
	switch action {
	case "RSVP_GOING", "RSVP_LATE", "RSVP_NOT_GOING":
		rsvp := strings.TrimPrefix(action, "RSVP_")
		if rsvp == p["rsvp"] {
			conflict("This RSVP is already recorded.")
		}
		if rsvp != "GOING" && (p["departure_confirmed"] == true || number(p["last_checkpoint"]) >= 0) {
			conflict("The rider already checked in. Record an early departure if they leave.")
		}
		c.exec("UPDATE roll_call_members SET rsvp=$3 WHERE ride_id=$1 AND user_id=$2", c.id, user, rsvp)
	case "LEAVE_EARLY":
		if r["status"] != "ACTIVE" || p["rsvp"] == "NOT_GOING" {
			conflict("An active rider is required.")
		}
		c.exec("UPDATE roll_call_members SET left_early=true WHERE ride_id=$1 AND user_id=$2", c.id, user)
	case "CONFIRM":
		if p["rsvp"] == "NOT_GOING" {
			conflict("Change the RSVP to going before checking in.")
		}
		switch stage["phase"] {
		case "DEPARTURE":
			if p["departure_confirmed"] == true {
				conflict("Departure attendance is already confirmed.")
			}
			c.exec("UPDATE roll_call_members SET departure_confirmed=true WHERE ride_id=$1 AND user_id=$2", c.id, user)
		case "CHECKPOINT":
			if p["last_checkpoint"] == stage["checkpoint_number"] {
				conflict("The rider is already confirmed at this checkpoint.")
			}
			c.exec("UPDATE roll_call_members SET last_checkpoint=$3 WHERE ride_id=$1 AND user_id=$2", c.id, user, stage["checkpoint_number"])
		case "FINISH":
			c.exec("UPDATE roll_call_members SET finished=true WHERE ride_id=$1 AND user_id=$2", c.id, user)
		}
	default:
		fail(400, "Choose a rider action.")
	}
}

const candidates = `SELECT id,coalesce(nullif(btrim(location_name),''),'Stop '||(sequence_order+1)) AS name,latitude,longitude
 FROM waypoints WHERE ride_id=$1 AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180`

func (c *call) rejoin(write bool) obj {
	r := c.ride(write)
	c.member(r)
	manager := c.canLead(r)
	if write {
		b, rev := c.action()
		action := str(b["action"])
		if r["status"] != "ACTIVE" {
			conflict("Rejoin plans can only change during an active ride.")
		}
		if action == "PROPOSE" && !manager {
			fail(403, "Only the owner or an accepted co-leader can select the stop.")
		}
		users := []string{c.user}
		if b["user_ids"] != nil {
			ids := array(b["user_ids"])
			if len(ids) < 1 || len(ids) > 100 || b["user_id"] != nil || !oneOf(action, "PROPOSE", "CANCEL") {
				fail(400, "Invalid group action")
			}
			seen := map[string]bool{}
			users = nil
			for _, v := range ids {
				u := id(v)
				if seen[u] {
					fail(400, "Select each rider once.")
				}
				seen[u] = true
				users = append(users, u)
			}
		} else if b["user_id"] != nil {
			users[0] = id(b["user_id"])
		} else if action == "PROPOSE" {
			fail(400, "Choose the affected rider.")
		}
		if (action == "PROPOSE") != (b["waypoint_id"] != nil) {
			fail(400, "Select one saved route waypoint only when proposing a stop.")
		}
		if rev != 0 && c.row("SELECT 1 FROM rejoin_events WHERE ride_id=$1 AND revision=$2", c.id, rev) == nil {
			conflict("Unknown plan revision. Refresh the rejoin plan.")
		}
		var stop obj
		if action == "PROPOSE" {
			stop = c.row(candidates+" AND id=$2", c.id, id(b["waypoint_id"]))
			if stop == nil {
				conflict("This saved stop changed. Refresh and choose a current waypoint.")
			}
		}
		for _, u := range users {
			if u != c.user && (!manager || !oneOf(action, "PROPOSE", "CANCEL") || u != r["creator_id"] && c.person(u)["status"] != "ACCEPTED") {
				fail(403, "Accepted ride membership is required.")
			}
			c.transitionPlan(u, action, rev, manager, stop, clean(b["note"]))
		}
	}
	return obj{"can_manage": manager, "revision": c.row("SELECT coalesce(max(revision),0) rev FROM rejoin_events WHERE ride_id=$1", c.id)["rev"], "ride_status": r["status"],
		"plans": c.rows(`SELECT plan_id id,user_id,revision,status,waypoint_id,stop_name,latitude,longitude,note,response_note,proposed_at,updated_at
 FROM current_rejoin_plans WHERE ride_id=$1 AND ($2 OR user_id=$3) ORDER BY revision DESC`, c.id, manager, c.user),
		"candidates": c.rows(candidates+" ORDER BY sequence_order,id", c.id)}
}
func (c *call) transitionPlan(user, action string, rev int, manager bool, stop obj, note any) {
	previous := c.row("SELECT * FROM current_rejoin_plans WHERE ride_id=$1 AND user_id=$2", c.id, user)
	if number(previous["revision"]) > float64(rev) {
		conflict("The rejoin plan changed. Refresh and review the latest stop.")
	}
	current := previous["status"]
	ongoing := oneOf(current, "REQUESTED", "PROPOSED", "ACCEPTED")
	status := map[string]string{"REQUEST": "REQUESTED", "PROPOSE": "PROPOSED", "ACCEPT": "ACCEPTED", "DECLINE": "DECLINED", "CANCEL": "CANCELLED", "ARRIVE": "ARRIVED"}[action]
	if status == "" {
		fail(400, "Invalid action")
	}
	if action == "CANCEL" && !manager && current != "REQUESTED" {
		fail(403, "You can withdraw your request or decline a proposed stop.")
	}
	if action == "REQUEST" && ongoing || action == "ACCEPT" && current != "PROPOSED" || action == "DECLINE" && !oneOf(current, "PROPOSED", "ACCEPTED") || action == "CANCEL" && !ongoing || action == "ARRIVE" && current != "ACCEPTED" {
		conflict("The plan does not allow this action.")
	}
	plan := previous["plan_id"]
	if !ongoing {
		plan = uuid.NewString()
	}
	var response, proposed any
	if !oneOf(action, "PROPOSE", "REQUEST") {
		response, note, proposed = note, previous["note"], dateArg(previous["proposed_at"])
		stop = obj{"id": previous["waypoint_id"], "name": previous["stop_name"], "latitude": previous["latitude"], "longitude": previous["longitude"]}
	}
	c.exec(`INSERT INTO rejoin_events(ride_id,user_id,plan_id,actor_id,status,waypoint_id,stop_name,latitude,longitude,note,response_note,proposed_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,CASE WHEN $12 THEN clock_timestamp() ELSE $13::timestamptz END)`,
		c.id, user, plan, c.user, status, stop["id"], stop["name"], stop["latitude"], stop["longitude"], note, response, action == "PROPOSE", proposed)
}

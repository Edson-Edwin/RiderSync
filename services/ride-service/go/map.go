package main

import (
	"crypto/sha256"
	"encoding/base64"
)

func mapError(name string, status int) obj {
	return obj{"message": "Ride data unavailable.", "path": []string{name}, "extensions": obj{"status": status}}
}

// Only the two registered operations from map-pilot/operations.graphql are
// executable. Resolve their immutable selections against one authorized snapshot.
func (c *call) mapPilot(endpoint string) (result any) {
	if !c.pilot {
		fail(404, "Not found")
	}
	graph, names := endpoint == "graphql", endpoint == "participant-names"
	conditional := false
	previous := ""
	if graph {
		b := c.requestBody()
		names = b["operationName"] == "RollCallNames"
		vars, ext := object(b["variables"]), object(b["extensions"])
		if !names && len(ext) == 1 {
			if v, ok := ext["mapRevision"].(string); ok && (len(v) == 0 || len(v) == 43) {
				conditional, previous = true, v
			}
		}
		if !names && b["operationName"] != "RideMap" || len(vars) != 1 || conditional && len(b) != 3 || !conditional && len(b) != 2 {
			fail(400, "Expected a registered operation and rideId.")
		}
		c.id = id(vars["rideId"])
		defer func() {
			if e := recover(); e != nil {
				c.rollback()
				f, ok := e.(failure)
				if !ok {
					panic(e)
				}
				data := obj{"participants": nil}
				errors := []obj{mapError("participants", f.code)}
				if !names {
					data["ride"] = nil
					errors = append(errors, mapError("ride", f.code))
				}
				result = obj{"data": data, "errors": errors}
			}
		}()
	}
	r := c.ride(false)
	people := c.roster(r)
	c.commit()
	available := c.enrich(people, !names)
	fields := "user_id full_name"
	if !names {
		fields += " avatar_url role status"
	}
	for i, p := range people {
		people[i] = pick(p, fields)
	}
	if names && !graph {
		if !available {
			fail(503, "Profile service unavailable")
		}
		return people
	}
	data := obj{"participants": people}
	if !names {
		data["ride"] = pick(r, "id creator_id title privacy status updated_at waypoints")
	}
	response := data
	if graph {
		response = obj{"data": data}
	}
	if !available {
		data["participants"] = nil
		response["errors"] = []obj{mapError("participants", 503)}
	} else if conditional {
		hash := sha256.Sum256(jsonBytes([]any{"RideMap-v1", c.user, data["ride"], people}))
		revision := base64.RawURLEncoding.EncodeToString(hash[:])
		ext := obj{"mapRevision": revision}
		response["extensions"] = ext
		if revision == previous {
			response["data"] = nil
			ext["unchanged"] = true
		}
	}
	return response
}

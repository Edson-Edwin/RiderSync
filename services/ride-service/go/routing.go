package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"golang.org/x/sync/singleflight"
	"io"
	"math"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

func render() bool {
	return slices.Contains(strings.Split(env("SPRING_PROFILES_ACTIVE", ""), ","), "render")
}
func provider() bool {
	return env("ROUTING_PROVIDER", choose(render(), "openrouteservice", "graphhopper")) == "openrouteservice"
}
func choose(flag bool, a, b string) string {
	if flag {
		return a
	}
	return b
}
func hostedURL() string {
	return strings.TrimRight(env("ROUTING_API_URL", "https://api.openrouteservice.org"), "/")
}
func graphURL() string {
	return strings.TrimRight(env("GRAPHHOPPER_URL", "http://localhost:8989"), "/")
}
func pointsXY(p []obj) [][2]float64 {
	coords := make([][2]float64, len(p))
	for i, x := range p {
		coords[i] = [2]float64{number(x["longitude"]), number(x["latitude"])}
	}
	return coords
}
func latlon(p obj) string { return fmt.Sprintf("%v,%v", p["latitude"], p["longitude"]) }
func graphPath(p []obj, params string) string {
	raw := graphURL() + "/route?" + params
	for _, point := range p {
		raw += "&point=" + latlon(point)
	}
	return raw
}
func first(v any) obj {
	if items := array(v); len(items) > 0 {
		return object(items[0])
	}
	return nil
}
func (c *call) fetch(raw string, payload obj, authenticated bool) obj {
	method := "GET"
	var body io.Reader
	if payload != nil {
		method = "POST"
		body = bytes.NewReader(jsonBytes(payload))
	}
	ctx, cancel := context.WithTimeout(c.ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, raw, body)
	if err != nil {
		return nil
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if authenticated {
		key := env("ROUTING_API_KEY", "")
		if key == "" {
			return nil
		}
		req.Header.Set("Authorization", key)
	}
	req.Header.Set("User-Agent", "RiderSync/1.0")
	resp, err := c.client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	var data obj
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&data) != nil {
		return nil
	}
	return data
}
func greatCircle(a, b obj) float64 {
	const rad = math.Pi / 180
	lat1, lat2 := number(a["latitude"])*rad, number(b["latitude"])*rad
	dlon := (number(a["longitude"]) - number(b["longitude"])) * rad
	x, y := math.Sin((lat1-lat2)/2), math.Sin(dlon/2)
	return 12742 * math.Asin(math.Sqrt(min(1, x*x+math.Cos(lat1)*math.Cos(lat2)*y*y)))
}
func (c *call) calculate(points []obj) (float64, float64) {
	if len(points) < 2 {
		return 0, 0
	}
	if provider() {
		res := c.fetch(hostedURL()+"/v2/directions/driving-car", obj{"coordinates": pointsXY(points)}, true)
		summary := object(first(res["routes"])["summary"])
		d, a := summary["distance"].(float64)
		t, b := summary["duration"].(float64)
		if a && b && d >= 0 && t >= 0 {
			return d / 1000, t / 60
		}
	} else {
		p := first(c.fetch(graphPath(points, "profile=car&vehicle=car"), nil, false)["paths"])
		if p != nil {
			return math.Round(number(p["distance"])/10) / 100, math.Round(number(p["time"])/6000) / 10
		}
	}
	if env("ROUTING_ALLOW_ESTIMATES", choose(render(), "false", "true")) != "true" {
		fail(503, "Road routing is temporarily unavailable")
	}
	km := 0.0
	for i := 1; i < len(points); i++ {
		km += greatCircle(points[i-1], points[i])
	}
	return math.Round(km*100) / 100, math.Round(km*10) / 10
}
func (c *call) matrix(points []obj) [][]float64 {
	n := len(points)
	m := make([][]float64, n)
	for i := range m {
		m[i] = make([]float64, n)
	}
	if provider() {
		res := c.fetch(hostedURL()+"/v2/matrix/driving-car", obj{"locations": pointsXY(points), "metrics": []string{"distance"}}, true)
		rows := array(res["distances"])
		if len(rows) != n {
			fail(503, "Road routing is temporarily unavailable")
		}
		for i, row := range rows {
			if len(array(row)) != n {
				fail(503, "Invalid routing matrix")
			}
			for j, v := range array(row) {
				d, ok := v.(float64)
				if !ok || d < 0 {
					fail(503, "No road route between the selected stops")
				}
				m[i][j] = d
			}
		}
		return m
	}
	var wg sync.WaitGroup
	parallel := make(chan struct{}, 4)
	for i, a := range points {
		for j, b := range points {
			if i == j {
				continue
			}
			parallel <- struct{}{}
			wg.Go(func() {
				defer func() { <-parallel }()
				key := "route:" + latlon(a) + ":" + latlon(b)
				if d, err := c.cache.Get(c.ctx, key).Float64(); err == nil && d >= 0 {
					m[i][j] = d
					return
				}
				p := first(c.fetch(graphPath([]obj{a, b}, "profile=car&vehicle=car"), nil, false)["paths"])
				if d, ok := p["distance"].(float64); ok && d >= 0 {
					m[i][j] = math.Round(d/10) * 10
					c.cache.Set(c.ctx, key, m[i][j], 30*24*time.Hour)
				} else {
					m[i][j] = greatCircle(a, b) * 1000
				}
			})
		}
	}
	wg.Wait()
	return m
}

// Fixed start and open destination. Compare multiple nearest-neighbour tours
// with the submitted itinerary and refine using directed reversal costs.
func (c *call) optimize(points []obj) []obj {
	n := len(points)
	if n <= 2 {
		return points
	}
	if n > integer(env("OPTIMIZATION_MAX_WAYPOINTS", ""), map[bool]int{true: 20, false: 25}[render()], 2, 25) {
		fail(400, "Too many route stops")
	}
	route := openRoute(c.matrix(points))
	ordered := make([]obj, n)
	for i, k := range route {
		ordered[i] = points[k]
	}
	return ordered
}

// Held-Karp recurrence with no return edge. Bit i-1 denotes an unvisited
// destination i. At 12 points the two tables use at most 216 KiB.
func openRoute(m [][]float64) []int {
	n := len(m)
	if n > 12 {
		return heuristicRoute(m)
	}
	states := 1 << (n - 1)
	costs := make([]float64, n*states)
	next := make([]uint8, n*states)
	for mask := 1; mask < states; mask++ {
		for from := 0; from < n; from++ {
			if from > 0 && mask&(1<<(from-1)) != 0 {
				continue
			}
			pos := mask*n + from
			for to := 1; to < n; to++ {
				bit := 1 << (to - 1)
				if mask&bit == 0 {
					continue
				}
				value := m[from][to] + costs[(mask^bit)*n+to]
				if next[pos] == 0 || value < costs[pos] {
					costs[pos], next[pos] = value, uint8(to)
				}
			}
		}
	}
	route := make([]int, n)
	mask := states - 1
	for i := 1; i < n; i++ {
		to := int(next[mask*n+route[i-1]])
		route[i] = to
		mask ^= 1 << (to - 1)
	}
	return route
}
func heuristicRoute(m [][]float64) []int {
	n := len(m)
	cost := func(route []int) float64 {
		total := 0.0
		for i := 1; i < n; i++ {
			total += m[route[i-1]][route[i]]
		}
		return total
	}
	best := make([]int, n)
	for i := range best {
		best[i] = i
	}
	score := cost(best)
	for second := 1; second < n; second++ {
		path := []int{0, second}
		visited := make([]bool, n)
		visited[0], visited[second] = true, true
		for len(path) < n {
			prev := path[len(path)-1]
			next := -1
			for k := 1; k < n; k++ {
				if !visited[k] && (next < 0 || m[prev][k] < m[prev][next]) {
					next = k
				}
			}
			visited[next] = true
			path = append(path, next)
		}
		if v := cost(path); v < score {
			best, score = path, v
		}
	}
	for range n {
		improved := false
		for i := 1; i < n; i++ {
			for j := i + 1; j < n; j++ {
				slices.Reverse(best[i : j+1])
				if v := cost(best); v < score {
					score, improved = v, true
				} else {
					slices.Reverse(best[i : j+1])
				}
			}
		}
		if !improved {
			break
		}
	}
	return best
}

type requestLimits struct {
	mu            sync.Mutex
	minute        int64
	counts        map[string]int
	cache         map[string]cached
	bytes, active int
	group         singleflight.Group
}
type cached struct {
	value []byte
	until time.Time
}

// The immediate peer must belong to an explicitly configured proxy CIDR.
// Walk X-Forwarded-For from the right and stop at the first untrusted hop.
func (c *call) quotaKey() string {
	if c.user != "" {
		return "user:" + c.user
	}
	host, _, _ := net.SplitHostPort(c.r.RemoteAddr)
	peer, err := netip.ParseAddr(host)
	configured := env("RIDE_TRUSTED_PROXY_CIDRS", "")
	if err != nil || configured == "" {
		return host
	}
	var networks []netip.Prefix
	for _, raw := range strings.Split(configured, ",") {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(raw))
		if err != nil {
			return host
		}
		networks = append(networks, prefix)
	}
	hops := strings.Split(strings.Join(c.r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		if !slices.ContainsFunc(networks, func(p netip.Prefix) bool { return p.Contains(peer.Unmap()) }) {
			break
		}
		peer, err = netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil || peer.Zone() != "" {
			return host
		}
	}
	return peer.Unmap().String()
}
func (l *requestLimits) limit(host string, route bool) {
	max := 120
	if route {
		host += "/routes"
		max = 30
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now().Unix() / 60
	if now != l.minute {
		l.minute = now
		l.counts = map[string]int{}
	}
	if l.counts[host] >= max || l.counts[host] == 0 && len(l.counts) >= 4096 {
		fail(429, "Too many map requests. Retry in a minute")
	}
	l.counts[host]++
}
func (l *requestLimits) cached(key string, load func() obj) any {
	l.mu.Lock()
	v := l.cache[key]
	l.mu.Unlock()
	if time.Now().Before(v.until) {
		return json.RawMessage(v.value)
	}
	result, _, _ := l.group.Do(key, func() (out any, err error) {
		l.mu.Lock()
		if l.active >= 8 {
			l.mu.Unlock()
			return failure{429, obj{"message": "Please retry shortly"}}, nil
		}
		l.active++
		l.mu.Unlock()
		defer func() {
			l.mu.Lock()
			l.active--
			l.mu.Unlock()
			if x := recover(); x != nil {
				if f, ok := x.(failure); ok {
					out = f
				} else {
					out = failure{503, obj{"message": "The map provider is unavailable."}}
				}
			}
		}()
		data := jsonBytes(load())
		l.mu.Lock()
		defer l.mu.Unlock()
		if l.cache == nil {
			l.cache = map[string]cached{}
		}
		l.bytes -= len(l.cache[key].value)
		delete(l.cache, key)
		for k, v := range l.cache {
			if len(l.cache) < 266 && l.bytes+len(data) <= 4<<20 {
				break
			}
			l.bytes -= len(v.value)
			delete(l.cache, k)
		}
		if len(data) <= 4<<20 {
			l.cache[key] = cached{data, time.Now().Add(2 * time.Minute)}
			l.bytes += len(data)
		}
		return json.RawMessage(data), nil
	})
	if f, ok := result.(failure); ok {
		panic(f)
	}
	return result
}
func (c *call) routing() any {
	if c.r.URL.Path == "/api/v1/routing/calculate-route" && c.r.Method == "POST" {
		c.requireUser()
		c.limits.limit(c.quotaKey(), true)
		b := c.requestBody()
		input := array(b["waypoints"])
		if len(input) < 2 || len(input) > 26 {
			fail(400, "Choose between 2 and 26 stops")
		}
		points := make([]obj, len(input))
		for i, v := range input {
			p := object(v)
			if !coordinates(p) {
				fail(400, "Invalid coordinates")
			}
			points[i] = p
		}
		profile := str(b["vehicle_profile"])
		if b["vehicle_profile"] == nil || oneOf(profile, "motorcycle", "cruiser", "adventure", "scooter", "driving") {
			profile = "car"
		}
		if !oneOf(profile, "car", "bike", "foot") {
			fail(400, "Unsupported vehicle profile")
		}
		return c.limits.cached(profile+string(jsonBytes(pointsXY(points))), func() obj { return c.routeMap(points, profile) })
	}
	if c.r.Method != "GET" || !oneOf(c.r.URL.Path, "/api/v1/geocoding/search", "/api/v1/geocoding/reverse") {
		fail(404, "Not found")
	}
	c.limits.limit(c.quotaKey(), false)
	return c.geocode(strings.HasSuffix(c.r.URL.Path, "reverse"))
}
func validPair(v any) bool {
	p := array(v)
	if len(p) < 2 {
		return false
	}
	lon, a := p[0].(float64)
	lat, b := p[1].(float64)
	return a && b && math.Abs(lon) <= 180 && math.Abs(lat) <= 90
}
func (c *call) routeMap(points []obj, profile string) obj {
	var geometry, summary obj
	steps := []obj{}
	if provider() {
		mode := map[string]string{"car": "driving-car", "bike": "cycling-regular", "foot": "foot-walking"}[profile]
		data := c.fetch(hostedURL()+"/v2/directions/"+mode+"/geojson", obj{"coordinates": pointsXY(points)}, true)
		feature := first(data["features"])
		props := object(feature["properties"])
		geometry, summary = object(feature["geometry"]), object(props["summary"])
		for _, segment := range array(props["segments"]) {
			for _, raw := range array(object(segment)["steps"]) {
				p := object(raw)
				if _, ok := p["instruction"].(string); ok {
					steps = append(steps, obj{"text": p["instruction"], "interval": p["way_points"], "distance_meters": number(p["distance"]), "duration_seconds": number(p["duration"])})
				}
			}
		}
	} else {
		p := first(c.fetch(graphPath(points, "profile="+profile+"&points_encoded=false"), nil, false)["paths"])
		geometry = object(p["points"])
		summary = obj{"distance": p["distance"]}
		if t, ok := p["time"].(float64); ok {
			summary["duration"] = t / 1000
		}
		for _, raw := range array(p["instructions"]) {
			s := object(raw)
			if _, ok := s["text"].(string); ok {
				steps = append(steps, obj{"text": s["text"], "interval": s["interval"], "distance_meters": number(s["distance"]), "duration_seconds": number(s["time"]) / 1000})
			}
		}
	}
	distance, a := summary["distance"].(float64)
	duration, b := summary["duration"].(float64)
	coords := array(geometry["coordinates"])
	if geometry["type"] != "LineString" || len(coords) < 2 || !a || !b || distance < 0 || duration < 0 {
		fail(503, "No road route is available for these stops")
	}
	for _, coord := range coords {
		if !validPair(coord) {
			fail(503, "The routing provider returned invalid geometry")
		}
	}
	minutes := max(1, int(math.Ceil(duration/60)))
	eta := fmt.Sprintf("%d mins", minutes)
	if minutes >= 60 {
		eta = fmt.Sprintf("%d hrs %d mins", minutes/60, minutes%60)
	}
	return obj{"geometry": geometry, "distance_meters": distance, "duration_seconds": duration, "eta_formatted": eta, "instructions": steps}
}
func (c *call) geocode(reverse bool) any {
	q := c.r.URL.Query()
	place := strings.TrimSpace(q.Get("q"))
	if !reverse {
		if !q.Has("q") || utf8.RuneCountInString(place) > 200 {
			fail(400, "Search must contain at most 200 characters")
		}
		if utf8.RuneCountInString(place) < 2 {
			return obj{"results": []obj{}, "hits": []obj{}}
		}
	}
	local, remote := url.Values{}, url.Values{}
	if reverse {
		local.Set("limit", "1")
		remote.Set("size", "1")
	} else {
		local.Set("limit", "5")
		local.Set("q", place)
		remote.Set("text", place)
		remote.Set("size", "5")
	}
	if reverse || q.Has("lat") || q.Has("lon") {
		for _, k := range []string{"lat", "lon"} {
			val := q.Get(k)
			n, err := strconv.ParseFloat(val, 64)
			if err != nil || math.IsNaN(n) || math.Abs(n) > 180 || k == "lat" && math.Abs(n) > 90 {
				fail(400, "Invalid coordinates")
			}
			local.Set(k, val)
			remote.Set(choose(reverse, "point.", "focus.point.")+k, val)
		}
	}
	photon := strings.TrimRight(env("GEOCODING_API_URL", "https://photon.komoot.io"), "/") + choose(reverse, "/reverse?", "/api/?") + local.Encode()
	return c.limits.cached(photon, func() obj {
		var data obj
		if env("GEOCODING_PROVIDER", choose(render(), "openrouteservice", "photon")) == "openrouteservice" {
			data = c.fetch(hostedURL()+choose(reverse, "/geocode/reverse?", "/geocode/autocomplete?")+remote.Encode(), nil, true)
		}
		if array(data["features"]) == nil {
			data = c.fetch(photon, nil, false)
		}
		if array(data["features"]) == nil {
			fail(503, "Location search is unavailable. Please retry shortly or choose a stop on the map.")
		}
		rows := []obj{}
		for _, raw := range array(data["features"]) {
			f := object(raw)
			coord := array(object(f["geometry"])["coordinates"])
			if !validPair(coord) {
				continue
			}
			p := object(f["properties"])
			name := str(p["label"])
			names := []string{}
			for _, key := range []string{"name", "street", "city", "state", "country"} {
				s := str(p[key])
				if clean(s) != nil && !slices.Contains(names, s) {
					names = append(names, s)
				}
			}
			if clean(name) == nil {
				name = strings.Join(names, ", ")
			}
			if name == "" {
				name = "Selected location"
			}
			row := obj{"name": name, "latitude": coord[1], "longitude": coord[0], "lat": coord[1], "lon": coord[0], "city": str(p["city"]), "state": str(p["state"]), "country": str(p["country"])}
			if clean(row["city"]) == nil {
				row["city"] = str(p["locality"])
			}
			if clean(row["state"]) == nil {
				row["state"] = str(p["region"])
			}
			if reverse {
				return row
			}
			rows = append(rows, row)
		}
		if reverse {
			fail(404, "No location found here")
		}
		return obj{"results": rows, "hits": rows}
	})
}

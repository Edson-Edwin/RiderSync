import { useCallback, useEffect, useRef, useState } from "react";
import { distance, routeProgress, hasStopCoordinates } from "../lib/navigation";

const stopSignature = stops => JSON.stringify(stops.map(stop => [stop.lat, stop.lon]));

export default function useRideNavigation({
  mapRef,
  waypoints,
  calculate,
  location,
  voiceEnabled,
}) {
  const [active, setActive] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [progress, setProgress] = useState(null),
    [arrived, setArrived] = useState(false);
  const state = useRef({
    generation: 0,
    route: null,
    stops: [],
    next: 0,
    progress: null,
    off: [],
    lastReroute: -Infinity,
    speaking: "",
  });
  const latest = useRef({ waypoints, location, voiceEnabled });
  latest.current = { waypoints, location, voiceEnabled };
  const stop = useCallback(() => {
    state.current.generation++;
    state.current.route = null;
    state.current.busy = false;
    setActive(false);
    setBusy(false);
    setProgress(null);
    setArrived(false);
    setError("");
    window.speechSynthesis?.cancel();
  }, []);
  useEffect(() => stop, [stop]);
  const start = useCallback(async (reviewedWaypoints) => {
    if (state.current.busy) return;
    const generation = ++state.current.generation;
    state.current.busy = true;
    setBusy(true);
    setError("");
    try {
      const plan = reviewedWaypoints ?? latest.current.waypoints;
      if (
        plan.length < 2 ||
        plan.some(w => !hasStopCoordinates(w))
      )
        throw new Error("Choose a start, checkpoints and destination first.");
      if (!navigator.geolocation)
        throw new Error("This device does not support GPS.");
      const recent = latest.current.location;
      const fix =
        recent &&
        Number.isFinite(recent.receivedAt) &&
        performance.now() - recent.receivedAt < 5000
          ? {
              coords: {
                latitude: recent.lat,
                longitude: recent.lon,
                accuracy: recent.accuracy,
              },
            }
          : await new Promise((resolve, reject) =>
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                maximumAge: 0,
                timeout: 15000,
              }),
            );
      if (generation !== state.current.generation) return;
      if (!hasStopCoordinates({ lat: fix.coords.latitude, lon: fix.coords.longitude }) ||
          !Number.isFinite(fix.coords.accuracy) || fix.coords.accuracy <= 0 || fix.coords.accuracy > 100)
        throw new Error(
          "GPS accuracy is too low. Move to an open area and try again.",
        );
      const origin = {
        lat: fix.coords.latitude,
        lon: fix.coords.longitude,
        name: "Your current location",
      };
      const stops = plan.map((w) => ({ ...w }));
      const route = await calculate(mapRef.current, [origin, ...stops], true);
      if (generation !== state.current.generation) return;
      if (!route)
        throw new Error(
          "Unable to calculate navigation from your GPS position. Please retry.",
        );
      state.current = {
        generation,
        route,
        stops,
        next: 0,
        progress: null,
        off: [],
        lastReroute: -Infinity,
        speaking: "",
        lastFixAt: performance.now(),
        busy: false,
      };
      setProgress(routeProgress(route, [origin.lon, origin.lat], 0, 150));
      setArrived(false);
      setActive(true);
      return true;
    } catch (e) {
      if (generation === state.current.generation)
        setError(
          e.code === 1
            ? "Allow location access to start navigation."
            : e.message || "GPS is unavailable. Please retry.",
        );
    } finally {
      if (generation === state.current.generation) {
        state.current.busy = false;
        setBusy(false);
      }
    }
  }, [calculate, mapRef]);
  const signature = stopSignature(waypoints);
  const [gpsStale, setGpsStale] = useState(false);
  useEffect(() => {
    if (!active) return;
    const measured = location?.receivedAt ?? state.current.lastFixAt;
    const remaining = 15000 - Math.max(0, performance.now() - measured);
    const expire = () => { setGpsStale(true); window.speechSynthesis?.cancel(); };
    if (remaining <= 0) { expire(); return; }
    setGpsStale(false);
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [active, location]);
  useEffect(() => {
    if (!active || !location || state.current.busy || !state.current.route ||
        state.current.failedSignature === signature || stopSignature(state.current.stops) !== signature)
      return;
    const s = state.current,
      now = performance.now();
    if (Number.isFinite(location.receivedAt) && now - location.receivedAt >= 15000) return;
    if (!Number.isFinite(location.accuracy) || location.accuracy <= 0 || location.accuracy > 100) {
      s.off = [];
      setError("GPS accuracy is low. Navigation is waiting for a better fix.");
      return;
    }
    const point = [location.lon, location.lat];
    if (!point.every(Number.isFinite)) return;
    const elapsed = Math.max(1, (now - (s.lastFixAt || now)) / 1000);
    s.lastFixAt = now;
    const p = routeProgress(
      s.route,
      point,
      s.progress?.along || 0,
      Math.max(150, elapsed * 60),
    );
    if (!p) return;
    const next = s.stops[s.next];
    if (
      next &&
      distance(point, [next.lon, next.lat]) <= 35 &&
      (location.accuracy == null || location.accuracy <= 50)
    )
      s.next++;
    if (s.next === s.stops.length && p.remaining < 60) {
      setArrived(true);
      setProgress({ ...p, remaining: 0, remainingSeconds: 0 });
      return;
    }
    const threshold = Math.max(60, (location.accuracy || 15) * 2);
    if (p.offRoute > threshold) {
      s.off.push(now);
      // Retain the first deviation timestamp even with one GPS fix per second.
      if (s.off.length > 3) s.off = [s.off[0], ...s.off.slice(-2)];
      setError("You appear off route. Checking your position…");
      if (
        s.off.length >= 3 &&
        now - s.off[0] >= 8000 &&
        now - s.lastReroute >= 20000
      ) {
        s.lastReroute = now;
        s.busy = true;
        setBusy(true);
        const generation = s.generation;
        calculate(
          mapRef.current,
          [{ lat: point[1], lon: point[0] }, ...s.stops.slice(s.next)],
          true,
        )
          .then((route) => {
            if (state.current.generation !== generation) return;
            if (route) {
              s.route = route;
              s.progress = null;
              s.off = [];
              s.speaking = "";
              setError("");
            } else
              setError(
                "Rerouting failed. Retrying automatically; the previous route remains visible.",
              );
          })
          .finally(() => {
            if (state.current.generation === generation) {
              s.busy = false;
              setBusy(false);
            }
          });
      }
      return;
    }
    s.off = [];
    s.progress = p;
    setProgress(p);
    setError("");
    const speechKey = `${p.instructionIndex}:${p.maneuverDistance < 150 ? "near" : "far"}`;
    if (
      voiceEnabled &&
      p.instruction &&
      speechKey !== s.speaking &&
      "speechSynthesis" in window
    ) {
      s.speaking = speechKey;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(
        new SpeechSynthesisUtterance(p.instruction.text),
      );
    }
  }, [active, location, voiceEnabled, calculate, mapRef, signature]);
  useEffect(() => {
    const s = state.current;
    if (
      !active ||
      s.busy ||
      s.failedSignature === signature ||
      !latest.current.location ||
      stopSignature(s.stops) === signature
    )
      return;
    const stops = latest.current.waypoints.map((w) => ({ ...w }));
    setProgress(null);
    setArrived(false);
    window.speechSynthesis?.cancel();
    if (stops.length < 2 || stops.some(stop => !hasStopCoordinates(stop))) {
      s.failedSignature = signature;
      setError('The updated plan is missing a stop location. Confirm the agreed stops before continuing.');
      return;
    }
    if (gpsStale || (Number.isFinite(latest.current.location.receivedAt) &&
        performance.now() - latest.current.location.receivedAt >= 15000)) return;
    let visited = 0;
    while (
      visited < s.next &&
      visited < stops.length &&
      stops[visited].lat === s.stops[visited].lat &&
      stops[visited].lon === s.stops[visited].lon
    )
      visited++;
    const origin = latest.current.location,
      generation = s.generation;
    s.busy = true;
    setBusy(true);
    setError("The leader updated the route. Recalculating from your position…");
    calculate(mapRef.current, [origin, ...stops.slice(visited)], true)
      .then((route) => {
        if (state.current.generation !== generation) return;
        if (route) {
          s.stops = stops;
          s.failedSignature = null;
          s.next = visited;
          s.route = route;
          s.progress = null;
          s.off = [];
          s.speaking = "";
          setArrived(false);
          setError("");
        } else {
          s.failedSignature = signature;
          setError(
            "The shared route changed, but routing is unavailable. Retry navigation before continuing.",
          );
        }
      })
      .finally(() => {
        if (state.current.generation === generation) {
          s.busy = false;
          setBusy(false);
        }
      });
  }, [signature, active, busy, gpsStale, location, calculate, mapRef]);
  return { active, busy, error: active && gpsStale ? 'GPS updates paused. Waiting for a fresh position.' : error,
    progress: active && gpsStale ? null : progress, arrived, start, stop };
}

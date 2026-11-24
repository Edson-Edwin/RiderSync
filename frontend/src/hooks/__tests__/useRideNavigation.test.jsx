import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import useRideNavigation from "../useRideNavigation";
const stops = [
  { lat: 9, lon: 76.001, name: "Start" },
  { lat: 9, lon: 76.002, name: "Checkpoint" },
  { lat: 9, lon: 76.003, name: "Finish" },
];
const route = {
  geometry: {
    coordinates: [
      [76, 9],
      [76.001, 9],
      [76.002, 9],
      [76.003, 9],
    ],
  },
  duration_seconds: 180,
  instructions: [
    { text: "Reach start", interval: [0, 1] },
    { text: "Reach checkpoint", interval: [1, 2] },
    { text: "Finish", interval: [2, 3] },
  ],
};
let calculate, mapRef;
beforeEach(() => {
  calculate = vi.fn().mockResolvedValue(route);
  mapRef = { current: {} };
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: vi.fn((cb) =>
        cb({
          coords: { latitude: 9, longitude: 76, accuracy: 10 },
          timestamp: Date.now(),
        }),
      ),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
it("starts from fresh rider GPS without replacing the shared starting point", async () => {
  const { result } = renderHook(() =>
    useRideNavigation({
      mapRef,
      waypoints: stops,
      calculate,
      location: null,
      voiceEnabled: false,
    }),
  );
  await act(() => result.current.start());
  expect(calculate).toHaveBeenCalledWith(
    mapRef.current,
    [{ lat: 9, lon: 76, name: "Your current location" }, ...stops],
    true,
  );
  expect(result.current.active).toBe(true);
});
it("shows GPS denial and keeps navigation stopped", async () => {
  navigator.geolocation.getCurrentPosition.mockImplementation((_, reject) =>
    reject({ code: 1 }),
  );
  const { result } = renderHook(() =>
    useRideNavigation({ mapRef, waypoints: stops, calculate, location: null }),
  );
  await act(() => result.current.start());
  expect(result.current.error).toMatch(/Allow location/);
  expect(result.current.active).toBe(false);
  expect(calculate).not.toHaveBeenCalled();
});
it("does not start a route after the user cancels while routing is pending", async () => {
  let resolve;
  calculate.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const { result } = renderHook(() =>
    useRideNavigation({ mapRef, waypoints: stops, calculate }),
  );
  let started;
  act(() => {
    started = result.current.start();
  });
  await waitFor(() => expect(calculate).toHaveBeenCalled());
  act(() => result.current.stop());
  await act(async () => {
    resolve(route);
    await started;
  });
  expect(result.current.active).toBe(false);
});
it("recalculates an edited shared route from the rider instead of a shared origin", async () => {
  const { result, rerender } = renderHook(
    ({ waypoints, location }) =>
      useRideNavigation({
        mapRef,
        waypoints,
        calculate,
        location,
        voiceEnabled: false,
      }),
    {
      initialProps: {
        waypoints: stops,
        location: { lat: 9, lon: 76, accuracy: 10 },
      },
    },
  );
  await act(() => result.current.start());
  const edited = [stops[0], { ...stops[1], lat: 9.001 }, stops[2]];
  await act(async () =>
    rerender({
      waypoints: edited,
      location: { lat: 9, lon: 76, accuracy: 10 },
    }),
  );
  expect(calculate.mock.calls.at(-1)[1]).toEqual([
    { lat: 9, lon: 76, accuracy: 10 },
    ...edited,
  ]);
});
it("requires sustained accurate deviation before rerouting and preserves the route on failure", async () => {
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { result, rerender } = renderHook(
    ({ location }) =>
      useRideNavigation({
        mapRef,
        waypoints: stops,
        calculate,
        location,
        voiceEnabled: false,
      }),
    { initialProps: { location: { lat: 9, lon: 76, accuracy: 10 } } },
  );
  await act(() => result.current.start());
  calculate.mockResolvedValue(null);
  await act(async () =>
    rerender({ location: { lat: 9.002, lon: 76, accuracy: 200 } }),
  );
  expect(calculate).toHaveBeenCalledTimes(1);
  for (const tick of [2000, 6000]) {
    now = tick;
    await act(async () =>
      rerender({ location: { lat: 9.002, lon: 76, accuracy: 10 } }),
    );
  }
  expect(calculate).toHaveBeenCalledTimes(1);
  now = 11000;
  await act(async () =>
    rerender({ location: { lat: 9.002, lon: 76, accuracy: 10 } }),
  );
  expect(calculate).toHaveBeenCalledTimes(2);
  expect(result.current.active).toBe(true);
  expect(result.current.progress).not.toBeNull();
  expect(result.current.error).toMatch(/Rerouting failed/);
  now = 12000;
  await act(async () =>
    rerender({ location: { lat: 9.002, lon: 76, accuracy: 10 } }),
  );
  expect(calculate).toHaveBeenCalledTimes(2);
  vi.restoreAllMocks();
});
it("applies the newest shared revision when it changes during an in-flight reroute", async () => {
  const location = { lat: 9, lon: 76, accuracy: 10 };
  const { result, rerender } = renderHook(
    ({ waypoints }) =>
      useRideNavigation({
        mapRef,
        waypoints,
        calculate,
        location,
        voiceEnabled: false,
      }),
    { initialProps: { waypoints: stops } },
  );
  await act(() => result.current.start());
  let resolve;
  calculate.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const first = [stops[0], { ...stops[1], lat: 9.001 }, stops[2]],
    second = [stops[0], { ...stops[1], lat: 9.002 }, stops[2]];
  await act(async () => rerender({ waypoints: first }));
  await act(async () => rerender({ waypoints: second }));
  expect(calculate).toHaveBeenCalledTimes(2);
  await act(async () => resolve(route));
  expect(calculate).toHaveBeenCalledTimes(3);
  expect(calculate.mock.calls.at(-1)[1]).toEqual([location, ...second]);
});
it('reroutes after eight seconds even when accurate GPS fixes arrive every second', async () => {
 let now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now);
 const { result, rerender } = renderHook(({ location }) => useRideNavigation({ mapRef, waypoints: stops, calculate, location, voiceEnabled: false }), { initialProps: { location: { lat: 9, lon: 76, accuracy: 10 } } });
 await act(() => result.current.start());
 for (let tick = 2000; tick <= 9000; tick += 1000) { now = tick; await act(async () => rerender({ location: { lat: 9.002, lon: 76, accuracy: 10 } })); }
 expect(calculate).toHaveBeenCalledTimes(1); now = 10000;
 await act(async () => rerender({ location: { lat: 9.002, lon: 76, accuracy: 10 } }));
 expect(calculate).toHaveBeenCalledTimes(2); vi.restoreAllMocks();
});

it('suspends previous directions when an agreed checkpoint loses its pin', async () => {
  const location = { lat: 9, lon: 76, accuracy: 10 };
  const { result, rerender } = renderHook(props => useRideNavigation({ ...props, mapRef, calculate, voiceEnabled: false }),
    { initialProps: { waypoints: stops, location } });
  await act(() => result.current.start());
  const edited = [stops[0], { ...stops[1], lat: null, lon: null }, stops[2]];
  await act(async () => rerender({ waypoints: edited, location }));
  await act(async () => rerender({ waypoints: edited, location: { ...location, lon: 76.001 } }));
  expect(result.current.error).toMatch(/missing a stop location/);
  expect(result.current.progress).toBeNull();
  expect(calculate).toHaveBeenCalledTimes(1);
});

it('hides live progress after GPS stops updating and recovers on a fresh fix', async () => {
  vi.useFakeTimers();
  try {
    const { result, rerender } = renderHook(({ location }) => useRideNavigation({ waypoints: stops, location, calculate, mapRef, voiceEnabled: false }),
      { initialProps: { location: { lat: 9, lon: 76, accuracy: 5, receivedAt: performance.now() } } });
    await act(() => result.current.start());
    expect(result.current.progress).not.toBeNull();
    act(() => vi.advanceTimersByTime(15001));
    expect(result.current.error).toMatch(/GPS updates paused/);
    expect(result.current.progress).toBeNull();
    await act(async () => rerender({ location: { lat: 9, lon: 76.001, accuracy: 5, receivedAt: performance.now() } }));
    expect(result.current.error).toBe('');
    expect(result.current.progress).not.toBeNull();
  } finally { vi.useRealTimers(); }
});

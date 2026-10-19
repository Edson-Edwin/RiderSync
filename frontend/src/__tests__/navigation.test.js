import { describe, it, expect } from "vitest";
import {
  distance,
  formatDuration,
  normalizeWaypoints,
  routeProgress,
} from "../lib/navigation";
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
    { text: "East", interval: [0, 1] },
    { text: "Continue", interval: [1, 2] },
    { text: "Arrive", interval: [2, 3] },
  ],
};
describe("navigation geometry and progress", () => {
  it("advances instructions and reduces distance and ETA as GPS moves", () => {
    const a = routeProgress(route, [76, 9], 0, 150),
      b = routeProgress(route, [76.0015, 9], a.along, 250);
    expect(a.instruction.text).toBe("East");
    expect(b.instruction.text).toBe("Continue");
    expect(b.remaining).toBeLessThan(a.remaining);
    expect(b.remainingSeconds).toBeCloseTo(90, 0);
    expect(b.offRoute).toBeLessThan(0.1);
  });
  it("does not jump to a later crossing or move backwards due to jitter", () => {
    const p = routeProgress(route, [76.002, 9], 100, 150);
    const next = routeProgress(route, [76.0018, 9], p.along, 150);
    expect(next.along).toBe(p.along);
    const early = routeProgress(route, [76.003, 9], 0, 120);
    expect(early.along).toBeLessThanOrEqual(120);
  });
  it("measures deviation instead of treating it as forward progress", () => {
    const p = routeProgress(route, [76.001, 9.002], 0, 150);
    expect(p.offRoute).toBeGreaterThan(200);
  });
  it("does not invent turn instructions when a provider omits geometry intervals", () => {
    const p = routeProgress(
      { ...route, instructions: [{ text: "First" }] },
      [76.001, 9],
    );
    expect(p.instruction).toBeNull();
    expect(formatDuration(null)).toBe("ETA unavailable");
  });
  it("normalizes ordered shared stops and preserves zero coordinates", () => {
    expect(
      normalizeWaypoints({
        waypoints: [
          {
            sequence_order: 1,
            latitude: 0,
            longitude: 1,
            location_name: "End",
          },
          {
            sequence_order: 0,
            latitude: 0,
            longitude: 0,
            location_name: "Start",
          },
        ],
      }).map((w) => w.name),
    ).toEqual(["Start", "End"]);
    expect(distance([0, 0], [0, 0])).toBe(0);
  });
});
it("estimates remaining time from each remaining maneuver rather than uniform route speed", () => {
  const timed = {
    ...route,
    instructions: route.instructions.map((step, i) => ({
      ...step,
      duration_seconds: [60, 120, 30][i],
    })),
  };
  expect(routeProgress(timed, [76.0015, 9]).remainingSeconds).toBeCloseTo(
    90,
    0,
  );
  expect(
    normalizeWaypoints({
      waypoints: [
        { latitude: null, longitude: null },
        { latitude: 0, longitude: 0 },
      ],
    }),
  ).toHaveLength(1);
});

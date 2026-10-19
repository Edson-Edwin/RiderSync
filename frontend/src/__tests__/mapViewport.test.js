import { afterEach, expect, it } from 'vitest';
import { mapViewportPadding } from '../lib/mapViewport';
function fixture(width = 390, height = 844) {
  const view = document.createElement('div');
  view.className = 'ride-map-view';
  view.getBoundingClientRect = () => ({ width, height, top: 0, bottom: height });
  document.body.append(view);
  return { view, map: { getContainer: () => view }, overlay(className, top, bottom) {
    const node = document.createElement('div');
    node.className = className;
    node.getBoundingClientRect = () => ({ top, bottom, height: bottom - top });
    view.append(node);
    return node;
  } };
}
afterEach(() => { document.body.innerHTML = ''; });
it('fits routes between live status and the expanded mobile planner', () => {
  const { map, overlay } = fixture();
  overlay('fab-dock', 76, 120);
  overlay('map-live-status', 134, 186);
  overlay('route-panel', 456, 844);
  expect(mapViewportPadding(map)).toEqual({ top: 202, bottom: 404, left: 24, right: 24 });
});
it('uses the collapsed height and ignores controls hidden by the keyboard', () => {
  const { map, overlay } = fixture();
  overlay('map-live-status', 134, 240).style.visibility = 'hidden';
  overlay('route-panel', 760, 844);
  expect(mapViewportPadding(map)).toEqual({ top: 24, bottom: 100, left: 24, right: 24 });
});
it('keeps a valid camera area on short screens', () => {
  const { map, overlay } = fixture(320, 300);
  overlay('map-live-status', 134, 230);
  overlay('route-panel', 100, 300);
  const padding = mapViewportPadding(map);
  expect(300 - padding.top - padding.bottom).toBeCloseTo(80);
});
it('preserves desktop fits and tolerates maps without a mounted view', () => {
  expect(mapViewportPadding(fixture(1280).map, 100)).toBe(100);
  expect(mapViewportPadding({})).toBe(80);
});

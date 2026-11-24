import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api';
import MapCanvas from './MapCanvas';

const mapHandlers = vi.hoisted(() => new Map());
vi.mock('../../api', () => ({ apiFetch: vi.fn() }));
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: '/test-worker.js' }));
vi.mock('maplibre-gl', () => ({
  setWorkerUrl: vi.fn(),
  NavigationControl: class {},
  Map: class {
    on(name, handler) { mapHandlers.set(name, handler); }
    addControl() {}
    easeTo() {}
    remove() { mapHandlers.clear(); }
  },
  Popup: class {
    setLngLat() { return this; }
    setDOMContent(node) { this.node = node; return this; }
    addTo() { document.body.append(this.node); return this; }
    on(_name, handler) { this.close = handler; }
    remove() { this.node.remove(); this.close?.(); }
  },
}));

afterEach(() => vi.resetAllMocks());

it('keeps a newer map click and its exact pin when an older reverse lookup returns later', async () => {
  let firstName;
  let secondName;
  apiFetch
    .mockImplementationOnce(() => new Promise(resolve => { firstName = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { secondName = resolve; }));
  const onSelectPoint = vi.fn().mockReturnValue(true);
  render(<MapCanvas mapStyle="streets" is3D={false} waypoints={[]} onSelectPoint={onSelectPoint}
    updateWaypointMarkers={() => {}} onMapInit={() => {}} />);
  mapHandlers.get('load')();
  mapHandlers.get('click')({ lngLat: { lat: 9.6865, lng: 76.906 } });
  const oldButton = screen.getByRole('button', { name: /destination/i });
  mapHandlers.get('click')({ lngLat: { lat: 10.1519, lng: 76.4019 } });
  expect(apiFetch.mock.calls[0][1].signal.aborted).toBe(true);
  fireEvent.click(oldButton);
  expect(onSelectPoint).not.toHaveBeenCalled();

  await act(async () => { secondName({ name: 'Kochi International Airport' }); });
  await act(async () => { firstName({ name: 'Vagamon Heights' }); });
  expect(screen.queryByText('Vagamon Heights')).not.toBeInTheDocument();
  expect(screen.getByText('Kochi International Airport')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /destination/i }));
  expect(onSelectPoint).toHaveBeenCalledTimes(1);
  expect(onSelectPoint).toHaveBeenCalledWith('destination', {
    name: 'Kochi International Airport', lat: 10.1519, lon: 76.4019,
  });
});

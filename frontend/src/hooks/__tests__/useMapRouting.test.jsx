import { act, renderHook } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { apiFetch } from '../../api';
import useMapRouting from '../useMapRouting';
vi.mock('../../api',()=>({apiFetch:vi.fn()}));
it('refuses to use a provider straight-line fallback as road navigation',async()=>{
 apiFetch.mockResolvedValue({approximate:true,geometry:{type:'LineString',coordinates:[[76,9],[77,10]]},eta_formatted:'Estimated (Haversine fallback)'});
 const {result}=renderHook(()=>useMapRouting());let route;
 await act(async()=>{route=await result.current.handleCalculateRoute(null,[{lat:9,lon:76},{lat:10,lon:77}],true);});
 expect(route).toBeUndefined();expect(result.current.error).toMatch(/cannot be used for navigation/);
});

it('sends the selected ride class and retains provider evidence on the returned road route', async () => {
  const evidence = { provider: 'graphhopper', effective_profile: 'car', requested_profile: 'adventure', route_kind: 'road' };
  apiFetch.mockResolvedValue({ routing: evidence, geometry: { coordinates: [[76, 9], [77, 10]] } });
  const { result } = renderHook(() => useMapRouting('adventure'));
  await act(() => result.current.handleCalculateRoute(null, [{ lat: 9, lon: 76 }, { lat: 10, lon: 77 }], true));
  expect(JSON.parse(apiFetch.mock.calls.at(-1)[1].body).vehicle_profile).toBe('adventure');
  expect(result.current.routeResult.routing).toEqual(evidence);
});

it('refuses a route identified as straight-line only in provider metadata', async () => {
  apiFetch.mockResolvedValue({ routing: { route_kind: 'straight_line' }, geometry: { coordinates: [[76, 9], [77, 10]] } });
  const { result } = renderHook(() => useMapRouting());
  await act(() => result.current.handleCalculateRoute(null, [{ lat: 9, lon: 76 }, { lat: 10, lon: 77 }], true));
  expect(result.current.routeResult).toBeNull();
  expect(result.current.error).toMatch(/straight-line estimate/);
});

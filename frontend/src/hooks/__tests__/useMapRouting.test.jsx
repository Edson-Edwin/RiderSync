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

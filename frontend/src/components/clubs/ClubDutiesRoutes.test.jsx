import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api';
import { useAccountRideDraft } from '../rides/AccountRideDraft';
import ClubDutyPanel from './ClubDutyPanel';
import ClubRouteLibrary from './ClubRouteLibrary';

vi.mock('../../api', () => ({ apiFetch: vi.fn() }));
vi.mock('../rides/AccountRideDraft', () => ({ useAccountRideDraft: vi.fn() }));
const club = { id: 'club', my_role: 'MEMBER', members: [
  { user_id: 'member', display_name: 'Amara', status: 'ACCEPTED' },
] };

async function show(element, summary) {
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider></MemoryRouter>);
  const details = screen.getByText(summary).closest('details');
  await act(async () => {
    const opened = new Promise(resolve => details.addEventListener('toggle', resolve, { once: true }));
    fireEvent.click(screen.getByText(summary));
    await opened;
  });
}

describe('club duty and route workflows', () => {
  it('restricts volunteer coordinators to task assignments and their granted duty', async () => {
    apiFetch.mockImplementation(async (url, options) => {
      if (url.endsWith('/duties')) return { mine: ['VOLUNTEERS'], can_assign: false, assignments: [], audit: [] };
      return options.method === 'POST' ? null : [];
    });
    await show(<ClubDutyPanel club={club} userId="member"/>, 'Club duties and volunteers');
    fireEvent.change(await screen.findByLabelText('Volunteer'), { target: { value: 'member' } });
    fireEvent.change(screen.getByLabelText('Task'), { target: { value: 'Check the gate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Assign task' }));
    expect(await screen.findByText('Volunteer task assigned.')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledWith('/rides/clubs/club/volunteers', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"task":"Check the gate"'),
    }), 0);
    expect(screen.queryByRole('button', { name: 'Save duty' })).toBeNull();
    expect(screen.queryByText('Role history')).toBeNull();
  });

  it('confirms the existing private draft and carries dated notes into the ordinary planner', async () => {
    const description = 'Meeting entrance · West gate (last ridden 2026-04-01)';
    const editor = { load: vi.fn(), snapshot: () => ({ status: 'saved', revision: 9, draft: {title:'Friday'} }), replace: vi.fn() };
    useAccountRideDraft.mockReturnValue(editor);
    apiFetch.mockImplementation(async url => url.endsWith('/routes')
      ? [{ id:'r', name:'Ridge', revision:3, notes:[{kind:'ENTRANCE',text:'West gate',last_ridden:'2026-04-01'}] }]
      : { draft: { title:'Ridge', description, privacy:'PRIVATE', departure_mode:'SCHEDULED', departure_date:'',departure_time:'',waypoints:[] } });
    await show(<ClubRouteLibrary club={{...club,my_duties:['ROUTES']}} userId="member"/>, 'Club route library');
    fireEvent.click(await screen.findByRole('button', { name:'Copy Ridge to ride planner' }));
    expect(await screen.findByText(/replaces your existing draft “Friday”/)).toBeInTheDocument();
    expect(editor.replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Replace draft and open planner'}));
    await waitFor(() => expect(editor.replace).toHaveBeenCalledWith(expect.objectContaining({title:'Ridge',description,privacy:'PRIVATE',departure_mode:'SCHEDULED',departure_date:'',departure_time:''}),9));
    expect(apiFetch.mock.calls.filter(([url])=>url.endsWith('draft?expected_revision=3'))).toHaveLength(2);
  });
});

import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api';
import ClubWelcome from './ClubWelcome';
import DepartureBoard from '../rides/DepartureBoard';

vi.mock('../../api',()=>({apiFetch:vi.fn()}));
function show(element) {
  return render(<MemoryRouter><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    {element}</QueryClientProvider></MemoryRouter>);
}
describe('Club departure and onboarding',()=>{
  it('shows the accepted assignment and the club meeting landmark after reloading a request',async()=>{
    const base='/rides/clubs/c/welcome'; let requested=false;
    apiFetch.mockImplementation(async (path,opts)=>{
      if(path===base) return {card:{landmark:'West gate'},rides:[{id:'ride',title:'Sunday'}],can_edit:false,linkable_rides:[]};
      if(path.endsWith('/requests/me') && opts.method==='PUT') {requested=true;return {};}
      return {can_request:!requested,can_accept:!requested,requests:requested?[{rider_id:'new',rider_name:'New rider',buddy_id:'guide',buddy_name:'Tara'}]:[]};
    });
    show(<ClubWelcome clubId="c" userId="new"/>);
    fireEvent.click(screen.getByRole('button',{name:'Open welcome card and buddies'}));
    fireEvent.click(await screen.findByRole('button',{name:'Request a first-ride buddy'}));
    expect(await screen.findByText('Tara')).toBeInTheDocument();
    expect(screen.getByText('Tara').parentElement).toHaveTextContent('Meet Tara at West gate.');
  });
  it('passes leadership and check-in evidence into a persistent follow-up',async()=>{
    const board='/rides/ride/departure-board';
    const members=[{user_id:'o',role:'OWNER',rsvp:'GOING',departure_confirmed:true},
      {user_id:'s',role:'SWEEP',rsvp:'LATE',departure_confirmed:false}];
    const tasks=[];
    apiFetch.mockImplementation(async (path,opts)=>{
      if(path.endsWith('/my-buddies')) return [];
      if(opts.method==='PUT') tasks.push({id:path.split('/').pop(),...JSON.parse(opts.body),resolved:false});
      return {members,follow_ups:[...tasks],checked_in:1,joining_later:1,awaiting_confirmation:0,can_assign:true,writable:true};
    });
    show(<DepartureBoard ride={{id:'ride',participants:[{user_id:'s',full_name:'Sam'}]}} userId="o" leader/>);
    fireEvent.click(screen.getByRole('button',{name:'Show departure details'}));
    expect(await screen.findByText('1 checked in · 1 joining later · 0 awaiting confirmation')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Follow up with'),{target:{value:'o'}});
    fireEvent.change(screen.getByLabelText('Assign to'),{target:{value:'s'}});
    fireEvent.change(screen.getByLabelText('Follow-up note'),{target:{value:'Confirm the gate'}});
    fireEvent.click(screen.getByRole('button',{name:'Assign follow-up'}));
    await waitFor(()=>expect(screen.getByText('Confirm the gate')).toBeInTheDocument());
    expect(tasks).toHaveLength(1);
    expect(apiFetch).toHaveBeenCalledWith(expect.stringMatching(new RegExp(board+'/follow-ups/')),expect.objectContaining({method:'PUT'}),0);
  });
});

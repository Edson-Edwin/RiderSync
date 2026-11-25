import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ClubWorkspace from './ClubWorkspace';
import { clubApi } from '../../clubApi';
import { RidesAPI } from '../../api';
import { useAccountRideDraft } from '../rides/AccountRideDraft';

vi.mock('../../clubApi', () => ({clubApi:Object.fromEntries(['get','discover','mine','membership','invite','moderate','frequency','series','create','createSeries','updateOccurrence','occurrenceDraft','polls','poll','createPoll','respondToPoll','confirmPoll'].map(name => [name,vi.fn()]))}));
vi.mock('../../api', () => ({RidesAPI:{listPage:vi.fn()}}));
vi.mock('../rides/AccountRideDraft', () => ({useAccountRideDraft:vi.fn()}));

const id = 'club-one', userId = 'rider-one';
const accepted = {user_id:'rider-two',display_name:'Asha',role:'MEMBER',status:'ACCEPTED'};
const request = {user_id:'applicant',display_name:'Shri',role:'MEMBER',status:'REQUESTED'};
const club = (status='ACCEPTED', role='MEMBER') => ({id,name:'Western Ghats',my_status:status,my_role:role,notification_frequency:'ALL',members:[accepted,request],notices:[]});
const instant = '2099-03-13T00:25:00Z';
const occurrence = {id:'day-one',number:1,scheduled_at:instant,status:'PLANNED',revision:4};
const plan = {id:'sunday',title:'Hill loop',occurrences:[occurrence]};
const dayDraft = {title:'Hill loop',scheduled_at:instant,departure_date:'2099-03-13',departure_time:'05:55',
  privacy:'PRIVATE',send_invites:false,waypoints:[{id:'a',name:'Station',latitude:12,longitude:77},{id:'b',name:'Ridge'}]};
const poll = {id:'weekend',title:'Breakfast ride',deadline:'2099-03-12T00:00:00Z',status:'OPEN'};
const pollDetail = {
  poll, departures:[instant,'2099-03-14T00:25:00Z'], routes:['Hill road','Coastal loop'],
  departure_votes:[3,1], route_votes:[3,1], responded:3, members:4, missing:[],
};
let editor;
function Planner() { const {search} = useLocation(); return <h1>Planner{search}</h1>; }
function load(actor=userId, route='/clubs/'+id) {
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  const signIn = vi.fn();
  const view = who => <QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}><Routes>
    <Route path="/clubs/:clubId?" element={<ClubWorkspace key={who || 'public'} userId={who} onSignIn={signIn} />} />
    <Route path="/rides" element={<Planner />} />
  </Routes></MemoryRouter></QueryClientProvider>;
  const mount = render(view(actor));
  return {client,signIn,account:who => mount.rerender(view(who))};
}
const click = label => fireEvent.click(screen.getByRole('button',{name:label}));
beforeEach(() => {
  vi.resetAllMocks();
  clubApi.discover.mockResolvedValue({clubs:[{id,name:'Western Ghats'}],has_more:false});
  clubApi.mine.mockResolvedValue({clubs:[],has_more:false});
  clubApi.get.mockResolvedValue(club());
  clubApi.series.mockResolvedValue([plan]);
  clubApi.occurrenceDraft.mockResolvedValue({draft:dayDraft});
  clubApi.polls.mockResolvedValue({polls:[poll], has_more:false});
  clubApi.poll.mockResolvedValue(pollDetail);
  editor = {load:vi.fn().mockResolvedValue(),snapshot:vi.fn().mockReturnValue({status:'saved',revision:6,draft:{title:'My Kerala trip'}}),replace:vi.fn().mockResolvedValue()};
  useAccountRideDraft.mockReturnValue(editor);
});
afterEach(cleanup);

it('lets guests discover by name without requesting any private club data',async () => {
  const ui=load(null,'/clubs');
  fireEvent.click(await screen.findByRole('link',{name:'Western Ghats'}));
  expect(screen.getByRole('heading',{name:'Western Ghats'})).toBeVisible();
  click('Sign in to request membership'); expect(ui.signIn).toHaveBeenCalledOnce();
  expect(clubApi.get).not.toHaveBeenCalled(); expect(clubApi.mine).not.toHaveBeenCalled(); expect(clubApi.series).not.toHaveBeenCalled();
  expect(clubApi.polls).not.toHaveBeenCalled();
});

it('lets an accepted rider record unavailability without sending hidden selections', async () => {
  load();
  fireEvent.click(await screen.findByRole('button',{name:'Show ride polls'}));
  fireEvent.click(await screen.findByRole('button',{name:'Breakfast ride'}));
  const slots = await screen.findAllByRole('checkbox');
  fireEvent.click(slots[0]);
  fireEvent.change(screen.getByLabelText('Preferred route'), {target:{value:'0'}});
  expect(screen.queryByRole('button',{name:'Confirm plan and invite riders'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Your response'), {target:{value:'UNAVAILABLE'}});
  const saved = {...pollDetail,responded:4,my_response:{decision:'UNAVAILABLE',available_departures:[],route_choice:null}};
  clubApi.respondToPoll.mockImplementation(async () => {
    clubApi.poll.mockResolvedValue(saved);
    return saved;
  });
  click('Save response');
  expect(await screen.findByText('Response saved.')).toBeVisible();
  expect(clubApi.respondToPoll).toHaveBeenCalledWith(id,poll.id,saved.my_response);
  expect(screen.getByLabelText('Your response')).toHaveValue('UNAVAILABLE');
  expect(screen.getByText('4 of 4 club members responded.')).toBeVisible();
});

it('lets an organizer confirm a different departure and route from the highest votes', async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  clubApi.poll.mockResolvedValue({...pollDetail,missing:[{id:'rider-two',display_name:'Asha'}]});
  RidesAPI.listPage.mockResolvedValue({data:[
    {id:'right',title:'Private coastal ride',creator_id:userId,privacy:'PRIVATE',scheduled_at:pollDetail.departures[1]},
    {id:'wrong',title:'Wrong departure',creator_id:userId,privacy:'PRIVATE',scheduled_at:instant},
    {id:'public',title:'Public coastal ride',creator_id:userId,privacy:'PUBLIC',scheduled_at:pollDetail.departures[1]},
  ],pageCount:1});
  load();
  fireEvent.click(await screen.findByRole('button',{name:'Show ride polls'}));
  fireEvent.click(await screen.findByRole('button',{name:'Breakfast ride'}));
  expect(await screen.findByText('Waiting for Asha.')).toBeVisible();
  expect(screen.getByText('Hill road · 3 votes')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Final departure'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Final route'),{target:{value:'1'}});
  await screen.findByRole('option',{name:'Private coastal ride'});
  expect(screen.queryByRole('option',{name:'Wrong departure'})).toBeNull();
  expect(screen.queryByRole('option',{name:'Public coastal ride'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Published private ride'),{target:{value:'right'}});
  const confirmed = {...pollDetail,poll:{...poll,status:'CONFIRMED'},chosen_departure:1,chosen_route:1,ride_id:'right'};
  clubApi.confirmPoll.mockImplementation(async () => {
    clubApi.poll.mockResolvedValue(confirmed);
    return confirmed;
  });
  click('Confirm plan and invite riders');
  expect(await screen.findByRole('heading',{name:'Confirmed plan'})).toBeVisible();
  expect(screen.getByRole('link',{name:'View confirmed ride'})).toHaveAttribute('href','/rides/right');
  expect(clubApi.confirmPoll).toHaveBeenCalledWith(id,poll.id,{departure_choice:1,route_choice:1,ride_id:'right'});
});

it('retries creation with the same request ID after a lost response', async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  clubApi.createPoll.mockRejectedValueOnce(Error('Connection lost')).mockResolvedValueOnce(pollDetail);
  load();
  fireEvent.click(await screen.findByRole('button',{name:'Show ride polls'}));
  fireEvent.click(await screen.findByRole('button',{name:'New ride poll'}));
  for (const [label,value] of [
    ['Poll title','Breakfast ride'], ['Voting deadline (India time)','2099-03-12T12:30'],
    ['Departure 1 (India time)','2099-03-13T06:30'], ['Departure 2 (India time)','2099-03-14T06:30'],
    ['Route 1','Hill road'], ['Route 2','Coastal loop'],
  ]) fireEvent.change(screen.getByLabelText(label), {target:{value}});
  click('Open voting');
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
  click('Open voting');
  await waitFor(() => expect(clubApi.createPoll).toHaveBeenCalledTimes(2));
  expect(clubApi.createPoll.mock.calls[0]).toEqual(clubApi.createPoll.mock.calls[1]);
});

it('shows the new account only its own club status while detail is loading',async () => {
  const ui=load(); await screen.findByText('Asha');
  let finish;
  clubApi.get.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  ui.account('another-account');
  expect(screen.queryByText('Asha')).toBeNull(); expect(screen.queryByText('Hill loop')).toBeNull();
  await waitFor(() => expect(finish).toEqual(expect.any(Function)));
  finish(club('NONE',null));
  await screen.findByRole('button',{name:'Request to join'});
  expect(screen.queryByText('Asha')).toBeNull();
});

it('keeps roster private until an invitation is accepted and hides pending applicants from members',async () => {
  clubApi.get.mockResolvedValue(club('INVITED',null)); clubApi.membership.mockResolvedValue(club());
  load(); await screen.findByRole('button',{name:'Decline invitation'});
  expect(screen.queryByText('Asha')).toBeNull(); expect(clubApi.series).not.toHaveBeenCalled();
  click('Accept invitation'); await screen.findByText('Asha');
  expect(clubApi.membership).toHaveBeenCalledWith(id,'accept'); expect(screen.queryByText('Shri')).toBeNull();
  expect(screen.queryByRole('button',{name:'New weekly plan'})).toBeNull();
});

it('submits and withdraws membership requests, keeping the roster hidden',async () => {
  clubApi.get.mockResolvedValue(club('NONE',null));
  clubApi.membership.mockResolvedValueOnce(club('REQUESTED',null)).mockResolvedValueOnce(club('NONE',null));
  load(); await screen.findByRole('button',{name:'Request to join'}); click('Request to join');
  await screen.findByRole('button',{name:'Withdraw request'}); click('Withdraw request');
  await screen.findByRole('button',{name:'Request to join'});
  expect(clubApi.membership.mock.calls).toEqual([[id,'request'],[id,'withdraw']]); expect(clubApi.series).not.toHaveBeenCalled();
});

it('lets organizers approve requests and invite an exact-case account but reserves role transfer for the owner',async () => {
  const org = club('ACCEPTED','ORGANIZER');
  clubApi.get.mockResolvedValue(org); clubApi.moderate.mockResolvedValue({...org,members:[accepted]}); clubApi.invite.mockResolvedValue(org);
  load(); await screen.findByRole('button',{name:'Approve Shri'}); click('Approve Shri');
  await screen.findByText('Join request approved.');
  expect(clubApi.moderate).toHaveBeenCalledWith(id,'applicant','approve');
  expect(screen.queryByRole('button',{name:'Offer ownership to Asha'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Rider account email'),{target:{value:'Rider+Pilots@Example.com'}});
  click('Invite rider'); await screen.findByText('Invitation saved for this account.');
  expect(clubApi.invite).toHaveBeenCalledWith(id,'Rider+Pilots@Example.com');
});

it('saves the chosen club frequency and explicitly confirms destructive sole-owner dissolution',async () => {
  const solo = {...club('ACCEPTED','OWNER'),members:[{...accepted,user_id:userId,role:'OWNER'}]};
  clubApi.get.mockResolvedValue(solo); clubApi.frequency.mockResolvedValue({...solo,notification_frequency:'MUTED'});
  clubApi.membership.mockResolvedValue(club('NONE',null));
  load(); await screen.findByRole('button',{name:'Dissolve club'});
  fireEvent.change(screen.getByLabelText('Notification frequency'),{target:{value:'MUTED'}});
  await screen.findByText('Notification preference saved.'); expect(clubApi.frequency).toHaveBeenCalledWith(id,'MUTED');
  click('Dissolve club'); expect(clubApi.membership).not.toHaveBeenCalled();
  click('Confirm change'); await screen.findByRole('heading',{name:'Riding clubs'});
  expect(clubApi.membership).toHaveBeenCalledWith(id,'dissolve');
});

it('limits weekly sources to owned rides and retries an unconfirmed creation with its original request ID',async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  RidesAPI.listPage.mockResolvedValue({data:[{id:'mine',title:'My loop',creator_id:userId},{id:'joined',title:'Other loop',creator_id:'other'}],pageCount:1});
  clubApi.createSeries.mockRejectedValueOnce(Error('Network lost')).mockResolvedValueOnce(plan);
  load(); await screen.findByRole('button',{name:'New weekly plan'}); click('New weekly plan');
  await screen.findByRole('option',{name:'My loop'}); expect(screen.queryByRole('option',{name:'Other loop'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Ride you own'),{target:{value:'mine'}});
  fireEvent.change(screen.getByLabelText('First departure (India time)'),{target:{value:'2099-03-13T05:55'}});
  click('Create weekly plan'); await screen.findByText('Network lost'); click('Create weekly plan');
  await screen.findByText('Weekly plan created.');
  const payload=clubApi.createSeries.mock.calls[0][1];
  expect(payload).toEqual({request_id:expect.any(String),first_departure:'2099-03-13T05:55:00+05:30',source_ride_id:'mine',weeks:4});
  expect(clubApi.createSeries.mock.calls[1]).toEqual([id,payload]);
});

it('confirms a one-week exception with its original revision, then permits a fresh skip',async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  const next={...plan,occurrences:[{...occurrence,revision:5}]};
  clubApi.updateOccurrence.mockImplementation(async () => { clubApi.series.mockResolvedValue([next]); return next; });
  load(); await screen.findByRole('button',{name:'Reschedule'}); click('Reschedule');
  fireEvent.change(screen.getByLabelText('New departure (India time)'),{target:{value:'2099-03-15T06:10'}});
  click('Confirm occurrence change');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(clubApi.updateOccurrence).toHaveBeenCalledWith(id,plan.id,occurrence.id,{expected_revision:4,status:'PLANNED',scheduled_at:'2099-03-15T06:10:00+05:30'});
  click('Skip'); click('Confirm occurrence change');
  await waitFor(() => expect(clubApi.updateOccurrence).toHaveBeenCalledWith(id,plan.id,occurrence.id,{expected_revision:5,status:'SKIPPED'}));
});

it('reviews and rechecks the occurrence before explicitly replacing the existing private account draft',async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  const newPoints=dayDraft.waypoints.map(point=>({...point,id:'new-'+point.id}));
  clubApi.occurrenceDraft.mockResolvedValueOnce({draft:dayDraft}).mockResolvedValueOnce({draft:{...dayDraft,waypoints:newPoints}});
  load(); await screen.findByRole('button',{name:'Copy to planner'}); click('Copy to planner');
  await screen.findByText(/My Kerala trip/); expect(editor.replace).not.toHaveBeenCalled();
  click('Replace existing draft and open planner'); await screen.findByText('Planner?draft=1');
  expect(clubApi.occurrenceDraft.mock.calls).toEqual([[id,plan.id,occurrence.id,4],[id,plan.id,occurrence.id,4]]);
  expect(editor.replace).toHaveBeenCalledWith(expect.objectContaining({privacy:'PRIVATE',send_invites:false,step:1,scheduled_at:instant,departure_time:new Date(instant).toTimeString().slice(0,5)}),6);
});

it.each(['unsaved','offline','publish-unknown'])('preserves a %s planner draft',async status => {
  editor.snapshot.mockReturnValue({status,revision:6,draft:dayDraft});
  clubApi.get.mockResolvedValue(club('ACCEPTED','ORGANIZER'));
  load(); await screen.findByRole('button',{name:'Copy to planner'}); click('Copy to planner');
  await screen.findByText(/resolve your pending draft/); expect(editor.replace).not.toHaveBeenCalled();
});

it('handles a concurrent occurrence skip without replacing the account draft',async () => {
  clubApi.get.mockResolvedValue(club('ACCEPTED','OWNER'));
  clubApi.occurrenceDraft.mockResolvedValueOnce({draft:dayDraft}).mockRejectedValueOnce(Object.assign(Error('Occurrence changed.'),{status:409}));
  load(); await screen.findByRole('button',{name:'Copy to planner'}); click('Copy to planner'); await screen.findByText(/My Kerala trip/);
  click('Replace existing draft and open planner'); await screen.findByText('Occurrence changed.');
  expect(editor.replace).not.toHaveBeenCalled(); expect(screen.queryByText('Planner?draft=1')).toBeNull();
});


it('keeps the owner in place after offering ownership and lets the owner withdraw the offer',async () => {
  const owner = club('ACCEPTED','OWNER');
  clubApi.get.mockResolvedValue(owner);
  clubApi.moderate.mockResolvedValue({...owner,transfer_pending:true,transfer_offered_to:accepted.user_id});
  clubApi.membership.mockResolvedValue(owner);
  load(); await screen.findByRole('button',{name:'Offer ownership to Asha'}); click('Offer ownership to Asha');
  expect(clubApi.moderate).not.toHaveBeenCalled(); click('Confirm change');
  await screen.findByRole('heading',{name:'Pending ownership offer'});
  expect(screen.getByText('Your role · Owner')).toBeVisible();
  expect(screen.getByRole('button',{name:'Offer ownership to Asha'})).toBeDisabled();
  click('Cancel ownership offer'); await screen.findByText('Ownership offer cancelled.');
  expect(clubApi.membership).toHaveBeenCalledWith(id,'cancel-transfer');
});

it.each(['accept','decline'])('requires the offered member to %s ownership',async action => {
  const offer = {...club(),my_ownership_offer:true};
  clubApi.get.mockResolvedValue(offer); clubApi.membership.mockResolvedValue(club('ACCEPTED',action==='accept'?'OWNER':'MEMBER'));
  load(); await screen.findByRole('heading',{name:'Club ownership offer'});
  if (action === 'accept') {
    click('Accept ownership'); await waitFor(() => expect(screen.getByText(/current owner will become an organizer/)).toBeVisible());
    expect(clubApi.membership).not.toHaveBeenCalled(); click('Confirm change');
    await screen.findByText('You are now the club owner.');
  } else { click('Decline ownership'); await screen.findByText('Ownership offer declined.'); }
  expect(clubApi.membership).toHaveBeenCalledWith(id,action+'-transfer');
  expect(screen.queryByRole('heading',{name:'Club ownership offer'})).toBeNull();
});

it('lets a membership delegate review requests and keeps officer-only controls out of the workspace', async () => {
  const delegate = {...club(), my_duties: ['MEMBERSHIP']};
  clubApi.get.mockResolvedValue({...delegate, members:[...delegate.members, {...accepted,user_id:'invited',status:'INVITED',display_name:'Hidden invite'}]});
  clubApi.moderate.mockResolvedValue({...delegate,members:[accepted]});
  load();
  const button = await screen.findByRole('button', {name:'Approve Shri'});
  expect(screen.queryByText('Hidden invite')).toBeNull();
  expect(screen.queryByRole('button', {name:'Invite rider'})).toBeNull();
  expect(screen.queryByRole('button', {name:'Remove Asha'})).toBeNull();
  expect(screen.queryByRole('button', {name:'Promote Asha'})).toBeNull();
  fireEvent.click(button);
  expect(await screen.findByText('Join request approved.')).toBeVisible();
  expect(clubApi.moderate).toHaveBeenCalledWith(id,'applicant','approve');
});

it('exposes club tools to accepted members and removes them after switching to a pending account', async () => {
  const view = load();
  await screen.findByRole('button',{name:'Open welcome card and buddies'});
  const headings=['Club duties and volunteers','Club route library','Private incident reporting','Club ledger'];
  for (const name of headings) expect(screen.getByText(name).closest('details').open).toBe(false);
  clubApi.get.mockResolvedValue(club('REQUESTED',null));
  view.account('applicant');
  await screen.findByRole('button',{name:'Withdraw request'});
  for (const name of headings) expect(screen.queryByText(name)).toBeNull();
});

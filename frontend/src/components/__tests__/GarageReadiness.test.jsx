import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiFetch, MotorcycleAPI } from '../../api';
import GarageView from '../GarageView';
import RideDetailsPane from '../rides/RideDetailsPane';
import { notificationPath } from '../notifications/notificationApi';
import { historyPayload, reminderPayload } from '../garage/readinessApi';

vi.mock('../../api', async original => ({...await original(), apiFetch:vi.fn(), MotorcycleAPI:{list:vi.fn()},
  TrackingAPI:{createWebSocket:()=>({close(){}})}}));
vi.mock('../../context/LiveTrackingContext',()=>({useLiveTracking:()=>({isTracking:false})}));
const id='8caed970-9e0f-4667-a906-0530cadb437a';
const base='/users/me/motorcycles/'+id+'/maintenance';
const own='/rides/ride-1/bike-choice';
const bike={id,make:'Honda',model:'CB350',license_plate:'private registration',owner_name:'RC holder',year:2024};
const rider={id:'rider',full_name:'Maya'};
let maintenance, choice, shared, handleWrite;
const writes=()=>apiFetch.mock.calls.filter(([,opts])=>opts.method);
async function click(name,scope=screen) { await userEvent.click(await scope.findByRole('button',{name})); }
function show(ui, path='/') {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></QueryClientProvider>);
}
function GarageRoute() {
  const {bikeId}=useParams();
  return <GarageView userId={rider.id} initialBikeId={bikeId} />;
}
function showGarage(bikeId=id) {
  return show(<Routes><Route path="/garage/:bikeId" element={<GarageRoute />} /></Routes>,'/garage/'+bikeId);
}
function showRide(member=true) {
  return show(<RideDetailsPane user={rider} selectedRide={{id:'ride-1',creator_id:'other',privacy:'PUBLIC',title:'Breakfast',
    status:'PLANNED',participants:member?[{user_id:rider.id,full_name:'Maya',status:'ACCEPTED'}]:[]}} />);
}
beforeEach(()=>{
  vi.clearAllMocks();
  MotorcycleAPI.list.mockResolvedValue([bike]);
  maintenance={today:'2030-07-18',time_zone:'Asia/Kolkata',odometer_km:3400,odometer_date:'2030-07-12',
    history:[],reminders:[],history_has_more:false,reminders_have_more:false};
  choice={kind:'NOT_DECIDED',revision:'rev-1',share_with_ride:false,garage_bike_id:null,make:null,model:null};
  shared=[];handleWrite=()=>{};
  apiFetch.mockImplementation(async (path,opts)=>{
    if(opts.method) return handleWrite(path,opts);
    if(path.startsWith(base+'?')) return structuredClone(maintenance);
    if(path===own) return {...choice};
    if(path.includes('/shared-bikes?')) return {items:shared,has_more:false};
    if(path==='/users/me/motorcycles') return [bike];
    throw new Error('Unrecognized route');
  });
});

it('opens an owner notification at its motorcycle and saves zero-km history and confirms removal of a misentered reading',async()=>{
  expect(notificationPath({kind:'GARAGE_SERVICE_DUE',object_type:'motorcycle',object_id:id})).toBe('/garage/'+id);
  expect(notificationPath({kind:'GARAGE_SERVICE_DUE',object_type:'motorcycle',object_id:'../users'})).toBeNull();
  maintenance.odometer_km=null;maintenance.odometer_date=null;
  handleWrite=(path,opts)=>{maintenance.history=[{id:path.split('/').pop(),...JSON.parse(opts.body)}];};
  showGarage();await click('Add garage record');
  expect(screen.getByLabelText('Record date')).toHaveValue('2030-07-18');
  fireEvent.change(screen.getByLabelText('Odometer (km)'),{target:{value:'0'}});
  await click('Review record');
  expect(writes()).toHaveLength(0);
  await click('Save record',within(await screen.findByRole('dialog')));
  expect(await screen.findByText('Garage record saved.')).toBeTruthy();
  const [[path,opts]]=writes();
  expect(path).toMatch(/\/maintenance\/history\/[\w-]{36}$/);
  expect(JSON.parse(opts.body)).toEqual({kind:'ODOMETER',recorded_on:'2030-07-18',odometer_km:0,note:null});
  handleWrite=()=>{maintenance.history=[];};
  await click('Remove odometer record');await click('Cancel',within(await screen.findByRole('dialog')));
  expect(writes()).toHaveLength(1);
  await click('Remove odometer record');await click('Confirm record removal',within(await screen.findByRole('dialog')));
  expect(await screen.findByText('Garage record removed.')).toBeTruthy();
  expect(writes()[1][0]).toBe(path);expect(writes()[1][1].method).toBe('DELETE');
});

it('retains the same creation ID after a lost response and discloses an immediately due threshold',async()=>{
  let calls=0;
  handleWrite=(path,opts)=>{
    if(++calls===1) throw new Error('Response lost');
    maintenance.reminders=[{...JSON.parse(opts.body),id:'reminder-1',status:'DUE'}];
  };
  showGarage();await click('Set a reminder');
  fireEvent.change(screen.getByLabelText('Reminder label'),{target:{value:'Chain service'}});
  fireEvent.change(screen.getByLabelText('Due at odometer (km)'),{target:{value:'3400'}});
  await click('Review reminder');const d=within(await screen.findByRole('dialog'));
  expect(d.getByText('This reminder is already due.')).toBeTruthy();
  await click('Save reminder',d);expect(await d.findByRole('alert')).toHaveTextContent('Response lost');
  await click('Save reminder',d);
  expect(await screen.findByText('Reminder saved.')).toBeTruthy();
  expect(writes()[0][0]).toBe(writes()[1][0]);expect(writes()[0][1].body).toBe(writes()[1][1].body);
  await click('Dismiss Chain service');
  await click('Cancel',within(await screen.findByRole('dialog')));
  expect(writes()).toHaveLength(2);
  handleWrite=()=>{maintenance.reminders[0].status='DISMISSED';};
  await click('Dismiss Chain service');await click('Confirm dismissal',within(await screen.findByRole('dialog')));
  expect(await screen.findByText('Reminder dismissed.')).toBeTruthy();
  expect(writes()[2][0]).toBe(base+'/reminders/reminder-1');expect(writes()[2][1].method).toBe('DELETE');
});

it('never fetches a private maintenance record for a motorcycle missing from the current account',async()=>{
  showGarage('not-owned');
  expect(await screen.findByText('This motorcycle is unavailable in your garage.')).toBeTruthy();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('lets a member choose a borrowed or rental bike without consulting a garage and shares only on explicit opt-in',async()=>{
  handleWrite=(_path,opts)=>{choice={...JSON.parse(opts.body),revision:'rev-'+(writes().length+1)};};
  showRide();await click('Manage ride bike choice');
  await userEvent.selectOptions(await screen.findByLabelText('Bike for this ride'),'BORROWED');
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  await click('Review bike choice');await click('Save ride choice',within(await screen.findByRole('dialog')));
  expect(await screen.findByText('Ride bike choice saved.')).toBeTruthy();
  expect(JSON.parse(writes()[0][1].body)).toEqual({kind:'BORROWED',expected_revision:'rev-1',share_with_ride:false});
  await userEvent.selectOptions(screen.getByLabelText('Bike for this ride'),'RENTED');
  fireEvent.change(screen.getByLabelText('Make (optional)'),{target:{value:'Honda'}});
  fireEvent.change(screen.getByLabelText('Model (optional)'),{target:{value:'CB350'}});
  await userEvent.click(screen.getByRole('checkbox'));
  await click('Review bike choice');
  const d=within(await screen.findByRole('dialog'));expect(d.getByText(/will see Honda CB350/)).toBeTruthy();
  await click('Save ride choice',d);
  await waitFor(()=>expect(writes()).toHaveLength(2));
  expect(JSON.parse(writes()[1][1].body)).toEqual({kind:'RENTED',make:'Honda',model:'CB350',expected_revision:'rev-2',share_with_ride:true});
  expect(apiFetch.mock.calls.some(([p])=>p.startsWith('/users/'))).toBe(false);
});

it('projects only make and model to members and binds a garage choice by ID to the reviewed revision',async()=>{
  shared=[{user_id:rider.id,make:'RE',model:'Himalayan',license_plate:'private registration',owner_name:'RC holder'}];
  showRide();await click('Manage ride bike choice');
  expect(await screen.findByText('Maya · RE Himalayan')).toBeTruthy();
  await userEvent.selectOptions(await screen.findByLabelText('Bike for this ride'),'GARAGE');
  await userEvent.selectOptions(screen.getByLabelText('Garage motorcycle'), (await screen.findByRole('option',{name:/Honda CB350/})).value);
  await userEvent.click(screen.getByRole('checkbox'));await click('Review bike choice');
  handleWrite=()=>{choice={...choice,kind:'NOT_DECIDED',revision:'rev-2'};throw Object.assign(new Error('stale'),{status:409});};
  await click('Save ride choice',within(await screen.findByRole('dialog')));
  expect(await screen.findByText(/Review the current selection/)).toBeTruthy();
  expect(JSON.parse(writes()[0][1].body)).toEqual({kind:'GARAGE',garage_bike_id:id,share_with_ride:true,expected_revision:'rev-1'});
  expect(screen.queryByText(/private registration|RC holder/)).toBeNull();
});

it('keeps garage and shared bike queries off the public ride preview and validates service and document inputs',()=>{
  showRide(false);expect(screen.queryByRole('button',{name:'Manage ride bike choice'})).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
  expect(()=>historyPayload({kind:'SERVICE',km:'0',note:'',date:'2030-07-18'},'2030-07-18')).toThrow('Describe');
  expect(()=>historyPayload({kind:'ODOMETER',km:'1.2',note:'',date:'2030-07-18'},'2030-07-18')).toThrow('whole');
  expect(()=>reminderPayload({kind:'DOCUMENT_EXPIRY',label:'Insurance',km:'2000',date:''})).toThrow('expiry date');
  expect(reminderPayload({kind:'DOCUMENT_EXPIRY',label:'Insurance',km:'2000',date:'2030-12-01'}).due_km).toBeNull();
});

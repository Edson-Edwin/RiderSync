import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import EventOps,{MyStaffEvents,MyEventPass} from './EventOps';
import {opsApi} from './opsApi';
vi.mock('./opsApi',()=>({opsApi:Object.fromEntries(['role','mine','staff','guests','pass','checkIn','accept','invite','revoke','guestAction','exportPage'].map(name=>[name,vi.fn()]))}));
const userId='12345678-0000-4010-9990-000000000001', guest='12345678-0000-4010-9990-000000000002';
const code='RS1-12345678-0000-4010-9990-000000000003';
const empty={guests:[],has_more:false};
const click=name=>fireEvent.click(screen.getByRole('button',{name}));
function open(path='/events/event-one/ops') {
  const client=new QueryClient({defaultOptions:{queries:{gcTime:0,retry:false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/my-event-staff" element={<MyStaffEvents userId={userId} />} />
    <Route path="/events/:id/ops" element={<EventOps userId={userId}/>} />
    <Route path="/events/:id/pass" element={<MyEventPass userId={userId}/>} />
  </Routes></MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{
  vi.resetAllMocks();sessionStorage.clear();
  opsApi.role.mockResolvedValue({role:'CHECK_IN'});opsApi.guests.mockResolvedValue(empty);opsApi.staff.mockResolvedValue({staff:[],has_more:false});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
it('gives gate volunteers admission only and reuses the uncertain check-in attempt',async()=>{
  opsApi.checkIn.mockRejectedValueOnce(Error('timeout')).mockResolvedValueOnce({status:'ADMITTED'}).mockResolvedValueOnce({status:'ALREADY_ADMITTED'});
  open();await screen.findByRole('heading',{name:'Gate check-in'});
  expect(opsApi.guests).not.toHaveBeenCalled();expect(opsApi.staff).not.toHaveBeenCalled();expect(opsApi.pass).not.toHaveBeenCalled();
  const field=screen.getByLabelText('Guest pass code');
  fireEvent.change(field,{target:{value:code}});click('Confirm check-in');
  await screen.findByText(/Admission unconfirmed/);click('Confirm check-in');
  await screen.findByText('Admission confirmed.');
  const calls=opsApi.checkIn.mock.calls;
  expect(calls[0][1]).toBe(code);expect(calls[0][2]).toEqual(calls[1][2]);
  expect(Object.keys(sessionStorage).join('')).not.toContain(code);
  fireEvent.change(field,{target:{value:code}});click('Confirm check-in');
  await screen.findByText(/Already admitted/);
  expect(opsApi.checkIn.mock.calls[2][2]).not.toBe(calls[1][2]);
});
it('rejects malformed input and does not admit, queue, or post a check-in while offline',async()=>{
  open();await screen.findByLabelText('Guest pass code');
  fireEvent.change(screen.getByLabelText('Guest pass code'),{target:{value:'wrong'}});click('Confirm check-in');
  expect(screen.getByText(/complete RS1/)).toBeVisible();
  vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  fireEvent.change(screen.getByLabelText('Guest pass code'),{target:{value:code}});click('Confirm check-in');
  expect(screen.getByText(/requires an online connection/)).toBeVisible();expect(opsApi.checkIn).not.toHaveBeenCalled();
});
it('shows a QR and equivalent manual code only after the attendee requests the pass',async()=>{
  opsApi.pass.mockResolvedValue({code,guest_ref:'G-01AB-23CD-4567'});
  open('/events/event-one/pass');expect(opsApi.pass).not.toHaveBeenCalled();click('Show my pass');
  expect(await screen.findByText(code)).toBeVisible();expect(screen.getByTitle('Event entry pass')).toBeInTheDocument();
  click('Hide pass');expect(screen.queryByText(code)).toBeNull();expect(screen.queryByTitle('Event entry pass')).toBeNull();
});
it('reads a QR locally, stops the camera, and waits for the operator to confirm',async()=>{
  const stream=new window.MediaStream(), stop=vi.fn();
  Object.defineProperty(stream,'getTracks',{value:()=>[{stop}]});
  const getUserMedia=vi.fn().mockResolvedValue(stream), detect=vi.fn().mockResolvedValue([{rawValue:code}]);
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
  const oldDetector=window.BarcodeDetector, oldDevices=Object.getOwnPropertyDescriptor(navigator,'mediaDevices');
  window.BarcodeDetector=class {detect=detect;};
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia}});
  try {
    open();await screen.findByRole('button',{name:'Scan with camera'});expect(getUserMedia).not.toHaveBeenCalled();
    click('Scan with camera');await screen.findByText(/Scanned. Confirm check-in/);
    expect(screen.getByLabelText('Guest pass code')).toHaveValue(code);
    expect(detect).toHaveBeenCalledWith(expect.any(HTMLVideoElement));
    expect(stop).toHaveBeenCalled();expect(opsApi.checkIn).not.toHaveBeenCalled();
  } finally {
    if(oldDetector)window.BarcodeDetector=oldDetector;else delete window.BarcodeDetector;
    if(oldDevices)Object.defineProperty(navigator,'mediaDevices',oldDevices);else delete navigator.mediaDevices;
  }
});
it('reviews the assigned role from a private event invitation before accepting, then fetches only authorized data',async()=>{
  opsApi.mine.mockResolvedValue({events:[{event_id:'event-one',title:'Private club meet',role:'COHOST',accepted:false}],has_more:false});
  opsApi.role.mockResolvedValue({role:'INVITED',invited_role:'COHOST'});
  opsApi.accept.mockImplementation(async()=>opsApi.role.mockResolvedValue({role:'COHOST'}));
  open('/my-event-staff');fireEvent.click(await screen.findByRole('link',{name:'Private club meet'}));
  const accept=await screen.findByRole('button',{name:'Accept Co-host invitation'});
  expect(opsApi.guests).not.toHaveBeenCalled();fireEvent.click(accept);expect(opsApi.accept).not.toHaveBeenCalled();
  click('Confirm change');await screen.findByRole('heading',{name:'Guest register'});
  expect(opsApi.accept).toHaveBeenCalledWith('event-one','COHOST');expect(opsApi.staff).not.toHaveBeenCalled();
  expect(screen.queryByRole('button',{name:/Export guest/})).toBeNull();
});
it('shows co-hosts only valid guest actions and uses server confirmation for admission and capacity',async()=>{
  opsApi.role.mockResolvedValue({role:'COHOST'});
  opsApi.guests.mockResolvedValue({guests:[{user_id:guest,guest_ref:'G-01AB-23CD-4567',status:'WAITLISTED',checked_in:false},{user_id:userId,guest_ref:'G-ABCD-0123-4567',status:'GOING',checked_in:true}],has_more:false});
  opsApi.guestAction.mockRejectedValue(Error('No seats available.'));
  open();await screen.findByRole('button',{name:'Approve guest'});
  expect(screen.getAllByRole('button',{name:'Cancel guest registration'})).toHaveLength(1);
  click('Approve guest');expect(opsApi.guestAction).not.toHaveBeenCalled();click('Confirm change');
  await screen.findByText('No seats available.');expect(opsApi.guestAction).toHaveBeenCalledWith('event-one',guest,'approve');
});
it('downloads a complete owner-only CSV using the export endpoint on explicit request',async()=>{
  opsApi.role.mockResolvedValue({role:'OWNER'});
  opsApi.exportPage.mockResolvedValueOnce({guests:[{guest_ref:'G-ABCD-0123-4567',status:'GOING',checked_in:true}],has_more:true})
    .mockResolvedValueOnce({guests:[{guest_ref:'G-01AB-23CD-4567',status:'WAITLISTED',checked_in:false}],has_more:false});
  const trigger=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  const create=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test-export');
  open();await screen.findByRole('button',{name:'Export guest register (CSV)'});expect(opsApi.exportPage).not.toHaveBeenCalled();
  click('Export guest register (CSV)');await waitFor(()=>expect(trigger).toHaveBeenCalledOnce());
  expect(opsApi.exportPage.mock.calls.map(args=>args[1])).toEqual([0,1]);
  expect(await create.mock.calls[0][0].text()).toContain('G-01AB-23CD-4567,WAITLISTED,false');
});


it('lets a waiting guest identify their registration without issuing admission',async()=>{
  opsApi.role.mockResolvedValue({role:'NONE',guest_ref:'G-01AB-23CD-4567'});
  open();await screen.findByText('G-01AB-23CD-4567');
  expect(opsApi.pass).not.toHaveBeenCalled();expect(opsApi.checkIn).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading',{name:'Gate check-in'})).toBeNull();
});
it('requires organizer confirmation for staff changes and refreshes the accepted state',async()=>{
  opsApi.role.mockResolvedValue({role:'OWNER'});
  opsApi.invite.mockImplementation(async()=>opsApi.staff.mockResolvedValue({staff:[{user_id:guest,role:'CHECK_IN',accepted:false}],has_more:false}));
  opsApi.revoke.mockImplementation(async()=>opsApi.staff.mockResolvedValue({staff:[],has_more:false}));
  open();await screen.findByLabelText('Rider account ID');fireEvent.change(screen.getByLabelText('Rider account ID'),{target:{value:guest}});
  click('Invite staff');expect(opsApi.invite).not.toHaveBeenCalled();click('Confirm change');
  await screen.findByRole('button',{name:'Revoke access'});expect(opsApi.invite).toHaveBeenCalledWith('event-one',guest,'CHECK_IN');
  click('Revoke access');expect(opsApi.revoke).not.toHaveBeenCalled();click('Confirm change');
  await screen.findByText('No staff invitations on this page.');expect(opsApi.revoke).toHaveBeenCalledWith('event-one',guest);
});

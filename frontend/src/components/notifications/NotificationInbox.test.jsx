import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {apiFetch} from '../../api';
import {createApiRouter} from '../../apiRouting';
import {notificationPath} from './notificationApi';
import NotificationInbox from './NotificationInbox';

vi.mock('../../api',()=>({apiFetch:vi.fn()}));
const ride='da723af8-b960-4ff4-aa7d-b87b76c986f3';
const prefs={operational_email:false,time_zone:'Asia/Kolkata',reminder_minutes:0};
function notice(kind='RIDE_INVITED',status='ACCEPTED'){
  return {id:'one',kind,title:'Ride invitation',object_type:'ride',object_id:ride,created_at:'2030-02-17T01:00:00Z',email_status:status};
}
function show(){
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter><NotificationInbox userId="rider"/></MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{
  vi.clearAllMocks();
  apiFetch.mockImplementation(async(path,options)=>{
    if(path.endsWith('/matrix')) return {items:[{kind:'RIDE_INVITED',title:'Invitation to a ride',object_type:'ride'}]};
    if(path.endsWith('/preferences')) return options.method==='POST'?JSON.parse(options.body):prefs;
    if(path.endsWith('page=1'))return {items:[{...notice('RIDE_CONFIRMED','BOUNCED'),title:'Earlier ride'}],has_more:false};
    return {items:[notice()],has_more:true};
  });
});
afterEach(cleanup);

describe('signed-in notification inbox',()=>{
  it('pages through history, distinguishes provider acceptance from delivery and opens the affected private invitation',async()=>{
    show();
    expect(await screen.findByText('Email accepted by provider')).toBeVisible();
    expect(screen.getByRole('link',{name:'Open ride'})).toHaveAttribute('href','/rides?invitation='+ride);
    fireEvent.click(screen.getByRole('button',{name:'Next'}));
    expect(await screen.findByText('Email bounced')).toBeVisible();
    expect(screen.getByRole('link',{name:'Open ride'})).toHaveAttribute('href','/rides/'+ride);
    expect(screen.getByRole('button',{name:'Next'})).toBeDisabled();
  });
  it('submits explicitly reviewed operational email, timezone and reminder settings',async()=>{
    show();
    fireEvent.click(await screen.findByLabelText('Email me operational updates'));
    fireEvent.change(screen.getByLabelText('Time zone'),{target:{value:'Europe/London'}});
    fireEvent.change(screen.getByLabelText('Upcoming trip reminders'),{target:{value:'60'}});
    expect(apiFetch.mock.calls.some(([,options])=>options.method==='POST')).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Save preferences'}));
    expect(await screen.findByText('Notification preferences saved.')).toBeVisible();
    expect(apiFetch).toHaveBeenCalledWith('/notifications/me/preferences',{method:'POST',body:JSON.stringify({operational_email:true,time_zone:'Europe/London',reminder_minutes:60}),signal:expect.any(AbortSignal)},0);
    fireEvent.click(screen.getByText('Which updates will I receive?'));
    expect(await screen.findByText('Invitation to a ride')).toBeVisible();
  });
  it('validates the zone and keeps unsaved preferences when connectivity fails',async()=>{
    show();
    const zone=await screen.findByLabelText('Time zone');
    fireEvent.change(zone,{target:{value:'Rider/Unknown'}});
    fireEvent.click(screen.getByRole('button',{name:'Save preferences'}));
    await waitFor(()=>expect(screen.getByText('Enter a time zone such as Asia/Kolkata.')).toBeVisible());
    expect(apiFetch.mock.calls.some(([,options])=>options.method==='POST')).toBe(false);
    apiFetch.mockRejectedValueOnce(Error('offline'));
    fireEvent.change(zone,{target:{value:'UTC'}});
    fireEvent.click(screen.getByRole('button',{name:'Save preferences'}));
    expect(await screen.findByText(/Could not confirm your changes/)).toBeVisible();
    expect(zone).toHaveValue('UTC');
  });
  it('allows only known object types with UUIDs, routes to auth in a split deployment',()=>{
    for(const type of ['event','booking','ride']) expect(notificationPath({object_id:ride,object_type:type})).toMatch(/^\/(events|rent\/bookings|rides)\//);
    expect(notificationPath({object_id:'//untrusted.example',object_type:'event'})).toBeNull();
    expect(notificationPath({object_id:ride,object_type:'constructor'})).toBeNull();
    expect(createApiRouter({VITE_AUTH_API_URL:'https://auth.example'})('/notifications/me?page=0').url).toBe('https://auth.example/api/v1/notifications/me?page=0');
  });
});

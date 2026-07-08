import {apiFetch} from '../../../api';

const base = id => '/events/' + encodeURIComponent(id) + '/ops';
const get = (path,signal) => apiFetch(path,{signal},0);
const write = (path,method,body,signal) => apiFetch(path,{method,signal,...(body?{body:JSON.stringify(body)}:{})},0);
export const opsApi = {
  mine:(page,signal)=>get('/events/me/staff?page='+page,signal),
  role:(id,signal)=>get(base(id)+'/me',signal),
  guests:(id,page,signal)=>get(base(id)+'/guests?page='+page,signal),
  exportPage:(id,page,signal)=>get(base(id)+'/export?page='+page,signal),
  guestAction:(id,rider,action)=>write(base(id)+'/guests/'+encodeURIComponent(rider)+'/'+action,'POST'),
  staff:(id,page,signal)=>get(base(id)+'/staff?page='+page,signal),
  invite:(id,rider,role)=>write(base(id)+'/staff/'+encodeURIComponent(rider),'PUT',{role}),
  revoke:(id,rider)=>write(base(id)+'/staff/'+encodeURIComponent(rider),'DELETE'),
  accept:(id,role)=>write(base(id)+'/accept','POST',{role}),
  pass:(id,signal)=>get(base(id)+'/pass',signal),
  checkIn:(id,code,attempt,signal)=>write(base(id)+'/check-in','POST',{code,attempt_id:attempt},signal),
};

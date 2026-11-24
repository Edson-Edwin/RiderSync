import React,{useCallback,useEffect,useRef,useState} from 'react';
import {v4 as uuid} from 'uuid';
import {QRCodeSVG} from 'qrcode.react';
import {createApiRouter} from '../../../apiRouting';
import {readBrowserStorage,writeBrowserStorage} from '../../../lib/browserStorage';
import {opsApi} from './opsApi';

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const validPass = value => typeof value==='string' && new RegExp('^RS1-'+uuidPattern+'$','i').test(value);

export function EventPass({eventId}) {
  const [code,setCode]=useState(''),[guestRef,setGuestRef]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef(null);
  const hide=useCallback(()=>{request.current?.abort();request.current=null;setCode('');setGuestRef('');setError('');setBusy(false);},[]);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)hide();};
    document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',hide);
    return ()=>{request.current?.abort();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',hide);};
  },[hide]);
  async function show() {
    if(request.current) return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');
    try {
      const result=await opsApi.pass(eventId,controller.signal);
      if(controller.signal.aborted) return;
      if(!validPass(result?.code)) throw Error();
      setCode(result.code);setGuestRef(result.guest_ref || '');
    } catch {if(!controller.signal.aborted)setError('Your free-event pass is unavailable. Check your registration and connection.');}
    finally {if(request.current===controller){request.current=null;setBusy(false);}}
  }
  return <section><h2>My entry pass</h2>{code ? <><QRCodeSVG value={code} size={200} title="Event entry pass" />
    {guestRef && <p>Guest reference <strong>{guestRef}</strong></p>}<p>Manual code <code>{code}</code></p><button onClick={hide}>Hide pass</button></> :
    <button disabled={busy} onClick={show}>{busy?'Loading pass…':'Show my pass'}</button>}
    {error && <p role="alert">{error}</p>}</section>;
}

function CameraScanner({onRead,onClose}) {
  const video=useRef(null),[error,setError]=useState('');
  useEffect(()=>{
    let active=true,stream,timer;
    const stop=()=>{active=false;clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());if(video.current)video.current.srcObject=null;};
    const hidden=()=>{if(document.hidden){stop();onClose();}};
    async function capture() {
      try {
        const formats=await window.BarcodeDetector.getSupportedFormats?.();
        if(formats && !formats.includes('qr_code'))throw Error();
        if(!active)return;
        const detector=new window.BarcodeDetector({formats:['qr_code']});
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if(!active){stop();return;}
        video.current.srcObject=stream;await video.current.play();
        const scan=async()=>{
          if(!active)return;
          try {
            const codes=await detector.detect(video.current);
            if(!active)return;
            const match=codes.find(item=>validPass(item.rawValue));
            if(match){stop();onRead(match.rawValue);return;}
            timer=setTimeout(scan,250);
          } catch {if(active){stop();setError('Camera scanning stopped. Enter the pass code manually.');}}
        };
        if(active)timer=setTimeout(scan,0);
      } catch {if(active){stop();setError('Camera unavailable. Enter the pass code manually.');}}
    }
    void capture();document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',stop);
    return ()=>{stop();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',stop);};
  },[onClose,onRead]);
  return <section aria-label="Camera scanner"><video ref={video} muted playsInline style={{width:'min(100%,24rem)'}} />
    {error && <p role="alert">{error}</p>}<button onClick={onClose}>Close camera</button></section>;
}

const eventApiOrigin=()=>new URL(createApiRouter(import.meta.env)('/events').url,window.location.origin).href;
async function attemptKey(eventId,userId,code) {
  if(!globalThis.crypto?.subtle) return null;
  try {
    const bytes=new TextEncoder().encode(code.toLowerCase());
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
    return ['ridersync-event-admission',eventApiOrigin(),userId,eventId,hash].join(':');
  } catch {return null;} // A browser without Web Crypto can still retry the same attempt while the gate is open.
}
export function EventGate({eventId,userId}) {
  const [input,setInput]=useState(''),[camera,setCamera]=useState(false),[busy,setBusy]=useState(false);
  const [status,setStatus]=useState(''),[error,setError]=useState('');
  const session=useRef(new Map()),request=useRef(null);
  const close=useCallback(()=>setCamera(false),[]);
  const read=useCallback(value=>{setInput(value);setCamera(false);setStatus('Scanned. Confirm check-in to admit this guest.');setError('');},[]);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden){setInput('');setStatus('');setError('');setCamera(false);request.current?.abort();}};
    document.addEventListener('visibilitychange',hidden);return ()=>{request.current?.abort();document.removeEventListener('visibilitychange',hidden);};
  },[]);
  async function admit(e) {
    e.preventDefault();if(request.current)return;
    const raw=input.trim();setError('');setStatus('');setCamera(false);
    if(!validPass(raw)){setError('Enter the complete RS1 pass code from this event.');return;}
    if(navigator.onLine===false){setError('Check-in requires an online connection. Reconnect and retry this pass.');return;}
    const code='RS1-'+raw.slice(4).toLowerCase(),controller=new AbortController();
    request.current=controller;setBusy(true);
    let key;
    try {
      key=await attemptKey(eventId,userId,code);
      if(controller.signal.aborted)return;
      const previous=key && readBrowserStorage('sessionStorage',key);
      const attempt=previous || session.current.get(code) || uuid();
      session.current.set(code,attempt);
      if(key)writeBrowserStorage('sessionStorage',key,attempt);
      const result=await opsApi.checkIn(eventId,code,attempt,controller.signal);
      if(controller.signal.aborted)return;
      if(!['ADMITTED','ALREADY_ADMITTED'].includes(result?.status)) throw Error();
      session.current.delete(code);
      if(key)writeBrowserStorage('sessionStorage',key,null);
      setInput('');setStatus(result.status==='ADMITTED' ? 'Admission confirmed.' : 'Already admitted. This pass has already been used.');
    } catch(err) {
      if(controller.signal.aborted)return;
      if([400,401,403,404,409,410,422].includes(err.status)){
        session.current.delete(code);if(key)writeBrowserStorage('sessionStorage',key,null);
        setError('Check-in declined. Verify the event, registration, pass and your gate access.');
      } else setError('Admission unconfirmed. Keep the guest at the gate and retry the same pass.');
    } finally {if(request.current===controller){request.current=null;setBusy(false);}}
  }
  const supported=typeof window.BarcodeDetector==='function' && Boolean(navigator.mediaDevices?.getUserMedia);
  return <section><h2>Gate check-in</h2><p>Scan a guest’s QR or enter their code, then wait for the online admission result.</p>
    {!camera && supported && <button disabled={busy} onClick={()=>setCamera(true)}>Scan with camera</button>}
    {camera && <CameraScanner onRead={read} onClose={close} />}
    <form onSubmit={admit}><label>Guest pass code<input value={input} autoComplete="off" autoCapitalize="none" spellCheck={false}
      maxLength={80} disabled={busy} onChange={e=>{setInput(e.target.value);setError('');setStatus('');}} /></label>
      <button type="submit" disabled={busy || !input.trim()}>{busy?'Checking pass…':'Confirm check-in'}</button></form>
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}</section>;
}

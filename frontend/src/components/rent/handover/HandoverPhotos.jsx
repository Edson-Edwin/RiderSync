import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { handoverApi } from './handoverApi';

const limit = 1024 * 1024;
const mimeTypes = ['image/jpeg', 'image/png'];

async function normalizedPhoto(file) {
  if (!mimeTypes.includes(file.type)) throw new Error('Choose a JPEG or PNG photo.');
  if (file.size > 10 * limit) throw new Error('Choose an image smaller than 10 MB.');
  let blob = file;
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    try {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75));
    } finally { bitmap.close(); canvas.width = canvas.height = 0; }
  }
  if (!blob || blob.size > limit) throw new Error('Choose a smaller photo. The upload limit is 1 MiB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read this photo.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

export function EvidencePhoto({ booking, stage, id, number }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const object = useRef('');
  function clear() {
    request.current?.abort();
    if (object.current) URL.revokeObjectURL(object.current);
    object.current = '';
  }
  useEffect(() => clear, []);
  async function view() {
    if (request.current) return;
    if (src) { clear(); setSrc(''); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const photo = await handoverApi.photo(booking, stage, id, controller.signal);
      if (controller.signal.aborted) return;
      if (photo.id !== id || !mimeTypes.includes(photo.contentType) || typeof photo.data !== 'string' ||
          photo.data.length > Math.ceil(limit / 3) * 4) throw new Error();
      const bytes = Uint8Array.from(atob(photo.data), c => c.charCodeAt(0));
      object.current = URL.createObjectURL(new Blob([bytes], { type: photo.contentType }));
      setSrc(object.current);
    } catch {
      if (!controller.signal.aborted) setError('This photo is unavailable.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div>
    <button type="button" disabled={busy} onClick={view}>{src ? 'Hide' : 'View'} photo {number}</button>
    {src && <img className="handover-evidence" src={src} alt={`Handover photo ${number}`} />}
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function PhotoPicker({ booking, stage, photoIds, setPhotoIds, onBusy }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const input = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const [drafts, setDrafts] = useState([]);
  const [generation, setGeneration] = useState(0);
  const [listError, setListError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setListError(false);
    handoverApi.drafts(booking, stage, controller.signal).then(result => {
      if (!controller.signal.aborted) setDrafts(result.photos.filter(photo => !photo.bound));
    }).catch(() => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [booking, stage, generation]);
  async function discard(id) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy(true); setError('');
    try {
      await handoverApi.discard(booking, stage, id, controller.signal);
      if (!controller.signal.aborted) {
        setPhotoIds(photoIds.filter(value => value !== id));
        setGeneration(value => value + 1);
      }
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally {
      request.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  }
  async function upload() {
    if (!file || request.current || photoIds.length >= 4) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy(true); setError('');
    try {
      const data = await normalizedPhoto(file.file);
      if (controller.signal.aborted) return;
      const result = await handoverApi.upload(booking, stage, { id: file.id, data }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.id !== file.id) throw new Error('Could not confirm upload. Retry this photo.');
      setPhotoIds([...photoIds, result.id]);
      setFile(null);
      setGeneration(value => value + 1);
      if (input.current) input.current.value = '';
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message || 'Photo upload failed. Retry this photo.'); }
    finally {
      request.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  }
  return <fieldset><legend>Private evidence photos</legend>
    <p>Up to four JPEG or PNG photos. Include only the bike and its equipment.</p>
    {photoIds.map((id, i) => <div key={id} className="handover-actions">
      <EvidencePhoto booking={booking} stage={stage} id={id} number={i + 1} />
      <button type="button" disabled={busy} onClick={() => setPhotoIds(photoIds.filter(value => value !== id))}>Remove photo {i + 1} from this revision</button>
    </div>)}
    {drafts.some(row => !photoIds.includes(row.id)) && <details><summary>Unsubmitted photos</summary>
      <p>Unused photos expire after 24 hours.</p>
      {drafts.filter(row => !photoIds.includes(row.id)).map((row, i) => <div key={row.id} className="handover-actions">
        <EvidencePhoto booking={booking} stage={stage} id={row.id} number={i + 1} />
        <button type="button" disabled={busy || photoIds.length >= 4} onClick={() => setPhotoIds([...photoIds, row.id])}>Attach saved photo {i + 1}</button>
        <button type="button" disabled={busy} onClick={() => discard(row.id)}>Delete unsubmitted photo {i + 1}</button>
      </div>)}
    </details>}
    {listError && <p role="alert">Unsubmitted photos unavailable. <button type="button" onClick={() => setGeneration(value => value + 1)}>Retry photos</button></p>}
    {photoIds.length < 4 && <><label>Choose a photo<input ref={input} disabled={busy} type="file" accept="image/jpeg,image/png"
      onChange={event => { const selected = event.target.files?.[0]; setFile(selected ? { id: uuidv4(), file: selected } : null); setError(''); }} /></label>
      <button type="button" disabled={!file || busy} onClick={upload}>{busy ? 'Uploading photo…' : 'Attach photo'}</button></>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

import { v4 as uuid } from 'uuid';
import { readBrowserStorage, writeBrowserStorage } from './browserStorage';
import { initialRideDeparture, rideDeparture } from '../components/rides/rideDeparture';

const emptyStop = id => ({ id, name: '', latitude: null, longitude: null, stop_plan: null });
export function newRideDraft() {
  const departure = initialRideDeparture();
  return {
    title: '', description: '', privacy: 'PUBLIC', vehicle_profile: 'motorcycle',
    departure_mode: departure.departure_mode, departure_date: departure.rideDate, departure_time: departure.rideTime,
    briefing: {}, waypoints: [emptyStop('start'), emptyStop('finish')], image_url: '',
    cover_upload_pending: false, send_invites: false, step: 1,
  };
}

export function draftDeparture(draft) {
  return initialRideDeparture({ ...draft, rideDate: draft.departure_date, rideTime: draft.departure_time });
}
export function draftCoverUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 2048 || /[\s\\]/.test(text)) return '';
  const media = /^\/api\/v1\/media\/files\/[a-f0-9]{32}\.(jpg|png|webp)$/;
  if (media.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.username || url.password || !url.hostname || !/^https?:\/\//i.test(text)) return '';
    return url.protocol === 'https:' || (media.test(url.pathname) && !url.search && !url.hash) ? text : '';
  } catch { return ''; }
}
const canonical = value => JSON.stringify(value, (_key, input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  return Object.fromEntries(Object.keys(input).sort().map(key => [key, input[key]]));
});
const same = (a,b) => canonical(a) === canonical(b);

export function normalizeDraft(raw) {
  if (!raw) return null;
  const departure = draftDeparture(raw);
  const points = (Array.isArray(raw.waypoints) ? raw.waypoints.filter(p => p && typeof p === 'object') : []).map((p, i) => ({
    id: String(p.id || `point-${i}`), name: p.name ?? '', latitude: p.latitude ?? null,
    longitude: p.longitude ?? null, stop_plan: p.stop_plan ?? null,
  }));
  while (points.length < 2) points.push(emptyStop(`empty-${points.length}`));
  const cover = draftCoverUrl(raw.image_url);
  return {
    title: raw.title ?? '', description: raw.description ?? '', privacy: raw.privacy ?? '',
    vehicle_profile: raw.vehicle_profile ?? 'motorcycle', briefing: raw.briefing ?? {},
    departure_mode: departure.departure_mode, departure_date: departure.rideDate, departure_time: departure.rideTime,
    ...(raw.scheduled_at !== undefined ? { scheduled_at: raw.scheduled_at } : {}),
    waypoints: points, step: raw.step === 2 ? 2 : 1, image_url: cover,
    cover_upload_pending: Boolean(raw.cover_upload_pending || (raw.image_url && !cover)),
    // Older clients still read this flag. It cannot send invitations.
    send_invites: false,
  };
}

export function formPatch(draft, fields) {
  const next = { ...draft, ...fields };
  if ('departure_mode' in fields || 'departure_date' in fields || 'departure_time' in fields) {
    next.scheduled_at = rideDeparture(draftDeparture(next)).scheduled_at;
  }
  return next;
}

export function duplicateRideDraft(ride) {
  const draft = newRideDraft();
  const briefing = {};
  for (const field of ['experience_level','pace_policy','terrain','pillion_policy','approval_policy','participant_cap']) {
    if (ride.briefing?.[field] != null) briefing[field] = ride.briefing[field];
  }
  const points = [...(ride.waypoints || [])].sort((a, b) => (a.sequence_order ?? a.sequenceOrder ?? 0) - (b.sequence_order ?? b.sequenceOrder ?? 0));
  return normalizeDraft({ ...draft, title: ride.title || '', description: '', privacy: 'PRIVATE',
    vehicle_profile: ride.vehicle_profile || 'motorcycle', departure_mode: 'SCHEDULED', departure_date: '', departure_time: '',
    scheduled_at: null, briefing, send_invites: false,
    waypoints: points.map(p => ({ id: uuid(), name: p.location_name ?? p.locationName ?? p.name ?? '',
      latitude: p.latitude ?? null, longitude: p.longitude ?? null,
      stop_plan: p.stop_plan ? Object.fromEntries(['kind','dwell_minutes'].filter(key => p.stop_plan[key] != null).map(key => [key, p.stop_plan[key]])) : null })),
  });
}

// All server writes for this account pass through one revision-checked queue.
export class RideDraftEditor {
  constructor(api, recoveryKey) {
    this.api = api;
    this.recoveryKey = recoveryKey;
    this.listeners = new Set();
    this.state = { ready: false, draft: null, revision: 0, status: 'loading', epoch: 0, message: '' };
    this.saved = null;
    this.abort = new AbortController();
  }
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  snapshot = () => this.state;
  change(fields) {
    if (this.abort.signal.aborted) return;
    this.state = { ...this.state, ...fields };
    this.listeners.forEach(listener => listener());
  }
  activate() { if (this.abort.signal.aborted) this.abort = new AbortController(); }
  close() { clearTimeout(this.timer); this.abort.abort(); }
  remember() {
    if (!this.recoveryKey || this.abort.signal.aborted) return;
    const dirty = this.state.draft && (this.saved !== this.state.draft || this.publishToken);
    const record = dirty ? JSON.stringify({ draft: this.state.draft, revision: this.conflictBase ?? this.state.revision,
      sent: this.sent, publication: this.publishToken }) : null;
    writeBrowserStorage('sessionStorage', this.recoveryKey, record);
  }
  clearPublication() {
    if (this.recoveryKey && this.publishToken) {
      const key = this.recoveryKey + ':publication';
      if (JSON.parse(localStorage.getItem(key))?.publication?.id === this.publishToken.id) localStorage.removeItem(key);
    }
    this.publishToken = null;
  }
  recovery() {
    if (!this.recoveryKey) return null;
    try {
      const item = JSON.parse(readBrowserStorage('localStorage', this.recoveryKey + ':publication') || readBrowserStorage('sessionStorage', this.recoveryKey));
      return item?.draft && Number.isSafeInteger(item.revision) && item.revision >= 0 ? item : null;
    } catch { return null; }
  }
  restore(result) {
    const stored = this.recovery();
    if (!stored?.draft || !Number.isSafeInteger(stored.revision) || stored.revision < 0) { this.accept(result); return; }
    const local = normalizeDraft(stored.draft), remote = normalizeDraft(result.draft);
    this.saved = remote;
    const token = stored.publication;
    if (token?.revision === stored.revision && typeof token.id === 'string' &&
        (typeof token.body === 'string' || (result.revision === stored.revision && same(local, remote)) || (result.revision === stored.revision + 1 && !remote))) {
      this.saved = local; this.publishToken = token;
      this.change({ ready: true, draft: local, revision: stored.revision, status: 'publish-unknown',
        message: 'Publication was interrupted. Review and retry with the same request or check your rides.', epoch: this.state.epoch + 1 });
      return;
    }
    if (same(local, remote)) { this.accept(result); return; }
    const savedBeforeDisconnect = stored.sent && result.revision === stored.revision + 1 && same(normalizeDraft(stored.sent), remote);
    const safe = result.revision === stored.revision || savedBeforeDisconnect;
    this.change({ ready: true, draft: local, revision: result.revision, status: safe ? 'unsaved' : 'conflict', epoch: this.state.epoch + 1,
      message: safe ? '' : 'Your account draft changed elsewhere. Review the recovered local edits before loading the account version.' });
    // Keep the original base on a conflict so another reload cannot silently authorize these edits.
    if (safe) {
      this.remember();
      this.timer = setTimeout(() => this.flush().catch(() => {}), 450);
    } else this.conflictBase = stored.revision;
  }
  accept(result) {
    if (!Number.isSafeInteger(result?.revision) || result.revision < 0) throw Error('Invalid draft revision. Reload your account draft.');
    this.conflictBase = null; this.sent = null;
    this.saved = normalizeDraft(result.draft);
    this.clearPublication();
    this.change({ ready: true, draft: this.saved, revision: result.revision, status: this.saved ? 'saved' : 'empty',
      message: '', epoch: this.state.epoch + 1 });
    this.remember();
  }
  load = async (force = false) => {
    if (this.loading && this.loadSignal === this.abort.signal) return this.loading;
    if (this.state.ready && !force) return;
    clearTimeout(this.timer);
    const signal = this.abort.signal;
    this.loadSignal = signal;
    this.change({ status: 'loading', message: '' });
    this.loading = (async () => {
      try {
        if (this.writing) await this.writing.catch(() => {});
        const data = await this.api.get(signal);
        if (!signal.aborted) { if (force !== true && this.recoveryKey) this.restore(data); else this.accept(data); }
      } catch (error) {
        if (!signal.aborted) {
          const stored = this.recovery();
          if (stored && ![401, 403].includes(error.status) && force !== true) {
            this.sent = stored.sent; this.publishToken = stored.publication;
            this.change({ ready: true, draft: normalizeDraft(stored.draft), revision: stored.revision, status: 'offline',
              message: 'Showing your unsynced edits. Reconnect to compare them with the saved account draft.' });
          } else this.change({ status: 'load-error', message: 'Could not load your account draft.' });
        }
        throw error;
      } finally { if (this.loadSignal === signal) this.loading = null; }
    })();
    return this.loading;
  };
  edit = draft => {
    if (!this.state.ready || this.publishToken || ['loading','load-error','discarding','publishing'].includes(this.state.status)) return;
    const value = typeof draft === 'function' ? draft(this.state.draft) : draft;
    if (same(value, this.state.draft)) return;
    const held = ['conflict','offline'].includes(this.state.status);
    this.change({ draft: value, ...(held ? {} : { status: 'unsaved', message: '' }) });
    clearTimeout(this.timer);
    this.remember();
    if (!held) this.timer = setTimeout(() => this.flush().catch(() => {}), 450);
  };
  flush = async () => {
    clearTimeout(this.timer);
    if (this.writing) { await this.writing; return this.flush(); }
    if (!this.state.ready || ['conflict','offline','loading','load-error','discarding'].includes(this.state.status)) throw Error(this.state.message || 'Load and review the account draft first.');
    if (this.saved === this.state.draft) return this.state.revision;
    const signal = this.abort.signal;
    this.writing = (async () => {
      try {
        while (!signal.aborted && this.saved !== this.state.draft) {
          const value = this.state.draft;
          this.change({ status: 'saving', message: '' });
          this.sent = value; this.remember();
          const result = await this.api.save(this.state.revision, value, signal);
          if (signal.aborted) throw Error('Account changed.');
          if (!Number.isSafeInteger(result?.revision) || result.revision <= this.state.revision) throw Error('Missing draft save confirmation.');
          this.saved = value; this.sent = null;
          this.change({ revision: result.revision, status: this.state.draft === value ? 'saved' : 'unsaved' });
          this.remember();
        }
      } catch (error) { if (!signal.aborted) this.failure(error); throw error; }
      finally { this.writing = null; }
    })();
    await this.writing;
    return this.state.revision;
  };
  failure(error) {
    const conflict = error.status === 409;
    this.change({ status: conflict ? 'conflict' : 'error', message: conflict
      ? 'Your account draft changed elsewhere. Your local edits are still shown. Reload the saved version to replace them.'
      : error.message || 'Could not save the draft. Your edits remain on this device.' });
  }
  replace = async (draft, expected) => {
    if (!this.state.ready || this.state.status === 'conflict' || this.state.revision !== expected ||
        this.saved !== this.state.draft || this.writing || this.publishing) throw Error('Your draft changed. Review it before replacing it.');
    this.change({ status: 'discarding', message: '' });
    try {
      const result = await this.api.save(expected, draft, this.abort.signal);
      this.accept(result);
    } catch (error) { this.failure(error); throw error; }
  };
  discard = async () => {
    clearTimeout(this.timer);
    if (this.writing) await this.writing;
    if (!this.state.ready || ['loading','load-error','conflict','offline','publishing','discarding'].includes(this.state.status)) throw Error('Review the saved revision first.');
    this.change({ status: 'discarding' });
    try { this.accept(await this.api.remove(this.state.revision, this.abort.signal)); }
    catch (error) { this.failure(error); throw error; }
  };
  publish = async payload => {
    if (this.publishing) return this.publishing;
    this.publishing = (async () => {
      try {
        const revision = await this.flush();
        if (this.publishToken?.revision !== revision) {
          this.clearPublication();
          this.publishToken = { revision, id: uuid() };
        }
        this.publishToken.body ??= JSON.stringify(payload);
        this.change({ status: 'publishing' });
        this.remember();
        if (this.recoveryKey) {
          const key = this.recoveryKey + ':publication';
          const saved = JSON.parse(localStorage.getItem(key));
          if (saved && saved.publication.id !== this.publishToken.id) throw Error('Another tab has an unresolved publication. Reload to review it.');
          localStorage.setItem(key, JSON.stringify({ draft: this.state.draft, revision, publication: this.publishToken }));
        }
        const result = await this.api.publish(JSON.parse(this.publishToken.body), this.publishToken, this.abort.signal);
        if (this.abort.signal.aborted) throw Error('Account changed.');
        if (typeof result?.id !== 'string' || !result.id.trim()) {
          throw Error('Could not confirm publication. Retry this request or check your rides.');
        }
        // The publish transaction consumed this revision. Reload before reusing the editor.
        this.saved = null; this.clearPublication();
        this.change({ ready: false, draft: null, status: 'loading', message: '', epoch: this.state.epoch + 1 });
        this.remember();
        return result;
      } catch (error) {
        if (this.state.status === 'publishing') {
          if ([400, 403, 404, 409, 410, 422].includes(error.status)) {
            this.clearPublication();
            this.remember();
            this.failure(error);
          } else this.change({ status: 'publish-unknown', message: error.message || 'Publication was interrupted.' });
        }
        throw error;
      } finally { this.publishing = null; }
    })();
    return this.publishing;
  };
}

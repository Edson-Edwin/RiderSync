import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftCoverUrl, duplicateRideDraft, newRideDraft, normalizeDraft, RideDraftEditor } from './accountRideDraft';

let server, api;
const editors = [];
const make = (key = 'ride-api:account-a') => {
  const editor = new RideDraftEditor(api, key); editors.push(editor); return editor;
};
const write = async (revision, draft) => {
  if (revision !== server.revision) throw Object.assign(Error('Conflict'), { status: 409 });
  server = { revision: revision + 1, draft };
  return server;
};
beforeEach(() => {
  vi.useFakeTimers(); sessionStorage.clear(); localStorage.clear();
  server = { revision: 0, draft: null };
  api = { get: vi.fn(async () => server), save: vi.fn(write), remove: vi.fn(rev => write(rev, null)), publish: vi.fn() };
});
afterEach(() => { editors.splice(0).forEach(e => e.close()); vi.useRealTimers(); });

it('recovers a pre-debounce edit only for its account and preserves incomplete ordered stops', async () => {
  const first = make(); await first.load();
  first.edit({ ...newRideDraft(), title: 'Unfinished ride', departure_date: '', step: 2,
    waypoints: [{ id: 'end', name: '', latitude: null, longitude: null }, { id: 'start', name: 'My stop', latitude: 0, longitude: 0 }] });
  first.close();
  const other = make('ride-api:account-b'); await other.load();
  expect(other.snapshot().draft).toBeNull();
  const after = make(); await after.load();
  expect(after.snapshot().draft).toMatchObject({ title: 'Unfinished ride', departure_date: '', step: 2 });
  expect(after.snapshot().draft.waypoints.map(w => w.id)).toEqual(['end','start']);
  await after.flush();
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('ride-api:account-a')).toBeNull();
});

it('restores historical invite-flag drafts without inheriting a delivery promise', async () => {
  const saved = {
    ...newRideDraft(), title: 'A saved ride', privacy: 'PRIVATE', send_invites: true,
    waypoints: [{ id: 'a', name: 'Meet', latitude: 12, longitude: 77 }, { id: 'b', name: 'Finish', latitude: 9, longitude: 76 }],
  };
  expect(newRideDraft().send_invites).toBe(false);
  expect(normalizeDraft(saved)).toMatchObject({
    title: saved.title, privacy: 'PRIVATE', send_invites: false, waypoints: saved.waypoints,
  });
  server = { revision: 4, draft: saved };
  const editor = make();
  await editor.load();
  expect(editor.snapshot()).toMatchObject({ revision: 4, draft: { title: saved.title, send_invites: false } });
  expect(api.save).not.toHaveBeenCalled();
});

it('recognizes a committed PUT whose response was lost and saves the edit typed during that request', async () => {
  const before = make(); await before.load();
  before.edit({ ...newRideDraft(), title: 'Sent' });
  let lose;
  api.save.mockImplementationOnce(async (rev, draft) => {
    await write(rev, draft);
    return new Promise((_resolve, reject) => { lose = reject; });
  });
  const pending = before.flush();
  await Promise.resolve();
  before.edit({ ...before.snapshot().draft, title: 'Typed meanwhile' });
  before.close(); lose(new TypeError('connection lost')); await expect(pending).rejects.toThrow();
  const after = make(); await after.load();
  expect(after.snapshot()).toMatchObject({ status: 'unsaved', revision: 1, draft: { title: 'Typed meanwhile' } });
  await after.flush();
  expect(server).toMatchObject({ revision: 2, draft: { title: 'Typed meanwhile' } });
});

it('never rebases a different remote revision automatically, including after a second reload', async () => {
  const first = make(); await first.load(); first.edit({ ...newRideDraft(), title: 'Here' }); first.close();
  await write(0, { ...newRideDraft(), title: 'On another phone' });
  const other = make(); await other.load();
  expect(other.snapshot()).toMatchObject({ status: 'conflict', draft: { title: 'Here' } });
  other.edit({ ...other.snapshot().draft, title: 'Still local' }); other.close();
  const again = make(); await again.load();
  await expect(again.flush()).rejects.toThrow();
  expect(api.save).not.toHaveBeenCalled();
  await again.load(true);
  expect(again.snapshot().draft.title).toBe('On another phone');
});

it('reuses the original publication request and revision after a lost response followed by reload', async () => {
  const editor = make(); await editor.load(); editor.edit({ ...newRideDraft(), title: 'Ride' });
  const payload = { title: 'Ride' };
  api.publish.mockImplementationOnce(async () => { await write(1, null); throw new TypeError('timeout'); }).mockResolvedValueOnce({ id: 'ride' });
  await expect(editor.publish(payload)).rejects.toThrow('timeout');
  const token = api.publish.mock.calls[0][1];
  editor.close(); sessionStorage.clear();
  // A second device may already have started another draft before this tab reopens.
  await write(2, { ...newRideDraft(), title: 'Next outing' });
  const again = make(); await again.load();
  expect(again.snapshot()).toMatchObject({ status: 'publish-unknown', revision: 1 });
  expect(api.publish).toHaveBeenCalledTimes(1);
  await expect(again.publish()).resolves.toEqual({ id: 'ride' });
  expect(api.publish.mock.calls[1][0]).toEqual(payload);
  expect(server.draft.title).toBe('Next outing');
  expect(api.publish.mock.calls[1][1]).toEqual(token);
  expect(sessionStorage.getItem('ride-api:account-a')).toBeNull();
});

it('preserves the draft and its retry identity when publication returns no ride ID', async () => {
  const editor = make(); await editor.load(); editor.edit({ ...newRideDraft(), title: 'Ride' });
  const payload = { title: 'Ride' };
  api.publish.mockResolvedValueOnce([]).mockResolvedValueOnce({ id: 'ride' });

  await expect(editor.publish(payload)).rejects.toThrow('Could not confirm publication');
  expect(editor.snapshot()).toMatchObject({ ready: true, revision: 1, draft: { title: 'Ride' } });
  await expect(editor.publish(payload)).resolves.toEqual({ id: 'ride' });

  expect(api.publish.mock.calls[1][1]).toEqual(api.publish.mock.calls[0][1]);
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(editor.snapshot().draft).toBeNull();
});

it('copies only reusable route information into a private draft and strips identifiers, notes and dates', () => {
  const draft = duplicateRideDraft({ id: 'original', title: 'Coastal ride', description: 'Home code',
    privacy: 'PUBLIC', join_code: 'private', image_url: 'https://cdn.example/cover', participants: [{ email: 'private' }],
    briefing: { pace_policy: 'SOCIAL', estimated_return_at: '2099-01-01', required_gear: 'private notes' },
    waypoints: [{ sequence_order: 2, id: 'old-b', name: 'B', latitude: 0, longitude: 1, stop_plan: { kind: 'REST', dwell_minutes: 5, facilities: 'private note' } },
      { sequence_order: 1, id: 'old-a', name: 'A', latitude: 0, longitude: 0 }] });
  expect(draft).toMatchObject({ title: 'Coastal ride', description: '', privacy: 'PRIVATE', image_url: '',
    departure_date: '', departure_time: '', scheduled_at: null, send_invites: false, briefing: { pace_policy: 'SOCIAL' } });
  expect(draft.waypoints.map(w => w.name)).toEqual(['A','B']);
  const serialized = JSON.stringify(draft);
  for (const secret of ['old-a','old-b','private note','Home code','join_code','participants','estimated_return_at','required_gear']) expect(serialized).not.toContain(secret);
});

it('allows HTTPS covers with queries and excludes partial text, browser URLs, and embedded credentials', () => {
  expect(draftCoverUrl('https://cdn.example/image?v=1')).toBe('https://cdn.example/image?v=1');
  for (const input of ['https://','https://user:secret@host.example/photo','blob:https://host/x','data:image/png;base64,foo','https:missing-slashes']) expect(draftCoverUrl(input)).toBe('');
});

it('shows unsynced edits without internet and compares revisions before sending anything on reconnect', async () => {
  const first = make(); await first.load(); first.edit({ ...newRideDraft(), title: 'Initial edit' }); first.close();
  api.get.mockRejectedValueOnce(new TypeError('offline'));
  const after = make();
  await expect(after.load()).rejects.toThrow('offline');
  expect(after.snapshot().status).toBe('offline');
  after.edit({ ...after.snapshot().draft, title: 'During outage' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(api.save).not.toHaveBeenCalled();
  await write(0, { ...newRideDraft(), title: 'Elsewhere' });
  await after.load('reconcile');
  expect(after.snapshot()).toMatchObject({ status: 'conflict', draft: { title: 'During outage' } });
  expect(api.save).not.toHaveBeenCalled();
});

it('restores an interrupted upload after the same rider signs back in', async () => {
  const planner = make();
  await planner.load();
  planner.edit({ ...newRideDraft(), title: 'Sunday ride', cover_upload_pending: true });
  api.save.mockRejectedValueOnce(Object.assign(new Error('Sign in'), { status: 401 }));
  await expect(planner.flush()).rejects.toThrow('Sign in');
  planner.close();

  const returning = make();
  api.get.mockRejectedValueOnce(Object.assign(new Error('Sign in'), { status: 401 }));
  await expect(returning.load()).rejects.toThrow('Sign in');
  expect(returning.snapshot()).toMatchObject({ ready: false, draft: null });
  await returning.load('reconcile');
  expect(returning.snapshot()).toMatchObject({
    status: 'unsaved', draft: { title: 'Sunday ride', cover_upload_pending: true },
  });
  await returning.flush();
  expect(server.draft.cover_upload_pending).toBe(true);
  expect(api.publish).not.toHaveBeenCalled();
});

// @ts-check
import { v4 as uuid } from 'uuid';

/** @typedef {{key: string, body: string}} Publication */

/**
 * Keep the serialized body with its key. Geocoding can change between visits.
 * @param {string | null} scope
 * @returns {Publication | null}
 */
export function pendingRidePublication(scope) {
  if (!scope) return null;
  const raw = localStorage.getItem(scope);
  if (raw === null) return null;
  const item = JSON.parse(raw);
  if (!item || typeof item.key !== 'string' || typeof item.body !== 'string') {
    throw Error(
      'Could not read the previous ride publication. Check your rides before starting another.',
    );
  }
  return item;
}

/** @param {string | null} scope @param {string} key */
export function forgetRidePublication(scope, key) {
  if (scope && pendingRidePublication(scope)?.key === key)
    localStorage.removeItem(scope);
}

/**
 * @param {string | null} scope
 * @param {object | undefined} payload
 * @param {(body: string, key: string) => Promise<{id: string}>} send
 * @param {string} [retryKey]
 * @param {() => void} [checkSession]
 */
export async function publishRide(
  scope,
  payload,
  send,
  retryKey,
  checkSession,
) {
  if (!scope) throw Error('Sign in before publishing a ride.');
  const reserve = () => {
    checkSession?.();
    let job = pendingRidePublication(scope);
    if (retryKey !== undefined) {
      if (!job || job.key !== retryKey)
        throw Error(
          'This publication has already been handled. Check your rides.',
        );
    } else {
      if (!payload) throw Error('Ride details are required.');
      const body = JSON.stringify(payload);
      if (job && job.body !== body) {
        throw Error(
          'Retry or dismiss the previous publication before creating a different ride.',
        );
      }
      if (!job) {
        job = { key: uuid(), body };
        // A failed write must stop the first POST: a lost response would otherwise be unrecoverable.
        localStorage.setItem(scope, JSON.stringify(job));
      }
    }
    return job;
  };
  // Serialize local intent allocation across tabs where Web Locks are available.
  const job = navigator.locks
    ? await navigator.locks.request(scope, reserve)
    : reserve();
  try {
    const result = await send(job.body, job.key);
    if (typeof result?.id !== 'string' || !result.id.trim())
      throw Error('Could not confirm publication. Retry the saved request.');
    forgetRidePublication(scope, job.key);
    return result;
  } catch (error) {
    if (
      error instanceof Error &&
      'status' in error &&
      [400, 410, 422].includes(Number(error.status))
    ) {
      forgetRidePublication(scope, job.key);
    }
    throw error;
  }
}

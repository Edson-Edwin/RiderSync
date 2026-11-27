import { ChatAPI } from '../../chatApi';

async function summarizeLegacySnapshot(page, signal) {
  const [{ summarize }, { verify }, { default: weights }] = await Promise.all([
    import('./engine.mjs'), import('./verifier.mjs'), import('./model.json'),
  ]);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  // The model needs ordered integers; server sequence numbers can exceed JS precision.
  let previous = -1n;
  const messages = page.messages.map((message, index) => {
    const sequence = BigInt(message.sequence);
    if (sequence <= previous) throw new Error('Invalid unread snapshot.');
    previous = sequence;
    return { ...message, sequence: index };
  });
  const answer = summarize(messages, weights);
  const verification = verify(messages, answer).part1.status;
  return {
    version: 1, ride_id: page.ride_id, scope: 'unread', verification, message_count: messages.length,
    highlights: answer.summary.map(point => ({ ...point, category: point.kind })),
    tasks: answer.checklist,
    sources: messages,
  };
}

export async function readSummary(rideId, scope, signal, previous) {
  const known = previous?.ride_id === rideId && previous.scope === scope ? previous.snapshot_id : undefined;
  let result = await ChatAPI.summary(rideId, scope, signal, known);
  if (result?.version !== 1 || result.ride_id !== rideId) {
    throw new Error('Chat summaries are unavailable for this ride.');
  }
  if (scope === 'unread' && result.scope === 'unread_snapshot') {
    result = await summarizeLegacySnapshot(result, signal);
  }
  if (result.unchanged === true) {
    if (!known || result.scope !== scope || result.snapshot_id !== known) {
      throw new Error('The chat summary has changed. Reopen it to refresh.');
    }
    return previous;
  }
  if (result.scope !== scope || !Number.isSafeInteger(result.message_count) || result.message_count < 0 ||
      !['PASS', 'NEEDS_REVIEW', 'FAIL'].includes(result.verification)) {
    throw new Error('Chat summaries are unavailable for this ride.');
  }
  const snapshot_id = /^[0-9a-f]{64}$/.test(result.snapshot_id) ? result.snapshot_id : undefined;
  if (result.verification === 'FAIL') return { verification: 'FAIL', ride_id: rideId, scope, snapshot_id };
  if (![result.sources, result.highlights, result.tasks].every(Array.isArray)) {
    throw new Error('The chat summary is incomplete. Retry shortly.');
  }
  const sources = new Map(result.sources.map(source => [source.id, source]));
  if (![...result.highlights, ...result.tasks].every(point => point.source_ids?.length &&
      point.source_ids.every(id => typeof sources.get(id)?.text === 'string'))) {
    throw new Error('The source messages for this summary could not be verified.');
  }
  return { ...result, sources, snapshot_id };
}

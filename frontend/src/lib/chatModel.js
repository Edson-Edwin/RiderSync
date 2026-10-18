export function chatSequence(value) { try { return BigInt(value ?? 0); } catch { return 0n; } }
export function mergeChatMessages(existing, incoming, cutoff = '0') {
  const byId = new Map();
  for (const message of [...existing, ...incoming]) {
    if (!message?.id || chatSequence(message.sequence) <= chatSequence(cutoff)) continue;
    const previous = byId.get(message.id);
    byId.set(message.id, previous ? { ...previous, ...message,
      delivered_count: Math.max(previous.delivered_count || 0, message.delivered_count || 0),
      read_count: Math.max(previous.read_count || 0, message.read_count || 0),
      delivered_to_me: previous.delivered_to_me || message.delivered_to_me,
      read_by_me: previous.read_by_me || message.read_by_me,
    } : message);
  }
  return [...byId.values()].sort((a, b) => chatSequence(a.sequence) < chatSequence(b.sequence) ? -1 : 1);
}
export function messageReceipt(message) {
  const total = Math.max(0, Number(message.recipient_count) || 0);
  const delivered = Math.min(total, Math.max(0, Number(message.delivered_count) || 0));
  const read = Math.min(total, Math.max(0, Number(message.read_count) || 0));
  if (total > 0 && read === total) return { state: 'read', label: 'Read by everyone', detail: `Read by all ${total} recipient${total === 1 ? '' : 's'}` };
  if (total > 0 && delivered === total) return { state: 'delivered', label: 'Delivered to everyone', detail: `Delivered to ${delivered} of ${total} · Read by ${read} of ${total}` };
  return { state: 'sent', label: 'Sent', detail: total ? `Saved on server · Delivered to ${delivered} of ${total} · Read by ${read} of ${total}` : 'Saved on server · No other recipients when sent' };
}

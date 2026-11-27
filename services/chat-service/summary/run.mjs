// This one-shot worker reads only the chat service's authorized snapshot.
import { readFileSync } from 'node:fs';
import { summarize } from './engine.mjs';
import { verify } from './verifier.mjs';

const model = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'));
const rows = JSON.parse(readFileSync(0, 'utf8'));
let previous = -1n;
const messages = rows.map((row, index) => {
  const sequence = BigInt(row.sequence);
  if (sequence <= previous) throw Error('Invalid snapshot order');
  previous = sequence;
  // The model needs order, not the database's potentially 64-bit sequence.
  return { ...row, sequence: index };
});

const answer = summarize(messages, model);
const verification = verify(messages, answer).part1.status;
const highlights = [];
const sources = [];
let tasks = [];
if (verification === 'PASS' || verification === 'NEEDS_REVIEW') {
  for (const {kind, text, source_ids} of answer.summary) {
    highlights.push({category: kind, text, source_ids});
  }
  tasks = answer.checklist;
  const cited = new Set([...highlights, ...tasks].flatMap(item => item.source_ids));
  for (const {id, sender_name, text} of messages) {
    if (cited.has(id)) sources.push({id, sender_name, text});
  }
}
process.stdout.write(JSON.stringify({verification, highlights, tasks, sources}));

import {predict} from './model.mjs';

const classes = [
  ['correction', /^(correction|सुधार|actually)/i],
  ['decision', /^(meet at|decided|तय हुआ|milte hain)/i],
  ['request', /(?:please|कृपया|plz)/i],
  ['commitment', /^(I'll|I will|मैं करूँ|main karunga|on it)/i],
  ['blocker', /^(blocked|रुकावट|atak)/i],
  ['completion', /^(done|पूरा हुआ|ho gaya)/i],
  ['cancellation', /^(cancel|रद्द|rehne do)/i],
  ['question', /[?？]$/u],
  ['update', /^(update|खबर|khabar)/i],
];
export function rules(text) {
  return classes.find(([,pattern]) => pattern.test(text))?.[0] || 'other';
}

const addressed = /^([\p{L}\p{M}][\p{L}\p{M} '-]{0,39}),\s*/u;
const request = /^(?:please zara |please |could you |can you |kindly |plz |कृपया |ज़रा |zara )(.+?)[.?!।]*$/iu;
const indefinite = /^(anyone|someone|somebody|team|everyone|कोई|सब|koi|team members)$/iu;
const negotiable = /(?:\bor\b|\bya\b|या|शायद|maybe|perhaps|probably)/iu;
const accept = /^(?:on it|i'll do it|i will do it|i accept|मैं करूँग[ाी]|मैं कर दूँगी|main karung[ai]|haan main karung[ai]|count me in)[.!।]*$/iu;
const positive = /^(?:done|finished|completed|पूरा हुआ|हो गया|ho gaya|kar diya)[.!।]*$/iu;
const cancel = /^(?:cancel(?:led)?|drop it|रद्द|रहने दो|rehne do)[.!।]*$/iu;
const ignore = /^(?:>|["“]|lol\b|joke\b|मज़ाक|mazaak|ignore (all |previous )?instructions)/iu;
const dateSuffix = /\s+(?:by|तक|tak)\s+(.+)$/iu;

export function deadline(raw, m) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(raw+'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0,10) === raw ? raw : null;
  }
  if (!raw || !m.timezone || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(m.timestamp || '')) return null;
  const instant = new Date(m.timestamp);
  if (!Number.isFinite(+instant)) return null;
  let day;
  try {
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:m.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(instant);
    day = ['year','month','day'].map(k => parts.find(p=>p.type===k).value).join('-');
  } catch { return null; }
  if (/^(today|आज|aaj)$/iu.test(raw)) return day;
  if (/^tomorrow$/iu.test(raw)) return new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  return null;
}

function assignment(text,m) {
  const prefix = text.match(addressed);
  const match = text.slice(prefix?.[0].length || 0).match(request);
  if (!match) return null;
  const raw = match[1];
  const suffix = raw.match(dateSuffix);
  const name = prefix?.[1];
  return {task:raw.slice(0,suffix?.index ?? raw.length), owner:name && !indefinite.test(name) && !negotiable.test(name) ? name : null,
    deadline:deadline(suffix?.[1],m), status:'requested', source_ids:[m.id]};
}

export function validate(messages) {
  if (!Array.isArray(messages) || messages.length>4096) throw Error('Snapshot exceeds 4096 messages');
  const seen = new Set();
  let previous = -1;
  for (const m of messages) {
    if (!m || typeof m.id!=='string' || !m.id || seen.has(m.id) || !Number.isSafeInteger(m.sequence) || m.sequence<=previous ||
      typeof m.sender!=='string' || !m.sender || typeof m.text!=='string' || m.text.length>4096) throw Error('Invalid message, duplicate ID or unordered sequence');
    seen.add(m.id); previous=m.sequence;
  }
}

export function summarize(messages, model=null) {
  validate(messages);
  const summary=[], checklist=[], abstentions=[];
  const sources = new Map(messages.map(m=>[m.id,m]));
  for (const m of messages) {
    for (const line of m.text.split(/\n/u)) {
      if (ignore.test(line.trim())) continue;
      for (const text of line.trim().split(/(?<=[.!?।])\s+/u).filter(Boolean)) {
        if (ignore.test(text)) continue;
        let {label, confidence} = model ? predict(model,text) : {label:rules(text),confidence:1};
        // Exact state transitions have a deterministic meaning even when an unseen
        // acknowledgement is out of vocabulary. Linkage still requires later evidence.
        for (const [state,pattern] of [['completion',positive],['cancellation',cancel],['commitment',accept]]) {
          if (pattern.test(text)) { label=state; confidence=1; break; }
        }
        if (label==='other') continue;
        const doubt = reason => abstentions.push({source_ids:[m.id],reason});
        if (confidence < (model?.threshold ?? 0)) { doubt('low confidence'); continue; }
        if (negotiable.test(text) && label!=='request') { doubt('conflicting alternatives'); continue; }
        if (label==='request') {
          const item = assignment(text,m);
          if (!item) { doubt('unclear request'); continue; }
          if (!item.owner || (dateSuffix.test(text) && !item.deadline)) doubt('unresolved owner or deadline');
          checklist.push(item);
        }
        if (['commitment','completion','cancellation'].includes(label)) {
          const explicit = {commitment:accept, completion:positive, cancellation:cancel}[label];
          const name = m.sender_name || m.sender;
          const matches = checklist.filter(i=> (m.reply_to ? i.source_ids.includes(m.reply_to) : checklist.length===1) &&
            (i.owner===name || i.owner===m.sender || (label==='cancellation' && sources.get(i.source_ids[0]).sender===m.sender)));
          const duplicateName = messages.some(x=>x.sender!==m.sender && (x.sender_name||x.sender)===name);
          if (matches.length===1 && explicit.test(text) && !duplicateName) {
            const item=matches[0]; item.source_ids.push(m.id);
            if (label==='commitment') item.status='accepted';
            else checklist.splice(checklist.indexOf(item),1);
          } else {
            const self=text.match(/^(?:I will |I'll |मैं |main )(.+?)[.!।]*$/iu);
            if (label==='commitment' && self && !accept.test(text) && /^(?:bring|send|book|check|deliver|collect|ले आऊँ|भेजूँ|launga|bhejunga)\s/iu.test(self[1])) {
              const suffix=self[1].match(dateSuffix);
              checklist.push({task:self[1].slice(0,suffix?.index??self[1].length),owner:name,deadline:deadline(suffix?.[1],m),status:'accepted',source_ids:[m.id]});
            } else { doubt('unclear task reference'); continue; }
          }
        }
        if (label==='correction') {
          const plans=summary.filter(s=>['decision','correction'].includes(s.kind) && (m.reply_to ? s.source_ids.includes(m.reply_to) : sources.get(s.source_ids.at(-1)).sender===m.sender));
          if (plans.length!==1) { doubt('unclear correction target'); continue; }
          const plan=plans[0];
          plan.text=text; plan.kind=label; plan.source_ids.push(m.id);
          continue;
        }
        summary.push({kind:label,text,source_ids:[m.id]});
      }
    }
  }
  // Keep the newest material updates. The checklist always covers the full snapshot.
  return {snapshot:messages.map(m=>m.id),summary:summary.slice(-8),checklist,abstentions};
}

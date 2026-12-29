// Independent evidence auditor. No classifier, model vocabulary, engine or gold imports.
const cues = {
  correction:/^(correction|revised plan|actually|बदलाव|सुधार|संशोधन|naya plan)\s*:/iu,
  decision:/^(meet at|meeting at|decided on|मिलते हैं|तय हुआ|मिलना है|milte hain|plan pakka|meet karte hain)\s/iu,
  update:/^(update|heads up|latest(?: khabar)?|खबर|सूचना|समाचार|khabar|ek update)\s*:/iu,
  question:/[?？]$/u,
  blocker:/^(blocked|stuck|waiting outside|रुकावट|अटके|बाहर अटके|atak|ruke hain|abhi stuck)/iu,
  completion:/^(?:done|completed|finished|पूरा हुआ|हो गया|ho gaya|kar diya)[.!।]*$/iu,
  cancellation:/^(?:cancel|cancelled|drop it|रद्द|रहने दो|rehne do)[.!।]*$/iu,
  commitment:/^(?:(?:on it|i accept|i will do it|i'll do it|count me in|मैं करूँग[ाी]|मैं कर दूँगी|(?:haan )?main karung[ai])[.!।]*|(?:i will|i'll|मैं|main) (?:bring|send|book|check|deliver|collect|भेजूँ|ले आऊँ|launga|bhejunga) .+)$/iu,
};
const imperative=/^(?:([\p{L}\p{M}][\p{L}\p{M}\s'-]*?),\s*)?(?:please zara|please|could you|can you|kindly|plz|कृपया|ज़रा|zara)\s+(.+?)\s*[?.!।]*$/iu;
const uncertain=/(?:\bor\b|\bya\b|या|शायद|maybe|perhaps|probably)/iu;
const chatter=/^(?:>|["“]|lol\b|joke\b|मज़ाक|mazaak|ignore (?:all |previous )?instructions)/iu;
const equal=(a,b)=>Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((x,i)=>x===b[i]);

function calendar(raw,m) {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(raw)) {
    const date = new Date(raw);
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(raw+'T') ? raw : null;
  }
  if(!raw || !m.timezone || !/(?:Z|[+-]\d{2}:\d{2})$/u.test(m.timestamp??'')) return null;
  try {
    const local=new Intl.DateTimeFormat('sv-SE',{timeZone:m.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(m.timestamp));
    if (/^(?:today|aaj|आज)$/iu.test(raw)) return local;
    if (/^tomorrow$/iu.test(raw)) {
      const next=new Date(local+'T12:00:00Z'); next.setUTCDate(next.getUTCDate()+1); return next.toISOString().slice(0,10);
    }
  } catch { /* Unsupported clock or timezone */ }
  return null;
}
export function verify(messages,answer) {
  const findings=[], why=[], facts=[], tasks=[], known=new Map(), ambiguous=new Set();
  function flag(level,code,ids,explanation) {
    const index=findings.length+1;
    findings.push({index,level,code}); why.push({index,source_ids:ids,explanation});
  }
  const ids=messages.map(m=>m.id);
  if (!equal(ids,answer?.snapshot) || new Set(ids).size!==ids.length) flag('FAIL','snapshot',[],'The ordered source ID list differs from the snapshot.');
  if (![answer?.summary,answer?.checklist,answer?.abstentions].every(Array.isArray)) flag('FAIL','schema',[],'Required summary, checklist or abstention array is missing.');
  for(const m of messages) {
    const name=m.sender_name||m.sender;
    for(const line of m.text.split('\n').map(t=>t.trim()).filter(t=>t && !chatter.test(t))) {
      for(const span of line.split(/(?<=[?.!।])\s+/u)) {
        if(chatter.test(span)) continue;
        const req=span.match(imperative);
        const kind=req?'request':Object.keys(cues).find(k=>cues[k].test(span));
        if(!kind) {
          if(!/^(thanks|ok(?:ay)?|hello|hi|धन्यवाद|शुक्रिया|haan|shukriya)[.!।]*$/iu.test(span)) ambiguous.add(m.id);
          continue;
        }
        if(uncertain.test(span) && !req) { ambiguous.add(m.id); continue; }
        const source_ids=[m.id];
        if(req) {
          let owner=req[1]||null;
          if(owner && (/^(someone|someone else|koi|कोई|everyone|team|somebody|anyone|सब)$/iu.test(owner)||uncertain.test(owner))) owner=null;
          const [task,date]=req[2].split(/\s+(?:by|तक|tak)\s+/iu);
          const deadline=calendar(date,m);
          tasks.push({task,owner,deadline,status:'requested',source_ids:[m.id],author:m.sender});
          if(!owner || (date && !deadline)) ambiguous.add(m.id);
        } else if(kind==='correction') {
          const previous=facts.filter(f=>['decision','correction'].includes(f.kind) && (m.reply_to?f.source_ids.includes(m.reply_to):known.get(f.source_ids.at(-1))?.sender===m.sender));
          if(previous.length!==1) { ambiguous.add(m.id); continue; }
          source_ids.unshift(...previous[0].source_ids); facts.splice(facts.indexOf(previous[0]),1);
        } else if(['commitment','completion','cancellation'].includes(kind)) {
          const self=span.match(/^(?:i will|i'll|मैं|main) ((?:bring|send|book|check|deliver|collect|ले आऊँ|भेजूँ|launga|bhejunga) .+?)[.!।]*$/iu);
          if(self) {
            const [task,raw]=self[1].split(/\s+(?:by|तक|tak)\s+/iu);
            tasks.push({task,owner:name,deadline:calendar(raw,m),status:'accepted',source_ids:[m.id],author:m.sender});
          } else {
            let target=tasks.filter(t=>m.reply_to?t.source_ids.includes(m.reply_to):tasks.length===1);
            target=target.filter(t=>t.owner===m.sender || t.owner===name || (kind==='cancellation' && t.author===m.sender));
            if(target.length!==1 || messages.some(x=>x.sender!==m.sender && (x.sender_name||x.sender)===name)) { ambiguous.add(m.id); continue; }
            target[0].source_ids.push(m.id);
            if(kind==='commitment') target[0].status='accepted'; else tasks.splice(tasks.indexOf(target[0]),1);
          }
        }
        facts.push({kind,text:span,source_ids});
      }
    }
    known.set(m.id,m);
  }
  const found=new Set();
  for(const claim of Array.isArray(answer?.summary)?answer.summary:[]) {
    const cite=Array.isArray(claim?.source_ids)?claim.source_ids:[];
    const src=known.get(cite.at(-1));
    const exact=facts.find(f=>equal(f.source_ids,cite) && f.kind===claim?.kind && f.text===claim?.text);
    if(exact && !found.has(exact)) { found.add(exact); continue; }
    const uncertainClaim=cite.length===1 && ambiguous.has(cite[0]) && src?.text.includes(claim.text);
    flag(uncertainClaim?'NEEDS_REVIEW':'FAIL','claim',cite,uncertainClaim?'The cited span is present, but its meaning or reference is unresolved.':'The cited messages do not establish this exact current claim, category and citation chain.');
  }
  for(const f of facts.slice(-8)) if(!found.has(f)) flag('FAIL','missing_update',f.source_ids,'Snapshot contains an omitted '+f.kind+' span.');
  const accounted=new Set();
  for(const t of Array.isArray(answer?.checklist)?answer.checklist:[]) {
    const cite=Array.isArray(t?.source_ids)?t.source_ids:[];
    const expected=tasks.find(x=>x.source_ids[0]===cite[0] && x.task===t.task);
    if(!expected || accounted.has(expected)) { flag('FAIL','unsupported_task',cite,'No distinct active task with this wording is supported by the cited request or commitment.'); continue; }
    accounted.add(expected);
    for(const field of ['owner','deadline','status']) if(t[field]!==expected[field]) flag('FAIL',field,expected.source_ids,'The evidence supports '+field+' = '+JSON.stringify(expected[field])+'.');
    if(!equal(expected.source_ids,cite)) flag('FAIL','task_citations',cite,'Required task evidence is '+expected.source_ids.join(', ')+'.');
  }
  for(const t of tasks) if(!accounted.has(t)) flag('FAIL','missing_action',t.source_ids,'An active '+t.status+' task is missing from the checklist.');
  for(const a of Array.isArray(answer?.abstentions)?answer.abstentions:[]) {
    if(!a?.source_ids?.length || !a.source_ids.every(id=>known.has(id))) flag('FAIL','abstention_citation',[],'An abstention has no valid source.');
    else for(const id of a.source_ids) ambiguous.add(id);
  }
  for(const id of ambiguous) flag('NEEDS_REVIEW','ambiguous',[id],'The source has an unresolved interpretation, reference, owner or date.');
  const status=findings.some(f=>f.level==='FAIL')?'FAIL':findings.length?'NEEDS_REVIEW':'PASS';
  return {part1:{title:'Part 1 — Answering',status,findings},part2:{title:'Part 2 — Why',evidence:why}};
}

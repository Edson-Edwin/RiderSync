import { useEffect, useRef, useState } from 'react';
import { eventsApi } from '../../api';
import { localScheduleInstants } from './eventSchedule';
import { preservedVenueInstant, venueScheduleFields, venueWallTime } from './venueClock';

const boundaries = ['start', 'end'];

function getSlots(form, hasEnd, saved, projection, reviews, selections) {
  return Object.fromEntries(boundaries.map(name => {
    const fields = { date: form[`${name}_date`], time: form[`${name}_time`] };
    const zone = form.venue_time_zone;
    const wall = (name === 'start' || hasEnd) ? venueWallTime(fields.date, fields.time) : null;
    const key = wall && `${zone}|${wall}`;
    const anchor = projection?.zone === zone && projection[name] ? projection[name] :
      saved?.venue_time_zone === zone ? { instant: saved?.[`${name}_at`], venue_time: saved?.[`venue_${name}_at`] } : null;
    const known = wall && anchor && preservedVenueInstant(fields, anchor.instant, zone, anchor.venue_time);
    const candidates = known ? [anchor] : key && reviews[name]?.key === key ? reviews[name].candidates : null;
    const selection = selections[name]?.key === key ? selections[name].instant : null;
    return [name, { key, wall, candidates, selected: candidates?.length === 1 ? candidates[0] : candidates?.find(choice => choice.instant === selection) }];
  }));
}

function resolverCandidates(response, name) {
  const values = response?.[name];
  if (!Array.isArray(values) || values.some(value => !Number.isFinite(Date.parse(value?.instant)) || !value?.venue_time)) {
    throw new Error('The venue time could not be confirmed. Try again.');
  }
  return values;
}

export default function useEventVenueTime(form, hasEnd, saved) {
  const [reviews, setReviews] = useState({});
  const [selections, setSelections] = useState({});
  const [projection, setProjection] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const zone = form.venue_time_zone;
  const slots = getSlots(form, hasEnd, saved, projection, reviews, selections);

  async function resolve(input) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    try {
      const result = await eventsApi.resolveVenueSchedule(input, controller.signal);
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return result;
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  async function review() {
    const unresolved = boundaries.filter(name => slots[name].wall && !slots[name].candidates);
    const next = { ...slots };
    if (unresolved.length) {
      const input = { venue_time_zone: zone };
      for (const name of unresolved) input[`${name}_local`] = slots[name].wall;
      const response = await resolve(input);
      const updates = {};
      for (const name of unresolved) {
        const candidates = resolverCandidates(response, name);
        updates[name] = { key: slots[name].key, candidates };
        next[name] = { ...slots[name], candidates, selected: candidates.length === 1 ? candidates[0] : null };
      }
      setReviews(previous => ({ ...previous, ...updates }));
    }
    return next;
  }

  async function changeZone(nextZone) {
    const current = zone ? await review() : null;
    const legacy = !zone ? localScheduleInstants(form, hasEnd, saved) : null;
    const input = { venue_time_zone: nextZone };
    for (const name of boundaries) {
      if (name === 'end' && !hasEnd) continue;
      const instant = zone ? current[name].selected?.instant : legacy[name];
      if (!instant && current?.[name].candidates?.length > 1) {
        throw Object.assign(new Error(`Choose which ${name} time to keep before changing the venue time zone.`), { field: `${name}_at` });
      }
      if (instant) input[`${name}_instant`] = instant;
    }
    const response = await resolve(input);
    const nextProjection = { zone: nextZone };
    const fields = { venue_time_zone: nextZone };
    for (const name of boundaries) {
      const instant = input[`${name}_instant`];
      if (!instant) continue;
      const candidates = resolverCandidates(response, name);
      if (candidates.length !== 1) throw new Error('The venue time could not be confirmed. Try again.');
      const projected = venueScheduleFields(instant, nextZone, candidates[0].venue_time);
      if (!projected.date || !projected.time) throw new Error('The venue time could not be confirmed. Try again.');
      nextProjection[name] = { instant, venue_time: candidates[0].venue_time };
      fields[`${name}_date`] = projected.date;
      fields[`${name}_time`] = projected.time;
    }
    setProjection(nextProjection);
    setReviews({});
    setSelections({});
    return fields;
  }

  function select(name, instant) {
    setSelections(previous => ({ ...previous, [name]: { key: slots[name].key, instant } }));
  }

  return { busy, slots, review, changeZone, select };
}

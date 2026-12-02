export const STORAGE_KEY = 'winter-visit-companion.v1';
export const VERSION = 1;
export const newId = () => globalThis.crypto.randomUUID();
export const emptyState = () => ({ version: VERSION, profile: null, visits: [], notes: [], summaries: {}, savedEntrances: [], packingTemplates: [], meetingPoints: [] });

export function validTimezone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return typeof zone === 'string' && zone.length > 0; }
  catch { return false; }
}

export function todayIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = key => parts.find(x => x.type === key).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function dayLabel(date, options = {}) {
  return new Intl.DateTimeFormat('en', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', ...options }).format(new Date(`${date}T12:00:00Z`));
}

export function clockLabel(time) {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export const nextVisit = state => state.visits.find(visit => visit.status === 'planned');

export function visitNotes(state) {
  const mostRecent = state.visits.filter(v => v.status === 'done').slice().reverse().sort((a,b) => (b.completedDate || b.date).localeCompare(a.completedDate || a.date))[0];
  const cutoff = mostRecent?.completedDate || mostRecent?.date;
  const closed = new Set(mostRecent?.closedNoteIds);
  return state.notes.filter(note => note.discuss || !cutoff || note.date > cutoff || (note.date === cutoff && !closed.has(note.id))).sort((a, b) => a.date.localeCompare(b.date));
}

const string = (v, max, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max;
const date = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const time = v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const id = v => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !['__proto__', 'prototype', 'constructor'].includes(v);
const lat = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 90;
const lon = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 180;

function clinicData(v) {
  if (!v || !string(v.name, 160, 1) || !string(v.address, 320) || !validTimezone(v.timezone) || !lat(v.lat) || !lon(v.lon)) throw new Error('The clinic details are not valid.');
  return { name: v.name, address: v.address, lat: v.lat, lon: v.lon, timezone: v.timezone };
}

export function clinicKey(clinic) {
  const place = (clinic.address && clinic.address !== 'Pin added by you' ? clinic.address : clinic.name)
    .replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ').trim().toLowerCase().slice(0, 320) || 'clinic';
  return JSON.stringify([clinic.lat, clinic.lon, place]);
}

const MAX_SAVED_ENTRANCES = 200;

function savedEntranceData(v) {
  const name = typeof v?.name === 'string' ? v.name.trim() : '';
  if (!string(name, 100, 1) || /[\p{Cc}\p{Cs}]/u.test(name) || !lat(v?.lat) || !lon(v?.lon)) throw new Error('The saved entrance is not valid.');
  return { name, lat: v.lat, lon: v.lon };
}

export function getSavedEntrance(state, clinic) {
  return state.savedEntrances.find(entry => entry.clinicKey === clinicKey(clinic)) ?? null;
}

export function setSavedEntrance(state, clinic, entrance) {
  const key = clinicKey(clinic);
  const remaining = state.savedEntrances.filter(entry => entry.clinicKey !== key);
  if (entrance === null) state.savedEntrances = remaining;
  else state.savedEntrances = [...remaining.slice(1 - MAX_SAVED_ENTRANCES), { clinicKey: key, ...savedEntranceData(entrance) }];
}

const MAX_PACKING_TEMPLATES = 200;
const MAX_PACKING_ITEMS = 30;
const MAX_CHECKED_PACKING_ITEMS = 100;
const DEFAULT_PACKING_ITEMS = [
  { id: 'documents', label: 'Documents' },
  { id: 'charger', label: 'Phone charger' },
  { id: 'gloves', label: 'Warm gloves' }
];

const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const minutes = v => Number.isInteger(v) && v >= 0 && v <= 1440;

export function normalizeLeaveBy(v) {
  if (!record(v) || !minutes(v.travelMinutes) || !minutes(v.snowMinutes) || !minutes(v.checkInMinutes)) throw new Error('The leave-by settings are not valid.');
  return { travelMinutes: v.travelMinutes, snowMinutes: v.snowMinutes, checkInMinutes: v.checkInMinutes };
}

export function normalizePostVisitNote(v) {
  if (!record(v) || !string(v.discussed, 1500) || !string(v.tasks, 1500) || !string(v.unclear, 1500)) throw new Error('The post-visit note is not valid.');
  return { discussed: v.discussed, tasks: v.tasks, unclear: v.unclear };
}

function normalizeClinicKey(key, error) {
  if (!string(key, 800, 1)) throw new Error(error);
  let parts;
  try { parts = JSON.parse(key); } catch { throw new Error(error); }
  if (!Array.isArray(parts) || parts.length !== 3 || !lat(parts[0]) || !lon(parts[1]) || !string(parts[2], 320, 1)) throw new Error(error);
  return JSON.stringify(parts);
}

const packingClinicKey = key => normalizeClinicKey(key, 'The packing list has no valid clinic.');
const meetingPointClinicKey = key => normalizeClinicKey(key, 'The meeting point has no valid clinic.');

function meetingPointData(v) {
  if (!record(v) || typeof v.label !== 'string' || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(v.label) || !lat(v.lat) || !lon(v.lon)) throw new Error('The meeting point is not valid.');
  const label = v.label.trim();
  if (!string(label, 150, 1)) throw new Error('The meeting point label must contain 1–150 characters.');
  return { lat: v.lat, lon: v.lon, label };
}

export function getMeetingPoint(state, clinic) {
  const key = clinicKey(clinic);
  const point = state.meetingPoints?.find(entry => entry.clinicKey === key);
  return point ? { ...point } : null;
}

export function setMeetingPoint(state, clinic, pointOrNull) {
  const key = meetingPointClinicKey(clinicKey(clinic));
  const remaining = (state.meetingPoints ?? []).filter(entry => entry.clinicKey !== key);
  state.meetingPoints = pointOrNull === null ? remaining : [...remaining, { clinicKey: key, ...meetingPointData(pointOrNull) }];
}

function packingItemsData(v) {
  if (!Array.isArray(v) || v.length > MAX_PACKING_ITEMS) throw new Error('The packing items are not valid.');
  const items = Array.from(v, item => {
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    if (!record(item) || !id(item.id) || !string(label, 100, 1) || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(label)) throw new Error('A packing item is not valid.');
    return { id: item.id, label };
  });
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('The packing items have duplicate IDs.');
  return items;
}

function packingData(v) {
  if (!record(v) || !Array.isArray(v.checkedItemIds) || v.checkedItemIds.length > MAX_CHECKED_PACKING_ITEMS) throw new Error('The checked packing items are not valid.');
  const checked = [...v.checkedItemIds];
  if (!checked.every(id)) throw new Error('The checked packing items are not valid.');
  return { clinicKey: packingClinicKey(v.clinicKey), checkedItemIds: [...new Set(checked)] };
}

export function getPackingItems(state, clinic) {
  const key = clinicKey(clinic);
  const template = state.packingTemplates?.find(entry => entry.clinicKey === key);
  return (template?.items ?? DEFAULT_PACKING_ITEMS).map(item => ({ ...item }));
}

export function setPackingItems(state, clinic, items) {
  const key = packingClinicKey(clinicKey(clinic));
  const remaining = (state.packingTemplates ?? []).filter(entry => entry.clinicKey !== key);
  state.packingTemplates = [...remaining.slice(1 - MAX_PACKING_TEMPLATES), { clinicKey: key, items: packingItemsData(items) }];
}

export function checkedPackingItems(visit, clinic) {
  const key = clinicKey(clinic);
  return visit?.packing?.clinicKey === key ? [...visit.packing.checkedItemIds] : [];
}

export function setPackingChecked(visit, clinic, itemId, checked) {
  if (!id(itemId) || typeof checked !== 'boolean') throw new Error('The checked packing item is not valid.');
  const key = clinicKey(clinic);
  const ids = new Set(visit.packing?.clinicKey === key ? visit.packing.checkedItemIds : []);
  if (checked) ids.add(itemId);
  else ids.delete(itemId);
  visit.packing = packingData({ clinicKey: key, checkedItemIds: [...ids] });
}

export function checkSummary(v) {
  if (!v || !string(v.overview, 2000, 1)) throw new Error('The summary is not valid.');
  const result = { overview: v.overview };
  for (const name of ['timeline', 'patterns', 'questions']) {
    if (!Array.isArray(v[name]) || v[name].length > 20) throw new Error('The summary is not valid.');
    result[name] = v[name].map(row => {
      if (!row || !string(row.text, 650, 1) || !Array.isArray(row.noteIds) || row.noteIds.length > 30 || !row.noteIds.every(id)) throw new Error('The summary is not valid.');
      return { text: row.text, noteIds: [...row.noteIds] };
    });
  }
  return result;
}

export function validateBackup(v) {
  if (!v || v.version !== VERSION || !Array.isArray(v.visits) || !Array.isArray(v.notes) || v.visits.length > 500 || v.notes.length > 1500) throw new Error('This is not a supported Winter Visit backup.');
  if (!v.profile || !string(v.profile.name, 70, 1)) throw new Error('The backup has no valid profile.');
  const profile = { name: v.profile.name, clinic: clinicData(v.profile.clinic) };
  const visits = v.visits.map(x => {
    if (!x || !id(x.id) || !date(x.date) || !time(x.time) || !['planned', 'done'].includes(x.status) || !(x.completedDate == null || date(x.completedDate))) throw new Error('The backup has an invalid visit.');
    if (x.closedNoteIds !== undefined && (!Array.isArray(x.closedNoteIds) || x.closedNoteIds.length > 1500 || !x.closedNoteIds.every(id))) throw new Error('The backup has invalid visit notes.');
    return {
      id: x.id, date: x.date, time: x.time, status: x.status, completedDate: x.completedDate ?? null,
      ...(x.closedNoteIds ? { closedNoteIds: [...new Set(x.closedNoteIds)] } : {}),
      ...(x.leaveBy !== undefined ? { leaveBy: normalizeLeaveBy(x.leaveBy) } : {}),
      ...(x.packing !== undefined ? { packing: packingData(x.packing) } : {}),
      ...(x.status === 'done' && x.postVisitNote !== undefined ? { postVisitNote: normalizePostVisitNote(x.postVisitNote) } : {})
    };
  });
  if (visits.filter(x => x.status === 'planned').length > 1 || new Set(visits.map(x => x.id)).size !== visits.length) throw new Error('The backup has duplicate visits.');
  const notes = v.notes.map(x => {
    if (!x || !id(x.id) || !date(x.date) || !string(x.category, 50) || !string(x.text, 1500, 1) || !string(x.question, 600) || typeof x.discuss !== 'boolean') throw new Error('The backup has an invalid note.');
    return { id: x.id, date: x.date, category: x.category, text: x.text, question: x.question, discuss: x.discuss };
  });
  if (new Set(notes.map(x => x.id)).size !== notes.length) throw new Error('The backup has duplicate notes.');
  if (!v.summaries || typeof v.summaries !== 'object' || Array.isArray(v.summaries)) throw new Error('The backup has invalid summaries.');
  const summaries = Object.fromEntries(Object.entries(v.summaries).map(([key, value]) => {
    if (!id(key) || !visits.some(visit => visit.id === key)) throw new Error('The backup has an invalid summary.');
    return [key, checkSummary(value)];
  }));
  const rawEntrances = v.savedEntrances === undefined ? [] : v.savedEntrances;
  if (!Array.isArray(rawEntrances) || rawEntrances.length > MAX_SAVED_ENTRANCES) throw new Error('The backup has invalid saved entrances.');
  const savedEntrances = rawEntrances.map(entry => {
    if (!string(entry?.clinicKey, 800, 1)) throw new Error('The saved entrance has no valid clinic.');
    const parts = JSON.parse(entry.clinicKey);
    if (!Array.isArray(parts) || parts.length !== 3 || !lat(parts[0]) || !lon(parts[1]) || !string(parts[2], 500, 1)) throw new Error('The saved entrance has no valid clinic.');
    return { clinicKey: JSON.stringify(parts), ...savedEntranceData(entry) };
  });
  if (new Set(savedEntrances.map(entry => entry.clinicKey)).size !== savedEntrances.length) throw new Error('The backup has duplicate saved entrances.');
  const rawTemplates = v.packingTemplates === undefined ? [] : v.packingTemplates;
  if (!Array.isArray(rawTemplates) || rawTemplates.length > MAX_PACKING_TEMPLATES) throw new Error('The backup has invalid packing templates.');
  const packingTemplates = Array.from(rawTemplates, entry => ({ clinicKey: packingClinicKey(entry?.clinicKey), items: packingItemsData(entry.items) }));
  if (new Set(packingTemplates.map(entry => entry.clinicKey)).size !== packingTemplates.length) throw new Error('The backup has duplicate packing templates.');
  const rawMeetingPoints = v.meetingPoints === undefined ? [] : v.meetingPoints;
  if (!Array.isArray(rawMeetingPoints)) throw new Error('The backup has invalid meeting points.');
  const meetingPoints = Array.from(rawMeetingPoints, entry => ({ clinicKey: meetingPointClinicKey(entry?.clinicKey), ...meetingPointData(entry) }));
  if (new Set(meetingPoints.map(entry => entry.clinicKey)).size !== meetingPoints.length) throw new Error('The backup has duplicate meeting points.');
  return { version: VERSION, profile, visits, notes, summaries, savedEntrances, packingTemplates, meetingPoints };
}

export function loadState(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? { state: validateBackup(JSON.parse(raw)), warning: '' } : { state: emptyState(), warning: '' };
  } catch { return { state: emptyState(), warning: 'Saved data could not be opened. You can restore a backup.' }; }
}

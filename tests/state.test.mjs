import test from 'node:test';
import assert from 'node:assert/strict';
import { testState as demoState } from './state-fixture.mjs';
import {
  emptyState, todayIn, clockLabel, clinicKey, validateBackup, visitNotes, loadState, getSavedEntrance, setSavedEntrance,
  getPackingItems, setPackingItems, checkedPackingItems, setPackingChecked, normalizeLeaveBy, normalizePostVisitNote,
  getMeetingPoint, setMeetingPoint
} from '../public/state.mjs';

test('calendar day is read in the clinic time zone', () => {
  const now = new Date('2026-12-26T20:00:00Z');
  assert.equal(todayIn('Asia/Omsk', now), '2026-12-27');
  assert.equal(todayIn('Europe/Riga', now), '2026-12-26');
  assert.equal(clockLabel('00:05'), '12:05 AM');
});

test('demo always shows a visit today and uses independent notes', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  const s = demoState(now);
  assert.equal(s.visits[0].date, '2026-12-27');
  assert.equal(s.notes.length, 3);
  s.notes[0].text = 'edited';
  assert.notEqual(demoState(now).notes[0].text, 'edited');
});

test('visit notes omit older entries unless they are marked for discussion', () => {
  const s = demoState();
  s.notes.forEach(n => { n.discuss = n.id === 'd1'; });
  s.visits.push({ id: 'old', date: '2026-12-23', time: '14:30', status: 'done', completedDate: '2026-12-23' });
  assert.deepEqual(visitNotes(s).map(n => n.id), ['d1', 'd3']);
});

test('new notes on the same day as a completed visit are not confused with closed notes', () => {
  const s = demoState();
  s.notes.forEach(n => { n.discuss = false; });
  s.notes.push({ ...s.notes[2], id: 'later' });
  s.visits.push({ id: 'old', date: '2026-12-24', time: '14:30', status: 'done', completedDate: '2026-12-24', closedNoteIds: ['d1', 'd2', 'd3'] });
  assert.deepEqual(visitNotes(validateBackup(s)).map(n => n.id), ['later']);
  s.notes[2].discuss = true;
  assert.deepEqual(visitNotes(s).map(n => n.id), ['d3', 'later']);
});

test('backup normalizes data and excludes unrelated properties', () => {
  const source = { ...demoState(), secret: 'must not restore', profile: { ...demoState().profile, extra: 9 } };
  const valid = validateBackup(JSON.parse(JSON.stringify(source)));
  assert.deepEqual(valid.profile, demoState().profile);
  assert.equal('secret' in valid, false);
  assert.equal(valid.notes.length, 3);
});

test('backup rejects invalid dates, duplicate IDs and more than one planned visit', () => {
  const invalidDate = demoState();
  invalidDate.visits[0].date = '2026-02-30';
  assert.throws(() => validateBackup(invalidDate), /invalid visit/);
  const duplicate = demoState();
  duplicate.notes.push({ ...duplicate.notes[0] });
  assert.throws(() => validateBackup(duplicate), /duplicate notes/);
  const multi = demoState();
  multi.visits.push({ ...multi.visits[0], id: 'again' });
  assert.throws(() => validateBackup(multi), /duplicate visits/);
});

test('old backups work and saved entrances survive a round trip without mixing clinics', () => {
  const state = demoState();
  delete state.savedEntrances;
  const restored = validateBackup(state);
  const a = restored.profile.clinic;
  const b = { ...a, lon: a.lon + 0.005 };
  assert.deepEqual(restored.savedEntrances, []);
  setSavedEntrance(restored, a, { name: ' Side door next to the drop-off ', lat: 56.951, lon: 24.103 });
  setSavedEntrance(restored, b, { name: 'Main door', lat: 56.955, lon: 24.109 });
  const roundTrip = validateBackup(JSON.parse(JSON.stringify(restored)));
  assert.equal(getSavedEntrance(roundTrip, a).name, 'Side door next to the drop-off');
  assert.equal(getSavedEntrance(roundTrip, b).name, 'Main door');
  setSavedEntrance(roundTrip, a, { name: 'East door', lat: 56.951, lon: 24.103 });
  assert.equal(roundTrip.savedEntrances.length, 2);
  setSavedEntrance(roundTrip, a, null);
  assert.equal(getSavedEntrance(roundTrip, a), null);
  assert.equal(getSavedEntrance(roundTrip, b).name, 'Main door');
});

test('backups reject invalid or duplicate saved entrances', () => {
  const state = demoState();
  const clinic = state.profile.clinic;
  assert.throws(() => setSavedEntrance(state, clinic, { name: '', lat: 0, lon: 0 }), /entrance/);
  assert.throws(() => setSavedEntrance(state, clinic, { name: 'Door', lat: 91, lon: 0 }), /entrance/);
  setSavedEntrance(state, clinic, { name:'Door', lat:56.952, lon:24.103 });
  assert.throws(() => validateBackup({ ...state, savedEntrances: [state.savedEntrances[0], state.savedEntrances[0]] }), /duplicate saved entrances/);
});

test('older v1 backups load without optional visit fields, packing templates or meeting points', () => {
  const source = demoState();
  delete source.packingTemplates;
  delete source.meetingPoints;
  assert.equal(getMeetingPoint(source, source.profile.clinic), null);
  const { state, warning } = loadState({ getItem: () => JSON.stringify(source) });
  assert.equal(warning, '');
  assert.equal(state.version, 1);
  assert.deepEqual(state.packingTemplates, []);
  assert.deepEqual(state.meetingPoints, []);
  assert.deepEqual(state.visits, source.visits);
});

test('meeting points round-trip, replace or clear only the matching clinic, and keep only known fields', () => {
  const source = demoState();
  const a = source.profile.clinic;
  const b = { ...a, lon: a.lon + 0.005 };
  assert.deepEqual(emptyState().meetingPoints, []);
  const input = { lat: 90, lon: -180, label: ' A ', clinicKey: clinicKey(b), extra: true };
  setMeetingPoint(source, a, input);
  input.label = 'Changed';
  const expectedA = { clinicKey: clinicKey(a), lat: 90, lon: -180, label: 'A' };
  assert.deepEqual(getMeetingPoint(source, a), expectedA);
  getMeetingPoint(source, a).label = 'Changed again';
  assert.equal(getMeetingPoint(source, b), null);

  const expectedB = { clinicKey: clinicKey(b), lat: -90, lon: 180, label: 'x'.repeat(150) };
  source.meetingPoints.push({ ...expectedB, clinicKey: ` ${expectedB.clinicKey} `, extra: true });
  const { state, warning } = loadState({ getItem: () => JSON.stringify(source) });
  assert.equal(warning, '');
  assert.deepEqual(state.meetingPoints, [expectedA, expectedB]);
  setMeetingPoint(state, a, { lat: 0, lon: 0, label: 'New spot' });
  assert.equal(state.meetingPoints.length, 2);
  assert.deepEqual(getMeetingPoint(state, a), { clinicKey: clinicKey(a), lat: 0, lon: 0, label: 'New spot' });
  setMeetingPoint(state, a, null);
  assert.equal(getMeetingPoint(state, a), null);
  assert.deepEqual(state.meetingPoints, [expectedB]);
});

test('meeting point validation rejects invalid labels, coordinates, clinic keys and duplicates', () => {
  const state = demoState();
  const clinic = state.profile.clinic;
  const key = clinicKey(clinic);
  const point = { lat: 0, lon: 0, label: 'Lobby' };
  setMeetingPoint(state, clinic, point);
  for (const invalid of [
    {}, { ...point, lat: 91 }, { ...point, lat: NaN }, { ...point, lat: '0' },
    { ...point, lon: -181 }, { ...point, lon: Infinity },
    ...['', ' ', 'x'.repeat(151), 'A\nB', 'A\r', 'A\u2028B', 'A\u2029B', null].map(label => ({ ...point, label }))
  ]) {
    assert.throws(() => setMeetingPoint(state, clinic, invalid), /meeting point/i);
    assert.throws(() => validateBackup({ ...state, meetingPoints: [{ clinicKey: key, ...invalid }] }), /meeting point/i);
  }
  assert.deepEqual(state.meetingPoints, [{ clinicKey: key, ...point }]);
  for (const badKey of [undefined, 'not JSON', '[91,0,"clinic"]', '[0,181,"clinic"]', '[0,0,""]', '[0,0]']) {
    assert.throws(() => validateBackup({ ...state, meetingPoints: [{ ...point, clinicKey: badKey }] }), /valid clinic/i);
  }
  assert.throws(() => validateBackup({ ...state, meetingPoints: null }), /invalid meeting points/i);
  assert.throws(() => validateBackup({ ...state, meetingPoints: [...state.meetingPoints, { ...point, clinicKey: ` ${key} ` }] }), /duplicate meeting points/i);
});

test('leave-by requires integer minute values in range and returns only the known fields', () => {
  const expected = { travelMinutes: 0, snowMinutes: 1440, checkInMinutes: 15 };
  const source = { ...expected, extra: true };
  const normalized = normalizeLeaveBy(source);
  assert.deepEqual(normalized, expected);
  source.travelMinutes = 12;
  assert.equal(normalized.travelMinutes, 0);
  for (const key of Object.keys(expected)) {
    for (const bad of [-1, 1441, 1.5, NaN, Infinity, '15', null, undefined]) {
      assert.throws(() => normalizeLeaveBy({ ...expected, [key]: bad }), /leave-by/i);
    }
  }
});

test('post-visit notes preserve multiline text, enforce field lengths and return copies', () => {
  const expected = { discussed: ' First line\nSecond line ', tasks: '', unclear: 'x'.repeat(1500) };
  const source = { ...expected, extra: true };
  const normalized = normalizePostVisitNote(source);
  assert.deepEqual(normalized, expected);
  source.discussed = 'Changed';
  assert.equal(normalized.discussed, expected.discussed);
  for (const key of Object.keys(expected)) {
    for (const bad of ['x'.repeat(1501), null, undefined, 3]) {
      assert.throws(() => normalizePostVisitNote({ ...expected, [key]: bad }), /post-visit note/i);
    }
  }
});

test('packing templates are copied and isolated by clinic, and empty templates override defaults', () => {
  const state = demoState();
  const a = state.profile.clinic;
  const b = { ...a, lon: a.lon + 0.005 };
  const defaults = [
    { id: 'documents', label: 'Documents' },
    { id: 'charger', label: 'Phone charger' },
    { id: 'gloves', label: 'Warm gloves' }
  ];
  const initial = getPackingItems(state, a);
  assert.deepEqual(initial, defaults);
  initial[0].label = 'Changed';
  initial.pop();
  assert.deepEqual(getPackingItems(state, b), defaults);

  const custom = [{ id: 'documents', label: ' Referral ', extra: true }];
  setPackingItems(state, a, custom);
  custom[0].label = 'Changed';
  const stored = getPackingItems(state, a);
  assert.deepEqual(stored, [{ id: 'documents', label: 'Referral' }]);
  stored[0].label = 'Changed again';
  assert.deepEqual(getPackingItems(state, b), defaults);
  setPackingItems(state, b, []);
  const restored = validateBackup(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(getPackingItems(restored, a), [{ id: 'documents', label: 'Referral' }]);
  assert.deepEqual(getPackingItems(restored, b), []);
  setPackingItems(restored, a, []);
  assert.equal(restored.packingTemplates.length, 2);
  assert.deepEqual(getPackingItems(restored, a), []);
});

test('packing checks do not carry across clinics or visits even for shared item IDs', () => {
  const state = demoState();
  const a = state.profile.clinic;
  const b = { ...a, lon: a.lon + 0.005 };
  const [visit] = state.visits;
  assert.deepEqual(checkedPackingItems(visit, a), []);
  setPackingChecked(visit, a, 'documents', true);
  setPackingChecked(visit, a, 'documents', true);
  setPackingChecked(visit, a, 'charger', true);
  assert.deepEqual(checkedPackingItems(visit, a), ['documents', 'charger']);
  checkedPackingItems(visit, a).pop();
  assert.deepEqual(checkedPackingItems(visit, a), ['documents', 'charger']);
  assert.deepEqual(checkedPackingItems(visit, b), []);
  assert.deepEqual(checkedPackingItems(demoState().visits[0], a), []);

  setPackingChecked(visit, b, 'documents', true);
  const [restored] = validateBackup(JSON.parse(JSON.stringify(state))).visits;
  assert.deepEqual(checkedPackingItems(restored, a), []);
  assert.deepEqual(checkedPackingItems(restored, b), ['documents']);
  setPackingChecked(restored, b, 'documents', false);
  assert.deepEqual(checkedPackingItems(restored, b), []);
});

test('v1 backups copy optional visit details and include notes only on completed visits', () => {
  const source = demoState();
  const [planned] = source.visits;
  planned.leaveBy = { travelMinutes: 15, snowMinutes: 10, checkInMinutes: 5, extra: true };
  planned.packing = { clinicKey: clinicKey(source.profile.clinic), checkedItemIds: ['documents', 'documents'], extra: true };
  planned.postVisitNote = { discussed: 'Do not back up a planned note', tasks: '', unclear: '' };
  const completed = { ...planned, id: 'completed', status: 'done', postVisitNote: { discussed: 'One\nTwo', tasks: '', unclear: 'Follow-up?', extra: true } };
  source.visits.push(completed);

  const restored = validateBackup(source);
  const [restoredPlanned, restoredCompleted] = restored.visits;
  assert.equal(restored.version, 1);
  assert.equal(Object.hasOwn(restoredPlanned, 'postVisitNote'), false);
  assert.deepEqual(restoredCompleted.postVisitNote, { discussed: 'One\nTwo', tasks: '', unclear: 'Follow-up?' });
  assert.deepEqual(restoredPlanned.leaveBy, { travelMinutes: 15, snowMinutes: 10, checkInMinutes: 5 });
  assert.deepEqual(restoredPlanned.packing, { clinicKey: planned.packing.clinicKey, checkedItemIds: ['documents'] });
  planned.leaveBy.travelMinutes = 20;
  planned.packing.checkedItemIds.length = 0;
  completed.postVisitNote.tasks = 'Changed';
  assert.equal(restoredPlanned.leaveBy.travelMinutes, 15);
  assert.deepEqual(restoredPlanned.packing.checkedItemIds, ['documents']);
  assert.equal(restoredCompleted.postVisitNote.tasks, '');
  assert.deepEqual(validateBackup(JSON.parse(JSON.stringify(restored))), restored);

  assert.throws(() => validateBackup({ ...source, visits: [{ ...planned, leaveBy: {} }] }), /leave-by/i);
  assert.throws(() => validateBackup({ ...source, visits: [{ ...completed, postVisitNote: {} }] }), /post-visit note/i);
});

test('packing validation rejects malformed and oversized lists and duplicate templates or item IDs', () => {
  const source = demoState();
  const clinic = source.profile.clinic;
  const key = clinicKey(clinic);
  const item = { id: 'documents', label: 'Documents' };
  setPackingItems(source, clinic, [item]);
  const [template] = source.packingTemplates;
  for (const items of [[item, item], [{ ...item, id: '__proto__' }], [{ ...item, label: ' ' }], [{ ...item, label: 'A\nB' }], [{ ...item, label: 'x'.repeat(101) }], Array.from({ length: 31 }, (_, i) => ({ ...item, id: `item-${i}` }))]) {
    assert.throws(() => setPackingItems(source, clinic, items), /packing item/i);
    assert.throws(() => validateBackup({ ...source, packingTemplates: [{ clinicKey: key, items }] }), /packing item/i);
  }
  assert.deepEqual(getPackingItems(source, clinic), [item]);
  assert.throws(() => validateBackup({ ...source, packingTemplates: [template, { ...template, clinicKey: ` ${key} ` }] }), /duplicate packing templates/i);
  assert.throws(() => validateBackup({ ...source, packingTemplates: [{ ...template, clinicKey: '[91,0,"clinic"]' }] }), /valid clinic/i);
  assert.throws(() => validateBackup({ ...source, packingTemplates: Array(201).fill(template) }), /invalid packing templates/i);
  const [visit] = source.visits;
  for (const checkedItemIds of [['invalid id'], 'documents', Array.from({ length: 101 }, (_, i) => `item-${i}`)]) {
    assert.throws(() => validateBackup({ ...source, visits: [{ ...visit, packing: { clinicKey: key, checkedItemIds } }] }), /checked packing items/i);
  }
});

test('corrupt local storage returns a recovery warning', () => {
  const result = loadState({ getItem: () => '{' });
  assert.deepEqual(result.state, emptyState());
  assert.match(result.warning, /restore/);
});

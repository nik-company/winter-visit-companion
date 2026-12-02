import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appointmentCalendar, appointmentInstants, departureTimes } from '../public/calendar.mjs';

const visitAt = (date, time) => ({ id: 'visit-1', date, time });
const times = (date, time, zone) => appointmentInstants(visitAt(date, time), zone).map(instant => instant.toISOString());
const preferences = { travelMinutes: 30, snowMinutes: 15, checkInMinutes: 10 };
const departurePair = (appointment, departure) => ({ appointment: new Date(appointment), departure: new Date(departure) });

test('clinic wall time resolves independently of device time, even across UTC midnight', () => {
  assert.deepEqual(times('2026-01-03', '00:00', 'Asia/Omsk'), ['2026-01-02T18:00:00.000Z']);
  assert.deepEqual(times('2026-01-03', '19:05', 'Asia/Kathmandu'), ['2026-01-03T13:20:00.000Z']);
  assert.deepEqual(times('2026-01-03', '23:50', 'America/New_York'), ['2026-01-04T04:50:00.000Z']);
});

test('a spring DST gap has no matching instant', () => {
  assert.deepEqual(times('2026-03-08', '01:59', 'America/New_York'), ['2026-03-08T06:59:00.000Z']);
  assert.deepEqual(times('2026-03-08', '02:30', 'America/New_York'), []);
  assert.deepEqual(times('2026-03-08', '03:00', 'America/New_York'), ['2026-03-08T07:00:00.000Z']);
});

test('a fall DST fold returns both matching instants in chronological order', () => {
  assert.deepEqual(times('2026-11-01', '01:30', 'America/New_York'), [
    '2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z',
  ]);
});

test('the fold and gap do not assume clocks shift by one hour', () => {
  assert.deepEqual(times('2026-04-05', '01:45', 'Australia/Lord_Howe'), [
    '2026-04-04T14:45:00.000Z', '2026-04-04T15:15:00.000Z',
  ]);
  assert.deepEqual(times('2026-10-04', '02:15', 'Australia/Lord_Howe'), []);
  assert.deepEqual(times('2011-12-30', '12:00', 'Pacific/Apia'), []);
});

test('invalid timezone, date, or time yields no instant', () => {
  assert.deepEqual(times('2026-01-03', '14:30', 'Invalid/Zone'), []);
  assert.deepEqual(times('2026-01-03', '14:30', undefined), []);
  assert.deepEqual(times('2026-02-29', '14:30', 'UTC'), []);
  assert.deepEqual(times('2026-01-03', '24:00', 'UTC'), []);
  assert.deepEqual(times('2026-01-03', '1:05', 'UTC'), []);
  assert.deepEqual(appointmentInstants(null, 'UTC'), []);
});

test('departure subtracts travel, snow, and check-in time, even across midnight', () => {
  assert.deepEqual(departureTimes(visitAt('2026-01-03', '14:30'), 'UTC', preferences), [
    departurePair('2026-01-03T14:30Z', '2026-01-03T13:35Z'),
  ]);
  assert.deepEqual(departureTimes(visitAt('2026-01-03', '00:20'), 'UTC', preferences), [
    departurePair('2026-01-03T00:20Z', '2026-01-02T23:25Z'),
  ]);
});

test('departure skips a DST gap and subtracts elapsed time across the spring transition', () => {
  const zone = 'America/New_York';
  assert.deepEqual(departureTimes(visitAt('2026-03-08', '02:30'), zone, preferences), []);
  assert.deepEqual(departureTimes(visitAt('2026-03-08', '03:30'), zone, preferences), [
    departurePair('2026-03-08T07:30Z', '2026-03-08T06:35Z'),
  ]);
});

test('departure preserves both DST fold choices in appointment order', () => {
  assert.deepEqual(departureTimes(visitAt('2026-11-01', '01:30'), 'America/New_York', preferences), [
    departurePair('2026-11-01T05:30Z', '2026-11-01T04:35Z'),
    departurePair('2026-11-01T06:30Z', '2026-11-01T05:35Z'),
  ]);
});

test('departure validates each preference independently and rejects invalid appointments', () => {
  const visit = visitAt('2026-01-03', '14:30');
  for (const key of Object.keys(preferences)) {
    for (const value of [-1, 1441, NaN, Infinity, '30', null, undefined]) {
      assert.deepEqual(departureTimes(visit, 'UTC', { ...preferences, [key]: value }), []);
    }
  }
  assert.deepEqual(departureTimes(visit, 'UTC'), []);
  assert.deepEqual(departureTimes(visit, 'Invalid/Zone', preferences), []);
  assert.deepEqual(departureTimes(visitAt('2026-02-29', '14:30'), 'UTC', preferences), []);
  assert.deepEqual(departureTimes(visitAt('2026-01-03', '24:00'), 'UTC', preferences), []);
  assert.deepEqual(departureTimes(visit, 'UTC', { travelMinutes: 0, snowMinutes: 0, checkInMinutes: 0 }), [
    departurePair('2026-01-03T14:30Z', '2026-01-03T14:30Z'),
  ]);
  assert.deepEqual(departureTimes(visit, 'UTC', { travelMinutes: 1440, snowMinutes: 1440, checkInMinutes: 1440 }), [
    departurePair('2026-01-03T14:30Z', '2025-12-31T14:30Z'),
  ]);
});

test('calendar uses the chosen UTC instant, CRLF, and a neutral display alarm by default', () => {
  const visit = visitAt('2026-11-01', '01:30');
  const [, instant] = appointmentInstants(visit, 'America/New_York');
  const now = new Date('2026-01-01T21:02:03.456Z');
  const ics = appointmentCalendar(visit, instant, { now });
  const lines = ics.split('\r\n');
  assert.deepEqual(lines, [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Winter Visit Companion//Calendar Export//EN',
    'BEGIN:VEVENT', lines[4], 'DTSTAMP:20260101T210203Z', 'DTSTART:20261101T063000Z',
    'SUMMARY:Appointment', 'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY',
    'DESCRIPTION:Appointment', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ]);
  assert.match(lines[4], /^UID:[^\r\n]+$/);
  assert.doesNotMatch(appointmentCalendar(visit, instant, { now, reminder: false }), /VALARM|TRIGGER|ACTION|DESCRIPTION/);
});

test('calendar UID is stable, distinct, and line-safe without exposing visit data', () => {
  const id = 'long-backup-id-'.padEnd(80, 'x');
  const visit = { ...visitAt('2026-01-03', '14:30'), id, name: 'Sample Person', clinic: 'Sample Clinic', note: 'Sensitive details' };
  const [{ appointment: first, departure }] = departureTimes(visit, 'Europe/Paris', preferences);
  const second = new Date('2026-01-04T14:30:00Z');
  const ics = appointmentCalendar(visit, first, { now: first });
  assert.equal(ics, appointmentCalendar({ ...visit, ...preferences, departure }, first, { now: first }));
  const uid = content => content.split('\r\n').find(line => line.startsWith('UID:'));
  assert.equal(uid(ics), uid(appointmentCalendar({ ...visit, date: '2026-01-04', time: '15:30' }, second, { now: second, reminder: false })));
  assert.notEqual(uid(ics), uid(appointmentCalendar({ ...visit, id: `${id.slice(0, -1)}y` }, first)));
  assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(ics, /long-backup-id|Sample Person|Sample Clinic|Sensitive details|LOCATION|ORGANIZER|ATTENDEE/);
  assert.doesNotMatch(appointmentCalendar({ id: 'a\r\nSUMMARY:Injected' }, first), /Injected/);
});

test('calendar rejects invalid dates rather than serializing malformed timestamps', () => {
  const visit = visitAt('2026-01-03', '14:30');
  assert.throws(() => appointmentCalendar(visit, new Date(NaN)), RangeError);
  assert.throws(() => appointmentCalendar(visit, new Date(), { now: new Date(NaN) }), RangeError);
});

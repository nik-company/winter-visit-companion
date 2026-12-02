const HOUR = 60 * 60 * 1000;

function wallTimeAt(formatter, instant) {
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  const year = parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year);
  const wall = new Date(0);
  wall.setUTCFullYear(year, Number(parts.month) - 1, Number(parts.day));
  wall.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second));
  return wall.getTime();
}

// Return every UTC instant that formats back to the clinic's date and time.
export function appointmentInstants(visit, zone) {
  const { date, time } = visit ?? {};
  if (typeof zone !== 'string' || !zone ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return [];

  const local = `${date}T${time}`;
  const wall = new Date(`${local}:00Z`);
  const target = wall.getTime();
  if (!Number.isFinite(target) || wall.toISOString().slice(0, 16) !== local) return [];

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      era: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch (error) {
    if (error instanceof RangeError) return [];
    throw error;
  }

  // Sample the offsets on both sides of nearby transitions. Derive the full
  // offset, not just hours or minutes, to support historical second offsets.
  const offsets = new Set();
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = target + hours * HOUR;
    offsets.add(wallTimeAt(formatter, sample) - sample);
  }
  return Array.from(offsets, offset => target - offset)
    .filter(candidate => wallTimeAt(formatter, candidate) === target)
    .sort((a, b) => a - b)
    .map(candidate => new Date(candidate));
}

export function departureTimes(visit, zone, preferences) {
  const { travelMinutes, snowMinutes, checkInMinutes } = preferences ?? {};
  const minutes = [travelMinutes, snowMinutes, checkInMinutes];
  if (minutes.some(value => !Number.isFinite(value) || value < 0 || value > 1440)) return [];

  // Subtract elapsed time, not clinic wall time, across offset changes.
  const elapsed = (travelMinutes + snowMinutes + checkInMinutes) * 60_000;
  return appointmentInstants(visit, zone).map(appointment => ({
    appointment,
    departure: new Date(appointment.getTime() - elapsed),
  }));
}

function calendarStamp(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime()) ||
      date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new RangeError('Expected a valid calendar date.');
  }
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

function appointmentUid(id, start) {
  // Hash the opaque persisted ID so even a long backup ID fits on one line
  // without copying any of its characters into the calendar.
  const key = typeof id === 'string' && id ? `id:${id}` : `start:${start}`;
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(key)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `${hash.toString(16).padStart(16, '0')}@winter-visit-companion`;
}

export function appointmentCalendar(visit, instant, { reminder = true, now = new Date() } = {}) {
  const start = calendarStamp(instant);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Winter Visit Companion//Calendar Export//EN',
    'BEGIN:VEVENT',
    `UID:${appointmentUid(visit?.id, start)}`,
    `DTSTAMP:${calendarStamp(now)}`,
    `DTSTART:${start}`,
    'SUMMARY:Appointment',
  ];
  if (reminder) lines.push('BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:Appointment', 'END:VALARM');
  lines.push('END:VEVENT', 'END:VCALENDAR', '');
  return lines.join('\r\n');
}

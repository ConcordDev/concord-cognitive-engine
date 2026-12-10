// FIX-calendar-015 pin — the exported .ics must carry the event's
// reminder as a VALARM. Pristine behaviour: ical-export serializes
// SUMMARY/DTSTART/ATTENDEE but drops reminders entirely.
import { test } from 'node:test';
import assert from 'node:assert';
import registerCalendarActions from '../domains/calendar.js';

function icalExportHandler() {
  const handlers = new Map();
  registerCalendarActions((domain, action, fn) => handlers.set(`${domain}.${action}`, fn));
  return handlers.get('calendar.ical-export');
}

test('ical-export emits a VALARM per reminder minute', () => {
  const handler = icalExportHandler();
  const out = handler({}, null, {
    events: [
      { uid: 'e1', summary: 'Dentist', start: '2026-12-06T15:00:00.000Z', end: '2026-12-06T16:00:00.000Z', reminders: [10, 60] },
      { uid: 'e2', summary: 'No reminder', start: '2026-12-06T17:00:00.000Z', end: '2026-12-06T18:00:00.000Z' },
    ],
  });
  assert.equal(out.ok, true);
  const ics = out.result.ics;
  assert.ok(ics.includes('BEGIN:VALARM'), 'VALARM present');
  assert.ok(ics.includes('TRIGGER:-PT10M'), '10-minute trigger');
  assert.ok(ics.includes('TRIGGER:-PT60M'), '60-minute trigger');
  assert.ok(ics.includes('ACTION:DISPLAY'), 'display action');
  const valarmCount = (ics.match(/BEGIN:VALARM/g) || []).length;
  assert.equal(valarmCount, 2, 'only the reminded event carries VALARMs');
});

// server/domains/calendar.js
// Domain actions for calendar: conflict detection, availability analysis,
// recurring event expansion, time zone conversion, schedule optimization.
//
// Track C — real two-way sync: the `accounts-push-event` macro writes back to
// Google Calendar via the SSRF-guarded connector client (honoring the account's
// pull/push/two-way direction). The legacy ICS pull (`accounts-sync`) stays.

import { sourceOf } from "../lib/handoff/source.js";
import { brokenRule } from "../lib/handoff/rules.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { writeGoogleCalendarEvent, readGoogleCalendarEvents } from "../lib/connector-client.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { createNotification } from "../emergent/social-layer.js";
import { fetchIcsText, icsUrlProblem } from "../lib/ics-fetch.js";
import { newShareToken, isStrongShareToken } from "../lib/share-token.js";
import { sendEmail, emailConfigured } from "../lib/email-service.js";

export default function registerCalendarActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction, {
    // Token-addressed public actions (booking page, guest cancel, invite
    // RSVP): the unguessable token is the credential, scoped server-side
    // to one schedule/invite. Reached only through the dedicated
    // /api/calendar/* routes in server.js, never a generic passthrough.
    allow: ["calendar.public-book", "calendar.public-book-cancel", "calendar.invite-public-rsvp", "calendar.invite-public-view", "calendar.public-subscribe-feed"],
  });
  registerLensAction("calendar", "detectConflicts", (ctx, artifact, _params) => {
    const events = artifact.data?.events || [];
    if (events.length < 2) return { ok: true, result: { message: "Add at least 2 events to check for conflicts." } };
    const parsed = events.map(e => ({ name: e.name || e.title, start: new Date(e.start || e.startDate), end: new Date(e.end || e.endDate || new Date(new Date(e.start || e.startDate).getTime() + 3600000)) }));
    parsed.sort((a, b) => a.start.getTime() - b.start.getTime());
    const conflicts = [];
    for (let i = 0; i < parsed.length; i++) {
      for (let j = i + 1; j < parsed.length; j++) {
        if (parsed[i].end > parsed[j].start && parsed[i].start < parsed[j].end) {
          const overlapMinutes = Math.round((Math.min(parsed[i].end.getTime(), parsed[j].end.getTime()) - parsed[j].start.getTime()) / 60000);
          conflicts.push({ event1: parsed[i].name, event2: parsed[j].name, overlapMinutes });
        }
      }
    }
    return { ok: true, result: { totalEvents: events.length, conflicts, conflictCount: conflicts.length, conflictFree: conflicts.length === 0 } };
  });

  registerLensAction("calendar", "findAvailability", (ctx, artifact, _params) => {
    const events = artifact.data?.events || [];
    const workStart = parseInt(artifact.data?.workStartHour) || 9;
    const workEnd = parseInt(artifact.data?.workEndHour) || 17;
    const slotMinutes = parseInt(artifact.data?.slotMinutes) || 30;
    const dateStr = artifact.data?.date || new Date().toISOString().split("T")[0];
    const dayStart = new Date(`${dateStr}T${String(workStart).padStart(2, "0")}:00:00`);
    const dayEnd = new Date(`${dateStr}T${String(workEnd).padStart(2, "0")}:00:00`);
    const dayEvents = events.filter(e => { const s = new Date(e.start || e.startDate); return s >= dayStart && s < dayEnd; })
      .map(e => ({ start: new Date(e.start || e.startDate), end: new Date(e.end || e.endDate || new Date(new Date(e.start || e.startDate).getTime() + 3600000)) }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    const slots = [];
    let cursor = dayStart.getTime();
    for (const evt of dayEvents) {
      if (cursor < evt.start.getTime()) {
        const gapMinutes = (evt.start.getTime() - cursor) / 60000;
        if (gapMinutes >= slotMinutes) slots.push({ start: new Date(cursor).toTimeString().slice(0, 5), end: evt.start.toTimeString().slice(0, 5), minutes: Math.round(gapMinutes) });
      }
      cursor = Math.max(cursor, evt.end.getTime());
    }
    if (cursor < dayEnd.getTime()) {
      const gapMinutes = (dayEnd.getTime() - cursor) / 60000;
      if (gapMinutes >= slotMinutes) slots.push({ start: new Date(cursor).toTimeString().slice(0, 5), end: dayEnd.toTimeString().slice(0, 5), minutes: Math.round(gapMinutes) });
    }
    return { ok: true, result: { date: dateStr, workHours: `${workStart}:00-${workEnd}:00`, eventsToday: dayEvents.length, availableSlots: slots, totalFreeMinutes: slots.reduce((s, sl) => s + sl.minutes, 0) } };
  });

  registerLensAction("calendar", "expandRecurring", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const rule = data.recurrence || data.frequency || "weekly";
    const startDate = new Date(data.startDate || data.start || new Date());
    const count = Math.min(parseInt(data.count) || 10, 52);
    const intervals = { daily: 1, weekly: 7, biweekly: 14, monthly: 30, quarterly: 91, yearly: 365 };
    const intervalDays = intervals[rule.toLowerCase()] || 7;
    const occurrences = [];
    for (let i = 0; i < count; i++) {
      const date = new Date(startDate.getTime() + i * intervalDays * 86400000);
      occurrences.push({ occurrence: i + 1, date: date.toISOString().split("T")[0], dayOfWeek: date.toLocaleDateString("en-US", { weekday: "long" }) });
    }
    return { ok: true, result: { eventName: data.name || artifact.title, recurrence: rule, startDate: startDate.toISOString().split("T")[0], occurrences, totalOccurrences: count, spanDays: (count - 1) * intervalDays } };
  });

  registerLensAction("calendar", "scheduleOptimize", (ctx, artifact, _params) => {
    const tasks = artifact.data?.tasks || [];
    if (tasks.length === 0) return { ok: true, result: { message: "Add tasks with duration and priority to optimize schedule." } };
    const sorted = tasks.map(t => ({ name: t.name || t.title, duration: parseInt(t.duration) || 30, priority: t.priority || "medium", deadline: t.deadline, energy: t.energy || "medium" }))
      .sort((a, b) => { const pOrder = { critical: 0, high: 1, medium: 2, low: 3 }; return (pOrder[a.priority] ?? 2) - (pOrder[b.priority] ?? 2); });
    // Schedule high-energy tasks in morning, low-energy in afternoon
    const morning = sorted.filter(t => t.energy === "high" || t.priority === "critical");
    const afternoon = sorted.filter(t => t.energy !== "high" && t.priority !== "critical");
    const totalMinutes = sorted.reduce((s, t) => s + t.duration, 0);
    return { ok: true, result: { optimizedOrder: sorted.map(t => t.name), morningBlock: morning.map(t => t.name), afternoonBlock: afternoon.map(t => t.name), totalMinutes, totalHours: Math.round(totalMinutes / 60 * 10) / 10, fitsInWorkday: totalMinutes <= 480 } };
  });

  // ── iCalendar (RFC 5545) interop — calendar parity vs Google ───
  //   Calendar / Apple Calendar / Outlook ────────────────────────

  /**
   * ical-export — Serializes events to an RFC 5545 ICS document.
   * Any calendar app (Apple Calendar, Google Calendar, Outlook, Fantastical)
   * can subscribe to or import this output.
   *
   * params: { events: [{ uid?, summary, description?, start, end?, location?, url?, rrule?, organizerEmail?, attendeeEmails?[] }],
   *           calendarName?: string, calendarTz?: string }
   *
   * Returns: { ics: string, eventCount, contentType: "text/calendar" }
   */
  registerLensAction("calendar", "ical-export", (_ctx, artifact, params = {}) => {
  try {
    const events = (artifact?.data?.events || params.events || []);
    if (!Array.isArray(events) || events.length === 0) {
      return { ok: false, error: "events array required" };
    }
    const calendarName = String(params.calendarName || artifact?.title || "Concord Calendar").slice(0, 100);
    const tz = String(params.calendarTz || "UTC");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Concord OS//Calendar Lens//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(calendarName)}`,
      `X-WR-TIMEZONE:${icsEscape(tz)}`,
    ];
    let validCount = 0;
    for (const e of events) {
      const uid = String(e.uid || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}@concord-os`);
      const summary = String(e.summary || e.name || e.title || "Untitled event");
      const startMs = new Date(e.start || e.startDate).getTime();
      if (!Number.isFinite(startMs)) continue;
      const endMs = e.end || e.endDate
        ? new Date(e.end || e.endDate).getTime()
        : startMs + 60 * 60 * 1000;  // default 1h
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${uid}`);
      lines.push(`DTSTAMP:${icsUtc(new Date())}`);
      lines.push(`DTSTART:${icsUtc(new Date(startMs))}`);
      lines.push(`DTEND:${icsUtc(new Date(endMs))}`);
      lines.push(`SUMMARY:${icsEscape(summary)}`);
      if (e.description) lines.push(`DESCRIPTION:${icsEscape(String(e.description))}`);
      if (e.location)    lines.push(`LOCATION:${icsEscape(String(e.location))}`);
      if (e.url)         lines.push(`URL:${icsEscape(String(e.url))}`);
      if (e.rrule)       lines.push(`RRULE:${String(e.rrule).replace(/\r?\n/g, " ")}`);
      if (e.organizerEmail) {
        lines.push(`ORGANIZER:mailto:${String(e.organizerEmail).replace(/[\r\n,;]/g, "")}`);
      }
      const attendees = Array.isArray(e.attendeeEmails) ? e.attendeeEmails : [];
      for (const a of attendees) {
        lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${String(a).replace(/[\r\n,;]/g, "")}`);
      }
      // FIX-calendar-015: the event's reminders (minutes before start,
      // the shape events-create stores) ride as VALARM components —
      // without them the exported .ics silently drops the reminder.
      const reminderMinutes = (Array.isArray(e.reminders) ? e.reminders : [])
        .map((r) => {
          if (typeof r === "number") return Math.max(0, Math.round(r));
          if (r && typeof r === "object") {
            const unitMin = { minutes: 1, hours: 60, days: 1440, weeks: 10080 }[r.unit] || 1;
            return Math.max(0, Math.round((Number(r.time) || 0) * unitMin));
          }
          return null;
        })
        .filter((m) => m != null);
      for (const m of reminderMinutes) {
        lines.push("BEGIN:VALARM");
        lines.push("ACTION:DISPLAY");
        lines.push(`TRIGGER:-PT${m}M`);
        lines.push(`DESCRIPTION:${icsEscape(summary)}`);
        lines.push("END:VALARM");
      }
      lines.push("END:VEVENT");
      validCount++;
    }
    lines.push("END:VCALENDAR");
    // RFC 5545 requires CRLF line endings + lines folded at 75 octets.
    const folded = lines.map(foldIcsLine).join("\r\n") + "\r\n";
    return {
      ok: true,
      result: {
        ics: folded,
        eventCount: validCount,
        calendarName,
        timezone: tz,
        contentType: "text/calendar",
        spec: "RFC 5545",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * ical-parse — Parses an RFC 5545 ICS document into a Concord
   * events array. Handles line unfolding (CRLF + space continuation),
   * VEVENT extraction, common property names, and a minimal RRULE
   * pass-through.
   *
   * params: { ics: string } — UTF-8 ICS document
   */
  registerLensAction("calendar", "ical-parse", (_ctx, _artifact, params = {}) => {
  try {
    const ics = String(params.ics || "");
    if (!ics.trim()) return { ok: false, error: "ics string required" };
    if (!ics.includes("BEGIN:VCALENDAR")) return { ok: false, error: "input is not a VCALENDAR document" };
    // Unfold lines (RFC 5545 §3.1: continuation lines start with SP or TAB).
    const unfolded = ics.replace(/\r\n[ \t]/g, "");
    const rawLines = unfolded.split(/\r?\n/);
    const events = [];
    let cur = null;
    let calendarName = null, timezone = null;
    for (const line of rawLines) {
      if (line.startsWith("X-WR-CALNAME:")) calendarName = icsUnescape(line.slice("X-WR-CALNAME:".length));
      if (line.startsWith("X-WR-TIMEZONE:")) timezone = line.slice("X-WR-TIMEZONE:".length).trim();
      if (line === "BEGIN:VEVENT") { cur = {}; continue; }
      if (line === "END:VEVENT") { if (cur) events.push(cur); cur = null; continue; }
      if (!cur) continue;
      const sep = line.indexOf(":");
      if (sep < 0) continue;
      const keyFull = line.slice(0, sep);
      const value = line.slice(sep + 1);
      // Strip iCal parameters (e.g. DTSTART;TZID=America/New_York)
      const key = keyFull.split(";")[0].toUpperCase();
      switch (key) {
        case "UID":          cur.uid = value; break;
        case "SUMMARY":      cur.summary = icsUnescape(value); break;
        case "DESCRIPTION":  cur.description = icsUnescape(value); break;
        case "LOCATION":     cur.location = icsUnescape(value); break;
        case "URL":          cur.url = value; break;
        case "DTSTART":      cur.start = parseIcsDate(value); break;
        case "DTEND":        cur.end = parseIcsDate(value); break;
        case "RRULE":        cur.rrule = value; break;
        case "ORGANIZER":    cur.organizerEmail = value.replace(/^mailto:/i, ""); break;
        case "ATTENDEE":     (cur.attendeeEmails ||= []).push(value.replace(/^mailto:/i, "")); break;
      }
    }
    return {
      ok: true,
      result: {
        events,
        eventCount: events.length,
        calendarName, timezone,
        spec: "RFC 5545",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * ical-import — the COMMIT step behind ical-parse's preview (F14).
   * Re-parses the same document server-side (the client's parse is a
   * preview, never the source of truth), creates the events on the
   * default calendar (or params.calendarId), and dedupes by source
   * UID so importing the same file twice does not double it.
   * Recurrence rules are carried: an RRULE event imports as a series
   * in its DTSTART zone (step 14), and the count is reported.
   *
   * params: { ics: string, calendarId?: string }
   * Returns: { imported, skipped, withRecurrence, calendarId, calendarName }
   */
  registerLensAction("calendar", "ical-import", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const ics = String(params.ics || "");
    if (!ics.trim()) return { ok: false, error: "ics string required" };
    if (!ics.includes("BEGIN:VCALENDAR")) return { ok: false, error: "input is not a VCALENDAR document" };
    const unfolded = ics.replace(/\r\n[ \t]/g, "");
    const incoming = [];
    let cur = null;
    for (const line of unfolded.split(/\r?\n/)) {
      if (line === "BEGIN:VEVENT") { cur = {}; continue; }
      if (line === "END:VEVENT") { if (cur) incoming.push(cur); cur = null; continue; }
      if (!cur) continue;
      const sep = line.indexOf(":");
      if (sep < 0) continue;
      const key = line.slice(0, sep).split(";")[0].toUpperCase();
      const value = line.slice(sep + 1);
      if (key === "UID") cur.uid = value;
      else if (key === "SUMMARY") cur.summary = icsUnescape(value);
      else if (key === "DESCRIPTION") cur.description = icsUnescape(value);
      else if (key === "LOCATION") cur.location = icsUnescape(value);
      else if (key === "DTSTART") { cur.start = parseIcsDate(value); cur.tzid = (line.slice(0, sep).match(/TZID=([^;:]+)/) || [])[1] || null; }
      else if (key === "DTEND") cur.end = parseIcsDate(value);
      else if (key === "RRULE") cur.rrule = value;
      else if (key === "ATTENDEE") (cur.attendeeEmails ||= []).push(value.replace(/^mailto:/i, ""));
    }
    const calendars = ensureDefaultCalendars(s, userId);
    const target = params.calendarId
      ? calendars.find(c => c.id === String(params.calendarId))
      : (calendars.find(c => c.isDefault) || calendars[0]);
    if (!target) return { ok: false, error: "calendar not found" };
    const events = listCal(s.events, userId);
    const seq = ensureSeqCal(s, userId);
    let imported = 0, skipped = 0, withRecurrence = 0;
    for (const inc of incoming) {
      if (!inc.start || isNaN(new Date(inc.start).getTime())) { skipped++; continue; }
      const extKey = inc.uid ? `ical-import:${inc.uid}` : null;
      if (extKey && events.some(e => e.externalKey === extKey)) { skipped++; continue; }
      if (inc.rrule) withRecurrence++;
      // Step 14: an RRULE imports as a series, in its own zone.
      const tz = isValidZoneName(inc.tzid) ? inc.tzid : null;
      const startIso = icsNaiveToUtcIso(inc.start, tz);
      const end = inc.end && !isNaN(new Date(inc.end).getTime())
        ? icsNaiveToUtcIso(inc.end, tz)
        : new Date(new Date(startIso).getTime() + 3_600_000).toISOString();
      events.push({
        id: uidCal('evt'),
        number: `EV-${String(seq.evt).padStart(6, '0')}`,
        calendarId: target.id,
        title: inc.summary || "Untitled event",
        description: inc.description || "",
        location: inc.location || "",
        start: startIso, end,
        tz,
        allDay: false,
        recurrence: normalizeRecurrence(parseRrule(inc.rrule, tz)),
        reminders: [],
        attendees: inc.attendeeEmails || [],
        conferenceLink: "",
        externalKey: extKey,
        createdAt: isoCal(),
      });
      seq.evt++;
      imported++;
    }
    saveCal();
    return { ok: true, result: { imported, skipped, withRecurrence, calendarId: target.id, calendarName: target.name } };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * timezone-convert — Converts a date/time from one IANA timezone to
   * another. Uses Node's built-in Intl.DateTimeFormat (no dep).
   *
   * params: { isoString, fromTz, toTz }
   */
  registerLensAction("calendar", "timezone-convert", (_ctx, _artifact, params = {}) => {
    const isoString = String(params.isoString || "");
    const fromTz = String(params.fromTz || "UTC");
    const toTz = String(params.toTz || "UTC");
    if (!isoString) return { ok: false, error: "isoString required" };
    const ms = Date.parse(isoString);
    if (!Number.isFinite(ms)) return { ok: false, error: "isoString could not be parsed" };
    // Verify both TZs are valid IANA names.
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: fromTz }).format(ms);
      new Intl.DateTimeFormat("en-US", { timeZone: toTz }).format(ms);
    } catch (e) {
      return { ok: false, error: `unknown IANA timezone: ${e.message}` };
    }
    const inFromTz = new Intl.DateTimeFormat("en-CA", {
      timeZone: fromTz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).format(ms);
    const inToTz = new Intl.DateTimeFormat("en-CA", {
      timeZone: toTz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).format(ms);
    return {
      ok: true,
      result: {
        sourceIso: isoString,
        fromTz, toTz,
        inFromTz, inToTz,
        epochMs: ms,
      },
    };
  });

  // ═══════════════════════════════════════════════════════════════
  //  Google Calendar + Notion Calendar + Fantastical 2026 parity —
  //  multi-calendar events, recurrence, reminders, tasks + time
  //  blocking, natural-language create, availability, AI scheduling.
  // ═══════════════════════════════════════════════════════════════

  function getCalState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.calendarLens) {
      STATE.calendarLens = {
        calendars: new Map(), // userId -> Array<Calendar>
        events: new Map(),    // userId -> Array<Event>
        tasks: new Map(),     // userId -> Array<Task>
        seq: new Map(),       // userId -> { cal, evt, task }
      };
    }
    // Append-only backfill — appointment schedules (Google Calendar 2026).
    if (!(STATE.calendarLens.appointmentSchedules instanceof Map)) {
      STATE.calendarLens.appointmentSchedules = new Map(); // userId -> Array<Schedule>
    }
    if (!(STATE.calendarLens.calendarShares instanceof Map)) STATE.calendarLens.calendarShares = new Map();
    if (!(STATE.calendarLens.eventInvites instanceof Map)) STATE.calendarLens.eventInvites = new Map();
    if (!(STATE.calendarLens.reminderQueue instanceof Map)) STATE.calendarLens.reminderQueue = new Map();
    if (!(STATE.calendarLens.connectedAccounts instanceof Map)) STATE.calendarLens.connectedAccounts = new Map();
    if (!(STATE.calendarLens.subscribeFeeds instanceof Map)) STATE.calendarLens.subscribeFeeds = new Map(); // userId -> {token, createdAt}
    return STATE.calendarLens;
  }
  function saveCal() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best-effort: ignore */ } } }
  function aidCal(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function uidCal(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function isoCal() { return new Date().toISOString(); }
  function listCal(map, k) { if (!map.has(k)) map.set(k, []); return map.get(k); }
  function ensureSeqCal(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { cal: 1, evt: 1, task: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['cal','evt','task']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }


  // ── People, tokens, notices (Almanac build, steps 2/8/10/11) ─────
  // A person is resolved server-side from the users table (id, username
  // or email), then STATE.users, then social profiles. The caller never
  // supplies another user's id as authority — resolution only names who
  // a share/invite is FOR; every read/write still checks the caller.
  function resolveCalUser(identifier) {
    const raw = String(identifier || "").trim().replace(/^@/, "").slice(0, 160);
    if (!raw) return null;
    const STATE = globalThis._concordSTATE;
    try {
      const db = STATE?.db;
      const row = db?.prepare?.(
        "SELECT id, username, email FROM users WHERE id = ? OR lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1",
      ).get(raw, raw, raw);
      if (row) return { id: String(row.id), username: row.username || String(row.id), email: row.email || null };
    } catch { /* users table absent in unit tests */ }
    const users = STATE?.users;
    if (users instanceof Map) {
      for (const [id, u] of users) {
        if (!u || typeof u !== "object") continue;
        const cand = [String(id), u.id, u.username, u.email].filter(Boolean).map((x) => String(x).toLowerCase());
        if (cand.includes(raw.toLowerCase())) {
          return { id: String(u.id || id), username: u.username || String(u.id || id), email: u.email || null };
        }
      }
    }
    const profiles = STATE?._social?.profiles;
    if (profiles instanceof Map) {
      for (const [id, prof] of profiles) {
        if (!prof || typeof prof !== "object") continue;
        const cand = [String(id), prof.userId, prof.username, prof.displayName, prof.email].filter(Boolean).map((x) => String(x).toLowerCase());
        if (cand.includes(raw.toLowerCase())) {
          return { id: String(prof.userId || id), username: prof.username || prof.displayName || String(prof.userId || id), email: prof.email || null };
        }
      }
    }
    return null;
  }

  function calUserLabel(userId) {
    const u = resolveCalUser(userId);
    return u?.username || String(userId || "");
  }

  function notifyCalUser(userId, type, content) {
    try {
      const STATE = globalThis._concordSTATE;
      if (!STATE || !userId || userId === "anon") return false;
      createNotification(STATE, { userId: String(userId), type, content });
      return true;
    } catch { return false; }
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function isEmail(s) { return EMAIL_RE.test(String(s || "").trim()); }

  // Shares where `userId` is the recipient, across every owner's list.
  function sharesForRecipient(s, userId) {
    const out = [];
    if (!(s.calendarShares instanceof Map)) return out;
    for (const [ownerId, list] of s.calendarShares) {
      if (ownerId === userId || !Array.isArray(list)) continue;
      for (const sh of list) {
        if (sh.sharedWithUserId && String(sh.sharedWithUserId) === String(userId)) out.push({ ownerId, share: sh });
      }
    }
    return out;
  }

  // The caller's access to a calendar owned by someone else, or null.
  function sharedAccess(s, userId, ownerId, calendarId) {
    const list = s.calendarShares instanceof Map ? (s.calendarShares.get(ownerId) || []) : [];
    const sh = list.find((x) => x.calendarId === calendarId && String(x.sharedWithUserId || "") === String(userId));
    return sh ? sh.role : null;
  }

  // Q79: register Calendar's state-resident records with the shared
  // export (lib/lens-export.js). Calendar events/calendars/tasks live in
  // STATE.calendarLens, not the generic artifact store, so an
  // artifacts-only export contained none of the user's actual data.
  // Scoped to the calling user, like every other calendar read.
  registerLensExportProvider("calendar", (ctx) => {
    const s = getCalState();
    if (!s) return [];
    const userId = aidCal(ctx);
    const rows = [];
    for (const c of listCal(s.calendars, userId)) {
      rows.push({ id: c.id, type: "calendar", title: c.name || "Calendar", createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt, data: c });
    }
    for (const e of listCal(s.events, userId)) {
      rows.push({ id: e.id, type: "event", title: e.title || e.name || "Untitled event", createdAt: e.createdAt, updatedAt: e.updatedAt || e.createdAt, data: e });
    }
    for (const t of listCal(s.tasks, userId)) {
      rows.push({ id: t.id, type: "task", title: t.title || t.name || "Untitled task", createdAt: t.createdAt, updatedAt: t.updatedAt || t.createdAt, data: t });
    }
    return rows;
  });

  const CAL_COLORS = ['#4285f4', '#ea4335', '#34a853', '#fbbc04', '#a142f4', '#24c1e0', '#f538a0', '#f6911e'];

  function ensureDefaultCalendars(s, userId) {
    const list = listCal(s.calendars, userId);
    if (list.length === 0) {
      const seq = ensureSeqCal(s, userId);
      list.push({ id: uidCal('cal'), number: `CAL-${String(seq.cal).padStart(3, '0')}`, name: 'Personal', color: '#4285f4', visible: true, isDefault: true, createdAt: isoCal() });
      seq.cal++;
      list.push({ id: uidCal('cal'), number: `CAL-${String(seq.cal).padStart(3, '0')}`, name: 'Work', color: '#ea4335', visible: true, isDefault: false, createdAt: isoCal() });
      seq.cal++;
      saveCal();
    }
    return list;
  }

  // ── Calendars ──────────────────────────────────────────────────

  registerLensAction("calendar", "calendars-list", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const calendars = ensureDefaultCalendars(s, userId);
    // Step 11: calendars other people shared with the caller, with the
    // role they granted. The calendar rows stay in the owner's store.
    const sharedWithMe = [];
    for (const { ownerId, share } of sharesForRecipient(s, userId)) {
      const cal = listCal(s.calendars, ownerId).find((c) => c.id === share.calendarId);
      if (!cal) continue;
      sharedWithMe.push({
        ...cal, sharedBy: calUserLabel(ownerId), ownerId,
        role: share.role, shareId: share.id,
      });
    }
    return { ok: true, result: { calendars, sharedWithMe } };
  });

  registerLensAction("calendar", "calendars-create", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    ensureDefaultCalendars(s, userId);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const seq = ensureSeqCal(s, userId);
    const list = listCal(s.calendars, userId);
    const cal = {
      id: uidCal('cal'),
      number: `CAL-${String(seq.cal).padStart(3, '0')}`,
      name,
      color: typeof params.color === 'string' ? params.color : CAL_COLORS[list.length % CAL_COLORS.length],
      visible: true,
      isDefault: false,
      createdAt: isoCal(),
    };
    seq.cal++;
    list.push(cal);
    saveCal();
    return { ok: true, result: { calendar: cal } };
  });

  registerLensAction("calendar", "calendars-update", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cal = listCal(s.calendars, aidCal(ctx)).find(c => c.id === String(params.id || ""));
    if (!cal) return { ok: false, error: "calendar not found" };
    if (typeof params.name === 'string' && params.name.trim()) cal.name = params.name.trim();
    if (typeof params.color === 'string') cal.color = params.color;
    if (typeof params.visible === 'boolean') cal.visible = params.visible;
    saveCal();
    return { ok: true, result: { calendar: cal } };
  });

  registerLensAction("calendar", "calendars-delete", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const id = String(params.id || "");
    const list = listCal(s.calendars, userId);
    const cal = list.find(c => c.id === id);
    if (!cal) return { ok: false, error: "calendar not found" };
    if (cal.isDefault) return { ok: false, error: "cannot delete the default calendar" };
    list.splice(list.indexOf(cal), 1);
    // delete its events too
    const events = listCal(s.events, userId);
    for (let i = events.length - 1; i >= 0; i--) if (events[i].calendarId === id) events.splice(i, 1);
    saveCal();
    return { ok: true, result: { deleted: true } };
  });

  // ── Recurrence expansion (RRULE-lite) ─────────────────────────

  // RRULE-lite: freq daily|weekly|monthly|yearly, interval, count, until,
  // byDay (weekly: ["MO","WE",...]), monthlyMode ("dayOfMonth" | "nthWeekday";
  // nthWeekday uses the start's weekday and its week-of-month, or the last
  // one when the start falls in the month's final 7 days and lastWeek is set),
  // exdates (occurrence starts skipped) and overrides (occurrence start →
  // field changes for "this event only" edits). A day-of-month that a month
  // doesn't have (e.g. the 31st) is skipped for that month, as RFC 5545 and
  // Google Calendar do, rather than rolling into the next month.
  const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const DAY_MS = 86_400_000;

  // ── Time zones (S1: one true time) ─────────────────────────────
  // An event stores a true UTC instant (start/end ISO strings) plus the
  // IANA zone it was authored in (event.tz, mirrored onto its recurrence
  // rule). Recurrence expansion walks the series in the AUTHOR's wall
  // clock and converts each occurrence's wall time to an instant with
  // the offset in force ON THAT DATE — a fixed creation-time offset
  // drifts the whole series by an hour across a DST change.

  function isValidZoneName(tz) {
    if (typeof tz !== "string" || !tz || tz.length > 64) return false;
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
  }

  const _zonePartsFmt = new Map();
  function zonePartsAt(tz, utcMs) {
    let fmt = _zonePartsFmt.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      });
      _zonePartsFmt.set(tz, fmt);
    }
    const parts = {};
    for (const p of fmt.formatToParts(new Date(utcMs))) {
      if (p.type !== "literal") parts[p.type] = Number(p.value);
    }
    return parts; // { year, month, day, hour, minute, second } in tz
  }

  /** Offset (wall − UTC) of `tz` at the instant `utcMs`, in ms. */
  function zoneOffsetMsAt(tz, utcMs) {
    const p = zonePartsAt(tz, utcMs);
    const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
  }

  /** UTC instant (ms) for a wall-clock time in `tz`. */
  function wallTimeInZoneToUtcMs(tz, year, month, day, hour, minute, second = 0) {
    const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    let utc = wallAsUtc - zoneOffsetMsAt(tz, wallAsUtc);
    const refined = wallAsUtc - zoneOffsetMsAt(tz, utc);
    if (refined !== utc) utc = refined; // transition-adjacent: settle on the offset in force at the result
    return utc;
  }

  function normalizeRecurrence(raw) {
    if (!raw || typeof raw !== "object" || !["daily", "weekly", "monthly", "yearly"].includes(raw.freq)) return null;
    const byDay = Array.isArray(raw.byDay) ? [...new Set(raw.byDay.map((d) => String(d).toUpperCase()).filter((d) => WEEKDAYS.includes(d)))] : [];
    return {
      freq: raw.freq,
      interval: Math.max(1, Number(raw.interval) || 1),
      count: Number(raw.count) > 0 ? Math.floor(Number(raw.count)) : null,
      until: raw.until ? String(raw.until) : null,
      byDay: raw.freq === "weekly" ? byDay : [],
      monthlyMode: raw.freq === "monthly" && raw.monthlyMode === "nthWeekday" ? "nthWeekday" : "dayOfMonth",
      lastWeek: raw.freq === "monthly" && raw.monthlyMode === "nthWeekday" && raw.lastWeek === true,
      // Minutes UTC − local (Date#getTimezoneOffset) of the author, so weekday
      // and day-of-month rules follow their wall clock, not UTC.
      tzOffset: Number.isFinite(Number(raw.tzOffset)) ? Math.max(-840, Math.min(840, Math.round(Number(raw.tzOffset)))) : 0,
      // IANA zone the series was authored in. When present, expansion
      // converts each occurrence's wall time with the offset in force on
      // that occurrence's own date (DST-correct); tzOffset above remains
      // the fallback for rules written before zones were stored.
      tz: isValidZoneName(raw.tz) ? String(raw.tz) : (isValidZoneName(raw.timeZone) ? String(raw.timeZone) : null),
      exdates: Array.isArray(raw.exdates) ? raw.exdates.map(String) : [],
      overrides: raw.overrides && typeof raw.overrides === "object" ? raw.overrides : {},
    };
  }

  function utcAt(y, m, d, ref) {
    return new Date(Date.UTC(y, m, d, ref.getUTCHours(), ref.getUTCMinutes(), ref.getUTCSeconds()));
  }
  function nthWeekdayOf(y, m, weekday, nth, last, ref) {
    if (last) {
      const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      for (let d = lastDay; d > lastDay - 7; d--) if (new Date(Date.UTC(y, m, d)).getUTCDay() === weekday) return utcAt(y, m, d, ref);
      return null;
    }
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const day = 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return day <= daysInMonth ? utcAt(y, m, day, ref) : null;
  }

  /** Every series start (before exdates/overrides) in chronological order, lazily. */
  function* seriesStarts(start, rec) {
    const y0 = start.getUTCFullYear(), m0 = start.getUTCMonth(), d0 = start.getUTCDate();
    if (rec.freq === "daily") {
      for (let i = 0; ; i++) yield new Date(start.getTime() + i * rec.interval * DAY_MS);
    }
    if (rec.freq === "weekly") {
      const days = rec.byDay.length ? rec.byDay.map((d) => WEEKDAYS.indexOf(d)).sort((a, b) => a - b) : [start.getUTCDay()];
      const weekStart = utcAt(y0, m0, d0 - start.getUTCDay(), start);
      for (let w = 0; ; w += rec.interval) {
        for (const wd of days) {
          const t = new Date(weekStart.getTime() + (w * 7 + wd) * DAY_MS);
          if (t.getTime() >= start.getTime()) yield t;
        }
      }
    }
    if (rec.freq === "monthly") {
      const weekday = start.getUTCDay();
      const nth = Math.ceil(d0 / 7);
      for (let k = 0; ; k += rec.interval) {
        const y = y0 + Math.floor((m0 + k) / 12), m = (m0 + k) % 12;
        if (rec.monthlyMode === "nthWeekday") {
          const t = nthWeekdayOf(y, m, weekday, nth, rec.lastWeek, start);
          if (t && t.getTime() >= start.getTime()) yield t;
        } else {
          const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
          if (d0 <= daysInMonth) yield utcAt(y, m, d0, start);
        }
      }
    }
    if (rec.freq === "yearly") {
      for (let k = 0; ; k += rec.interval) {
        const y = y0 + k;
        const daysInMonth = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
        if (d0 <= daysInMonth) yield utcAt(y, m0, d0, start);
      }
    }
  }

  function expandOccurrences(event, rangeStart, rangeEnd) {
    if (event.deletedAt) return []; // F12: trashed events are invisible everywhere
    const start = new Date(event.start);
    const end = new Date(event.end || event.start);
    const durationMs = end.getTime() - start.getTime();
    const rec = normalizeRecurrence(event.recurrence);
    if (!rec) {
      if (start <= rangeEnd && end >= rangeStart) return [{ ...event, occurrenceStart: event.start, occurrenceEnd: event.end || event.start, occurrenceKey: event.start }];
      return [];
    }
    // Series generation happens on a wall-clock timeline (pseudo-UTC Dates
    // carrying the author's wall fields); each candidate is then mapped to
    // a true instant. With a stored zone the mapping uses the offset in
    // force on the candidate's own date, so a 2 PM series stays 2 PM wall
    // clock across a DST change. Without one, the legacy fixed creation
    // offset applies, exactly as before.
    const tz = rec.tz && isValidZoneName(rec.tz) ? rec.tz : null;
    let seriesAnchor;
    let toInstant;
    if (tz) {
      const w = zonePartsAt(tz, start.getTime());
      seriesAnchor = new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second));
      toInstant = (localStart) => new Date(wallTimeInZoneToUtcMs(tz,
        localStart.getUTCFullYear(), localStart.getUTCMonth() + 1, localStart.getUTCDate(),
        localStart.getUTCHours(), localStart.getUTCMinutes(), localStart.getUTCSeconds()));
    } else {
      const shift = rec.tzOffset * 60_000;
      seriesAnchor = new Date(start.getTime() - shift);
      toInstant = (localStart) => new Date(localStart.getTime() + shift);
    }
    // A date-only `until` names a wall-clock day in the series' own frame:
    // in the zone path it is compared to the candidate's wall date (an
    // instant comparison would cut the last day early east of UTC and
    // late west of it). The legacy path keeps its instant comparison.
    const untilWallKey = tz && rec.until && rec.until.length <= 10 ? rec.until : null;
    const untilMs = rec.until && !untilWallKey ? new Date(rec.until).getTime() + (rec.until.length <= 10 ? DAY_MS - 1 : 0) : Infinity;
    const maxCount = rec.count || Infinity;
    const ex = new Set(rec.exdates.map((d) => new Date(d).toISOString()));
    const out = [];
    let emitted = 0;
    let guard = 0;
    for (const localStart of seriesStarts(seriesAnchor, rec)) {
      if (++guard > 20000) break;
      if (emitted >= maxCount) break;
      if (untilWallKey) {
        const wallKey = `${localStart.getUTCFullYear()}-${String(localStart.getUTCMonth() + 1).padStart(2, "0")}-${String(localStart.getUTCDate()).padStart(2, "0")}`;
        if (wallKey > untilWallKey) break;
      }
      const occStart = toInstant(localStart);
      if (occStart.getTime() > untilMs) break;
      if (occStart.getTime() > rangeEnd.getTime() + Math.max(0, durationMs)) break;
      emitted++;
      const key = occStart.toISOString();
      if (ex.has(key)) continue;
      const ov = rec.overrides[key] || null;
      const oStart = ov?.start ? new Date(ov.start) : occStart;
      const oEnd = ov?.end ? new Date(ov.end) : new Date(occStart.getTime() + durationMs);
      if (oEnd >= rangeStart && oStart <= rangeEnd) {
        out.push({
          ...event,
          ...(ov ? Object.fromEntries(Object.entries(ov).filter(([k]) => ["title", "description", "location", "conferenceLink"].includes(k))) : {}),
          occurrenceStart: oStart.toISOString(),
          occurrenceEnd: oEnd.toISOString(),
          occurrenceKey: key,
          isException: !!ov,
        });
      }
    }
    return out;
  }

  // ── Events CRUD ────────────────────────────────────────────────

  registerLensAction("calendar", "events-list", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    ensureDefaultCalendars(s, userId);
    const rangeStart = new Date(params.rangeStart || new Date(Date.now() - 7 * 86_400_000).toISOString());
    const rangeEnd = new Date(params.rangeEnd || new Date(Date.now() + 60 * 86_400_000).toISOString());
    if (isNaN(rangeStart.getTime()) || isNaN(rangeEnd.getTime())) return { ok: false, error: "invalid range" };
    const calIds = Array.isArray(params.calendarIds) ? params.calendarIds.map(String) : null;
    const occurrences = [];
    const ownCals = new Map(ensureDefaultCalendars(s, userId).map((c) => [c.id, c]));
    for (const e of listCal(s.events, userId)) {
      if (calIds && !calIds.includes(e.calendarId)) continue;
      const cal = ownCals.get(e.calendarId);
      for (const occ of expandOccurrences(e, rangeStart, rangeEnd)) {
        occurrences.push({ ...occ, calendarName: cal?.name || null, calendarColor: cal?.color || null, accessRole: null });
      }
    }
    // Step 11: events on calendars shared with the caller. The role
    // rides along so the UI can hide edit affordances for viewers;
    // writes re-check the role server-side regardless.
    for (const { ownerId, share } of sharesForRecipient(s, userId)) {
      if (calIds && !calIds.includes(share.calendarId)) continue;
      const cal = listCal(s.calendars, ownerId).find((c) => c.id === share.calendarId);
      if (!cal) continue;
      for (const e of listCal(s.events, ownerId)) {
        if (e.calendarId !== share.calendarId) continue;
        for (const occ of expandOccurrences(e, rangeStart, rangeEnd)) {
          occurrences.push({
            ...occ, calendarName: cal.name, calendarColor: cal.color,
            sharedBy: calUserLabel(ownerId), ownerId, accessRole: share.role,
          });
        }
      }
    }
    occurrences.sort((a, b) => a.occurrenceStart.localeCompare(b.occurrenceStart));
    return { ok: true, result: { events: occurrences, count: occurrences.length } };
    } catch (e) { return handlerFailure(e); }
});

  // Calendar-wide event search (FIX-calendar-009): every one of the caller's
  // own live events, not just the visible range. Matches title, description
  // and location, case-insensitively; trashed events never match. Soonest
  // upcoming first, then the most recent past ones.
  registerLensAction("calendar", "events-search", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const q = String(params.query ?? params.q ?? "").trim().toLowerCase();
    if (!q) return { ok: false, error: "query required" };
    if (q.length > 200) return { ok: false, error: "query must be 200 characters or fewer" };
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
    const now = Date.now();
    const hits = listCal(s.events, userId)
      .filter((e) => !e.deletedAt && [e.title, e.description, e.location].some((f) => typeof f === "string" && f.toLowerCase().includes(q)))
      .map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: !!e.allDay, location: e.location || null, calendarId: e.calendarId, recurring: !!e.recurrence }));
    const t = (e) => new Date(e.start).getTime();
    const upcoming = hits.filter((e) => t(e) >= now).sort((a, b) => t(a) - t(b));
    const past = hits.filter((e) => t(e) < now).sort((a, b) => t(b) - t(a));
    const events = [...upcoming, ...past].slice(0, limit);
    return { ok: true, result: { query: q, events, total: hits.length } };
    } catch (e) { return handlerFailure(e); }
});

  // INC-84: an event whose end is not after its start corrupts every
  // downstream consumer — conflict checks, availability search and
  // occurrence expansion all assume a positive duration, and an
  // inverted event silently poisons each of them. All-day events may
  // end at the instant they start (single-day); timed events may not.
  function invalidEventRange(startIso, endIso, allDay) {
    const sMs = new Date(startIso).getTime();
    const eMs = new Date(endIso).getTime();
    if (isNaN(sMs) || isNaN(eMs)) return null; // malformed input is other validators' job
    if (eMs < sMs) return "end must be after start";
    if (eMs === sMs && !allDay) return "end must be after start";
    return null;
  }

  /** An agent can't book over what the person ruled out. The person can. */
  function overRule(ctx, userId, when) {
    const rule = ctx?.actor?.via === "agent" ? brokenRule(userId, when) : null;
    return rule ? { ok: false, error: "house_rule", message: `Their house rule says "${rule}". Pick another time, or ask them to book it themselves.` } : null;
  }

  registerLensAction("calendar", "events-create", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const calendars = ensureDefaultCalendars(s, userId);
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "title required" };
    const start = String(params.start || "");
    if (!start || isNaN(new Date(start).getTime())) return { ok: false, error: "valid start (ISO) required" };
    let end = String(params.end || "");
    if (!end || isNaN(new Date(end).getTime())) end = new Date(new Date(start).getTime() + 3_600_000).toISOString();
    const rangeError = invalidEventRange(start, end, Boolean(params.allDay));
    if (rangeError) return { ok: false, error: rangeError };
    const against = overRule(ctx, userId, { start, end, allDay: Boolean(params.allDay), tz: isValidZoneName(params.tz) ? params.tz : null });
    if (against) return against;
    let calendarId = String(params.calendarId || "");
    let targetOwnerId = userId;
    if (!calendars.find(c => c.id === calendarId)) {
      // Step 11: creating on a calendar shared with the caller writes
      // into the owner's store when their role allows it; a viewer is
      // refused in words instead of silently landing on their own.
      const shared = sharesForRecipient(s, userId).find(({ share }) => share.calendarId === calendarId);
      if (shared) {
        if (shared.share.role === "viewer") return { ok: false, error: "you can view this shared calendar, but not add to it" };
        targetOwnerId = shared.ownerId;
      } else {
        calendarId = (calendars.find(c => c.isDefault) || calendars[0]).id;
      }
    }
    const recurrence = normalizeRecurrence(params.recurrence);
    const tz = isValidZoneName(params.tz) ? String(params.tz) : null;
    if (recurrence && !recurrence.tz && tz) recurrence.tz = tz;
    const seq = ensureSeqCal(s, targetOwnerId);
    const event = {
      id: uidCal('evt'),
      number: `EV-${String(seq.evt).padStart(6, '0')}`,
      calendarId,
      title,
      description: String(params.description || ""),
      location: String(params.location || ""),
      start, end,
      tz,
      allDay: Boolean(params.allDay),
      recurrence,
      reminders: Array.isArray(params.reminders) ? params.reminders.map(r => Math.max(0, Number(r) || 0)) : [10],
      attendees: Array.isArray(params.attendees) ? params.attendees.map(String) : [],
      conferenceLink: String(params.conferenceLink || ""),
      createdAt: isoCal(),
      ...sourceOf(params.source),
    };
    seq.evt++;
    if (targetOwnerId !== userId) event.createdBy = userId;
    listCal(s.events, targetOwnerId).push(event);
    saveCal();
    return { ok: true, result: { event } };
    } catch (e) { return handlerFailure(e); }
});

  // Recurring edits take a scope, like Google Calendar:
  //  - "this": only the occurrence at params.occurrenceKey (stored as an override)
  //  - "following": that occurrence and later — the series is split in two
  //  - "all" (default): the whole series
  // Step 11 write access: own events always; shared-calendar events
  // only with editor/manager. Returns {list, event, ownerId, role} or
  // {error} when the event exists but the caller's role forbids it.
  function findWritableEvent(s, userId, eventId) {
    const own = listCal(s.events, userId);
    const mine = own.find((x) => x.id === eventId);
    if (mine) return { list: own, event: mine, ownerId: userId, role: null };
    for (const { ownerId, share } of sharesForRecipient(s, userId)) {
      const list = listCal(s.events, ownerId);
      const e = list.find((x) => x.id === eventId && x.calendarId === share.calendarId);
      if (!e) continue;
      if (share.role === "viewer") return { error: "you can view this shared calendar, but not change it" };
      return { list, event: e, ownerId, role: share.role };
    }
    return null;
  }

  registerLensAction("calendar", "events-update", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const found = findWritableEvent(s, userId, String(params.id || ""));
    if (found?.error) return { ok: false, error: found.error };
    const list = found ? found.list : listCal(s.events, userId);
    const e = found ? found.event : null;
    if (!e || e.deletedAt) return { ok: false, error: "event not found" };
    const against = (params.start || params.end) && overRule(ctx, userId, { start: params.start || e.start, end: params.end || e.end, allDay: params.allDay ?? e.allDay, tz: params.tz || e.tz });
    if (against) return against;
    const scope = params.scope === "this" || params.scope === "following" ? params.scope : "all";
    if (scope !== "all" && e.recurrence) {
      const key = params.occurrenceKey ? new Date(params.occurrenceKey) : null;
      if (!key || isNaN(key.getTime())) return { ok: false, error: "occurrenceKey required for a single-occurrence edit" };
      const keyIso = key.toISOString();
      const rec = normalizeRecurrence(e.recurrence);
      if (scope === "this") {
        const ov = { ...(rec.overrides[keyIso] || {}) };
        for (const k of ['title','description','location','conferenceLink']) if (typeof params[k] === 'string') ov[k] = params[k];
        for (const k of ['start','end']) if (typeof params[k] === 'string' && !isNaN(new Date(params[k]).getTime())) ov[k] = new Date(params[k]).toISOString();
        // INC-84: the override's effective range (its own start/end, or
        // the occurrence's) must stay valid, same rule as the series.
        const occDurationMs = new Date(e.end || e.start).getTime() - new Date(e.start).getTime();
        const ovStart = ov.start || keyIso;
        const ovEnd = ov.end || new Date(key.getTime() + occDurationMs).toISOString();
        const ovRangeError = invalidEventRange(ovStart, ovEnd, e.allDay);
        if (ovRangeError) return { ok: false, error: ovRangeError };
        rec.overrides = { ...rec.overrides, [keyIso]: ov };
        e.recurrence = rec;
        saveCal();
        return { ok: true, result: { event: e, scope, occurrencesAffected: 1 } };
      }
      // "following": end the original series the moment before this occurrence,
      // and start a new series here carrying the edits.
      if (key.getTime() <= new Date(e.start).getTime()) {
        // editing "following" from the very first occurrence is the whole series
      } else {
        const durationMs = new Date(e.end || e.start).getTime() - new Date(e.start).getTime();
        // F10: a count-bounded series keeps its remaining count on the
        // tail — dropping it turned "10 times" into an infinite series.
        let tailCount = null;
        if (rec.count != null) {
          const before = expandOccurrences(e, new Date(e.start), new Date(key.getTime()))
            .filter((o) => new Date(o.occurrenceStart).getTime() < key.getTime()).length;
          tailCount = Math.max(0, rec.count - before);
        }
        e.recurrence = { ...rec, count: null, until: new Date(key.getTime() - 1000).toISOString() };
        const seq = ensureSeqCal(s, userId);
        const tail = {
          ...e,
          id: uidCal('evt'),
          number: `EV-${String(seq.evt).padStart(6, '0')}`,
          start: keyIso,
          end: new Date(key.getTime() + durationMs).toISOString(),
          recurrence: { ...rec, until: rec.until, count: tailCount, exdates: rec.exdates.filter((d) => new Date(d) >= key), overrides: Object.fromEntries(Object.entries(rec.overrides).filter(([k]) => new Date(k) >= key)) },
          createdAt: isoCal(),
        };
        seq.evt++;
        list.push(tail);
        return applyEventEdits(tail, params, ctx, s, scope);
      }
    }
    return applyEventEdits(e, params, ctx, s, scope);
  });

  function applyEventEdits(e, params, ctx, s, scope) {
    // INC-84: validate the would-be range BEFORE mutating — an edit
    // that inverts the event (or zeroes a timed event's duration) is
    // rejected and the stored event is left untouched.
    const nextStart = (typeof params.start === 'string' && !isNaN(new Date(params.start).getTime())) ? params.start : e.start;
    const nextEnd = (typeof params.end === 'string' && !isNaN(new Date(params.end).getTime())) ? params.end : (e.end || e.start);
    const nextAllDay = typeof params.allDay === 'boolean' ? params.allDay : e.allDay;
    const rangeError = invalidEventRange(nextStart, nextEnd, nextAllDay);
    if (rangeError) return { ok: false, error: rangeError };
    for (const k of ['title','description','location','conferenceLink']) if (typeof params[k] === 'string') e[k] = params[k];
    for (const k of ['start','end']) {
      if (typeof params[k] === 'string' && !isNaN(new Date(params[k]).getTime())) e[k] = params[k];
    }
    if (typeof params.calendarId === 'string') {
      const mine = listCal(s.events, aidCal(ctx)).some((x) => x.id === e.id);
      const cal = mine ? listCal(s.calendars, aidCal(ctx)).find(c => c.id === params.calendarId) : null;
      if (cal) e.calendarId = cal.id;
    }
    if (typeof params.allDay === 'boolean') e.allDay = params.allDay;
    if (isValidZoneName(params.tz)) e.tz = String(params.tz);
    else if (params.tz === null) e.tz = null;
    if (Array.isArray(params.reminders)) e.reminders = params.reminders.map(r => Math.max(0, Number(r) || 0));
    // F6: applyEventEdits used to ignore attendees entirely, so a
    // collaborator edit silently kept the original list forever.
    if (Array.isArray(params.attendees)) e.attendees = [...new Set(params.attendees.map(a => String(a).trim()).filter(Boolean))];
    if (params.recurrence === null) e.recurrence = null;
    else if (params.recurrence) {
      const next = normalizeRecurrence(params.recurrence);
      if (next) {
        // A rule change keeps the exceptions the user already made.
        const prev = normalizeRecurrence(e.recurrence);
        if (prev && !Array.isArray(params.recurrence.exdates)) next.exdates = prev.exdates;
        if (prev && !params.recurrence.overrides) next.overrides = prev.overrides;
        if (!next.tz && isValidZoneName(params.tz)) next.tz = String(params.tz);
        // A 'following' save re-sends the form's rule (which describes
        // the pre-split series); the split's remaining count wins
        // unless the client explicitly sets a new one.
        if (scope === 'following' && next.count == null && prev && prev.count != null) next.count = prev.count;
        e.recurrence = next;
      }
    }
    saveCal();
    // F10: report how many occurrences this edit actually touched.
    let occurrencesAffected = null;
    if (e.recurrence) {
      const from = new Date(e.start);
      const horizon = new Date(from.getTime() + 10 * 365 * 86_400_000);
      occurrencesAffected = expandOccurrences(e, from, horizon).length;
    }
    return { ok: true, result: { event: e, scope, occurrencesAffected } };
  }

  registerLensAction("calendar", "events-delete", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const foundDel = findWritableEvent(s, aidCal(ctx), String(params.id || ""));
    if (foundDel?.error) return { ok: false, error: foundDel.error };
    const list = foundDel ? foundDel.list : listCal(s.events, aidCal(ctx));
    const i = list.findIndex(e => e.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "event not found" };
    const ev = list[i];
    if (ev.deletedAt) return { ok: false, error: "event not found" };
    const scope = params.scope === "this" || params.scope === "following" ? params.scope : "all";
    if (scope !== "all" && ev.recurrence) {
      const key = params.occurrenceKey ? new Date(params.occurrenceKey) : null;
      if (!key || isNaN(key.getTime())) return { ok: false, error: "occurrenceKey required for a single-occurrence delete" };
      const rec = normalizeRecurrence(ev.recurrence);
      if (scope === "this") {
        rec.exdates = [...new Set([...rec.exdates, key.toISOString()])];
        ev.recurrence = rec;
        saveCal();
        return { ok: true, result: { deleted: true, scope } };
      }
      if (key.getTime() > new Date(ev.start).getTime()) {
        ev.recurrence = { ...rec, count: null, until: new Date(key.getTime() - 1000).toISOString() };
        saveCal();
        return { ok: true, result: { deleted: true, scope } };
      }
    }
    // F12: a full delete is a SOFT delete — the event leaves every
    // surface (expansion returns nothing for it) but can be restored
    // from the trash until it is permanently deleted.
    ev.deletedAt = isoCal();
    saveCal();
    return { ok: true, result: { deleted: true, soft: true } };
  });

  registerLensAction("calendar", "events-trash-list", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const events = listCal(s.events, aidCal(ctx))
      .filter(e => e.deletedAt)
      .map(e => ({ id: e.id, title: e.title, start: e.start, end: e.end, deletedAt: e.deletedAt }))
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    return { ok: true, result: { events, count: events.length } };
  });

  registerLensAction("calendar", "events-restore", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = listCal(s.events, aidCal(ctx)).find(x => x.id === String(params.id || ""));
    if (!e || !e.deletedAt) return { ok: false, error: "trashed event not found" };
    delete e.deletedAt;
    saveCal();
    return { ok: true, result: { restored: e.id, event: e } };
  });

  registerLensAction("calendar", "events-delete-permanent", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listCal(s.events, aidCal(ctx));
    const i = list.findIndex(e => e.id === String(params.id || "") && e.deletedAt);
    if (i < 0) return { ok: false, error: "trashed event not found" };
    list.splice(i, 1);
    saveCal();
    return { ok: true, result: { deletedPermanently: params.id } };
  });

  // ── Conflict detection (real, STATE-backed) ───────────────────

  registerLensAction("calendar", "conflicts-check", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const start = new Date(params.start || "");
    const end = new Date(params.end || "");
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return { ok: false, error: "valid start/end required" };
    const excludeId = params.excludeEventId ? String(params.excludeEventId) : null;
    const windowStart = new Date(start.getTime() - 7 * 86_400_000);
    const windowEnd = new Date(end.getTime() + 7 * 86_400_000);
    const conflicts = [];
    for (const e of listCal(s.events, userId)) {
      if (excludeId && e.id === excludeId) continue;
      for (const occ of expandOccurrences(e, windowStart, windowEnd)) {
        const os = new Date(occ.occurrenceStart).getTime();
        const oe = new Date(occ.occurrenceEnd).getTime();
        if (os < end.getTime() && oe > start.getTime()) {
          conflicts.push({ eventId: e.id, title: e.title, start: occ.occurrenceStart, end: occ.occurrenceEnd });
        }
      }
    }
    const result = { hasConflict: conflicts.length > 0, conflicts };
    if (params.pairwise === true) {
      // All overlapping occurrence pairs in the window (the standalone
      // analyzer's view). Same occurrences, same expansion — one truth.
      const sorted = [...conflicts].sort((a, b) => a.start.localeCompare(b.start));
      const pairs = [];
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          if (sorted[j].start >= sorted[i].end) break;
          if (sorted[i].eventId === sorted[j].eventId) continue;
          const overlapMinutes = Math.round((Math.min(new Date(sorted[i].end).getTime(), new Date(sorted[j].end).getTime()) - new Date(sorted[j].start).getTime()) / 60000);
          if (overlapMinutes > 0) pairs.push({ a: sorted[i], b: sorted[j], overlapMinutes });
        }
      }
      result.pairs = pairs;
    }
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  // ── Availability / free slots ─────────────────────────────────

  registerLensAction("calendar", "availability-find", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const day = String(params.day || new Date().toISOString().slice(0, 10));
    const durationMin = Math.max(15, Math.min(480, Number(params.durationMin) || 30));
    const workStartHour = Number.isFinite(Number(params.workStartHour)) ? Number(params.workStartHour) : 9;
    const workEndHour = Number.isFinite(Number(params.workEndHour)) ? Number(params.workEndHour) : 18;
    // With a zone, the work window is wall-clock in that zone (9 AM in
    // New York is 13:00Z, not 09:00Z — the F1/F2 shifted-frame bug).
    // Without one, the legacy UTC framing stands.
    const tz = isValidZoneName(params.tz) ? String(params.tz) : null;
    let winStart, winEnd;
    if (tz) {
      const [yy, mm, dd] = day.split("-").map(Number);
      if (!yy || !mm || !dd) return { ok: false, error: "invalid day" };
      winStart = new Date(wallTimeInZoneToUtcMs(tz, yy, mm, dd, workStartHour, 0));
      winEnd = new Date(wallTimeInZoneToUtcMs(tz, yy, mm, dd, workEndHour, 0));
    } else {
      const dayStart = new Date(`${day}T00:00:00.000Z`);
      if (isNaN(dayStart.getTime())) return { ok: false, error: "invalid day" };
      winStart = new Date(dayStart.getTime() + workStartHour * 3_600_000);
      winEnd = new Date(dayStart.getTime() + workEndHour * 3_600_000);
    }
    // Collect busy blocks
    const busy = [];
    for (const e of listCal(s.events, userId)) {
      for (const occ of expandOccurrences(e, winStart, winEnd)) {
        busy.push([new Date(occ.occurrenceStart).getTime(), new Date(occ.occurrenceEnd).getTime()]);
      }
    }
    busy.sort((a, b) => a[0] - b[0]);
    // Walk the work window finding gaps ≥ duration
    const slots = [];
    let cursor = winStart.getTime();
    const durMs = durationMin * 60_000;
    for (const [bs, be] of busy) {
      if (bs - cursor >= durMs) slots.push({ start: new Date(cursor).toISOString(), end: new Date(bs).toISOString() });
      cursor = Math.max(cursor, be);
    }
    if (winEnd.getTime() - cursor >= durMs) slots.push({ start: new Date(cursor).toISOString(), end: winEnd.toISOString() });
    return { ok: true, result: { day, durationMin, freeSlots: slots, busyBlockCount: busy.length, tz: tz || "UTC", windowStart: winStart.toISOString(), windowEnd: winEnd.toISOString() } };
    } catch (e) { return handlerFailure(e); }
});


  // ── Free-time finder for groups (step 12) ─────────────────────────
  // Busy time is read only where the person has shared a calendar with
  // the caller (or is the caller) — free/busy is opt-in by sharing,
  // never a peek at a stranger's whole calendar. Working hours are
  // wall-clock in each person's own zone.
  registerLensAction("calendar", "availability-group", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const me = aidCal(ctx);
    const durationMin = Math.max(15, Math.min(480, Number(params.durationMin) || 60));
    const rangeStart = new Date(params.rangeStart || new Date().toISOString());
    const rangeEnd = new Date(params.rangeEnd || new Date(Date.now() + 7 * 86_400_000).toISOString());
    if (isNaN(rangeStart.getTime()) || isNaN(rangeEnd.getTime()) || rangeEnd <= rangeStart) {
      return { ok: false, error: "valid rangeStart/rangeEnd required" };
    }
    if (rangeEnd - rangeStart > 31 * 86_400_000) return { ok: false, error: "range is at most 31 days" };
    const defaultTz = isValidZoneName(params.tz) ? String(params.tz) : "UTC";
    const rawPeople = Array.isArray(params.people) && params.people.length
      ? params.people
      : (Array.isArray(params.invitees) ? params.invitees.map((name) => ({ name })) : []);
    const specs = [{ name: calUserLabel(me), userId: me, tz: defaultTz,
      workStartHour: Number(params.workStartHour) || 9, workEndHour: Number(params.workEndHour) || 17 }];
    const unknown = [];
    for (const raw of rawPeople.slice(0, 20)) {
      const name = String(raw?.name ?? raw ?? "").trim();
      if (!name) continue;
      const person = resolveCalUser(name);
      if (!person) { unknown.push(name); continue; }
      if (person.id === me) continue;
      specs.push({
        name: person.username, userId: person.id,
        tz: isValidZoneName(raw?.tz) ? String(raw.tz) : defaultTz,
        workStartHour: Number.isFinite(Number(raw?.workStartHour)) ? Number(raw.workStartHour) : (Number(params.workStartHour) || 9),
        workEndHour: Number.isFinite(Number(raw?.workEndHour)) ? Number(raw.workEndHour) : (Number(params.workEndHour) || 17),
      });
    }
    const includeWeekends = params.includeWeekends === true;
    const people = specs.map((spec) => {
      const busy = [];
      let shared = spec.userId === me;
      const visibleCalIds = new Set();
      if (spec.userId === me) {
        for (const c of ensureDefaultCalendars(s, me)) visibleCalIds.add(c.id);
      } else {
        for (const { ownerId, share } of sharesForRecipient(s, me)) {
          if (ownerId === spec.userId) { visibleCalIds.add(share.calendarId); shared = true; }
        }
      }
      if (shared) {
        for (const e of listCal(s.events, spec.userId)) {
          if (!visibleCalIds.has(e.calendarId)) continue;
          for (const occ of expandOccurrences(e, rangeStart, rangeEnd)) {
            busy.push([new Date(occ.occurrenceStart).getTime(), new Date(occ.occurrenceEnd).getTime()]);
          }
        }
      }
      return { ...spec, busy, shared };
    });
    const slots = [];
    const stepMs = 15 * 60_000;
    const durMs = durationMin * 60_000;
    const first = Math.ceil(rangeStart.getTime() / stepMs) * stepMs;
    for (let t = first; t + durMs <= rangeEnd.getTime() && slots.length < 50; t += stepMs) {
      let ok = true;
      for (const person of people) {
        const p = zonePartsAt(person.tz, t);
        const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
        if (!includeWeekends && (dow === 0 || dow === 6)) { ok = false; break; }
        const winStart = wallTimeInZoneToUtcMs(person.tz, p.year, p.month, p.day, person.workStartHour, 0);
        const winEnd = wallTimeInZoneToUtcMs(person.tz, p.year, p.month, p.day, person.workEndHour, 0);
        if (t < winStart || t + durMs > winEnd) { ok = false; break; }
        if (person.busy.some(([bs, be]) => t < be && t + durMs > bs)) { ok = false; break; }
      }
      if (ok) slots.push({ start: new Date(t).toISOString(), end: new Date(t + durMs).toISOString() });
    }
    return {
      ok: true,
      result: {
        durationMin, slots, unknown,
        people: people.map((p) => ({ name: p.name, tz: p.tz, busyCount: p.busy.length, shared: p.shared })),
        note: people.some((p) => !p.shared)
          ? "People who haven't shared a calendar with you count as free — ask them to share one for a true answer."
          : null,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Tasks + time blocking ─────────────────────────────────────

  registerLensAction("calendar", "tasks-list", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const status = ['todo', 'done', 'all'].includes(params.status) ? params.status : 'all';
    let list = listCal(s.tasks, aidCal(ctx));
    if (status !== 'all') list = list.filter(t => t.status === status);
    return { ok: true, result: { tasks: list.slice().sort((a, b) => (a.dueAt || 'zzz').localeCompare(b.dueAt || 'zzz')) } };
  });

  registerLensAction("calendar", "tasks-create", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "title required" };
    const seq = ensureSeqCal(s, userId);
    const task = {
      id: uidCal('task'),
      number: `TK-${String(seq.task).padStart(5, '0')}`,
      title,
      notes: String(params.notes || ""),
      dueAt: params.dueAt ? String(params.dueAt) : null,
      estimateMin: Math.max(0, Number(params.estimateMin) || 30),
      priority: ['low', 'medium', 'high'].includes(params.priority) ? params.priority : 'medium',
      status: 'todo',
      blockedEventId: null,   // set when time-blocked onto the calendar
      createdAt: isoCal(),
    };
    seq.task++;
    listCal(s.tasks, userId).push(task);
    saveCal();
    return { ok: true, result: { task } };
  });

  registerLensAction("calendar", "tasks-toggle", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const t = listCal(s.tasks, aidCal(ctx)).find(x => x.id === String(params.id || ""));
    if (!t) return { ok: false, error: "task not found" };
    t.status = t.status === 'done' ? 'todo' : 'done';
    t.completedAt = t.status === 'done' ? isoCal() : null;
    saveCal();
    return { ok: true, result: { task: t } };
  });

  registerLensAction("calendar", "tasks-delete", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listCal(s.tasks, aidCal(ctx));
    const i = list.findIndex(t => t.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "task not found" };
    list.splice(i, 1);
    saveCal();
    return { ok: true, result: { deleted: true } };
  });

  // Time-block a task — drops it onto the calendar as an event.
  registerLensAction("calendar", "tasks-time-block", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const calendars = ensureDefaultCalendars(s, userId);
    const task = listCal(s.tasks, userId).find(t => t.id === String(params.taskId || ""));
    if (!task) return { ok: false, error: "task not found" };
    const start = String(params.start || "");
    if (!start || isNaN(new Date(start).getTime())) return { ok: false, error: "valid start required" };
    const end = new Date(new Date(start).getTime() + task.estimateMin * 60_000).toISOString();
    const seq = ensureSeqCal(s, userId);
    const event = {
      id: uidCal('evt'),
      number: `EV-${String(seq.evt).padStart(6, '0')}`,
      calendarId: (calendars.find(c => c.isDefault) || calendars[0]).id,
      title: `⏳ ${task.title}`,
      description: task.notes,
      location: '',
      start, end,
      allDay: false,
      recurrence: null,
      reminders: [10],
      attendees: [],
      conferenceLink: '',
      fromTaskId: task.id,
      createdAt: isoCal(),
    };
    seq.evt++;
    listCal(s.events, userId).push(event);
    task.blockedEventId = event.id;
    saveCal();
    return { ok: true, result: { event, task } };
    } catch (e) { return handlerFailure(e); }
});

  // ── Natural-language event create (Fantastical parity) ────────

  registerLensAction("calendar", "nl-parse-event", (ctx, _a, params = {}) => {
  try {
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "text required" };
    const lower = text.toLowerCase();
    const now = new Date();
    // Recurrence
    let recurrence = null;
    if (/\bevery day\b|\bdaily\b/.test(lower)) recurrence = { freq: 'daily', interval: 1 };
    else if (/\bevery week\b|\bweekly\b|\bevery (mon|tue|wed|thu|fri|sat|sun)/.test(lower)) recurrence = { freq: 'weekly', interval: 1 };
    else if (/\bevery month\b|\bmonthly\b/.test(lower)) recurrence = { freq: 'monthly', interval: 1 };
    else if (/\bevery year\b|\bannually\b|\byearly\b/.test(lower)) recurrence = { freq: 'yearly', interval: 1 };
    // Time — am/pm, 24h after "at", a bare HH:MM, or the words
    // noon/midnight (F11: "tomorrow at noon" used to keep "at noon"
    // in the title and default to 9 AM).
    let hour = 9, minute = 0;
    const tm = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
    if (tm) {
      hour = parseInt(tm[1], 10) % 12;
      if (tm[3] === 'pm') hour += 12;
      minute = tm[2] ? parseInt(tm[2], 10) : 0;
    } else if (/\bnoon\b/.test(lower)) {
      hour = 12; minute = 0;
    } else if (/\bmidnight\b/.test(lower)) {
      hour = 0; minute = 0;
    } else {
      const tm24 = lower.match(/\b(\d{1,2}):(\d{2})\b/);
      if (tm24) { hour = parseInt(tm24[1], 10); minute = parseInt(tm24[2], 10); }
    }
    // Day — resolved as a WALL DATE in the caller's zone when one is
    // given (F1's frame rule), else in the server's local frame.
    const weekdays = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    const dowMatch = weekdays.findIndex(d => lower.includes(d) || lower.includes(d.slice(0, 3)));
    let dayDelta = 0;
    const tz = isValidZoneName(params.tz) ? String(params.tz) : null;
    let target;
    if (tz) {
      const p = zonePartsAt(tz, now.getTime());
      const todayDow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
      if (/\btomorrow\b/.test(lower)) dayDelta = 1;
      else if (dowMatch >= 0) {
        dayDelta = (dowMatch - todayDow + 7) % 7;
        if (dayDelta === 0) dayDelta = 7; // "next monday" semantics
      }
      target = new Date(wallTimeInZoneToUtcMs(tz, p.year, p.month, p.day + dayDelta, hour, minute));
    } else {
      target = new Date(now);
      if (/\btomorrow\b/.test(lower)) target.setDate(target.getDate() + 1);
      else if (/\btoday\b/.test(lower)) { /* keep */ }
      else if (dowMatch >= 0) {
        let delta = (dowMatch - target.getDay() + 7) % 7;
        if (delta === 0) delta = 7;
        target.setDate(target.getDate() + delta);
      }
      target.setHours(hour, minute, 0, 0);
    }
    // Duration
    let durMin = 60;
    const durM = lower.match(/\bfor\s+(\d{1,3})\s*(min|minute|hour|hr)/);
    if (durM) durMin = /hour|hr/.test(durM[2]) ? parseInt(durM[1], 10) * 60 : parseInt(durM[1], 10);
    // Conference link
    const conf = /\b(zoom|google meet|meet|teams|webex)\b/.test(lower) ? (lower.match(/\b(zoom|google meet|meet|teams|webex)\b/) || [])[1] : '';
    // Title = text minus the parsed time/day/recurrence noise
    const explicitNoonMidnight = /\bat\s+(noon|midnight)\b/i.test(text);
    let title = text
      .replace(/\bevery (day|week|month|year)\b/gi, '')
      .replace(/\b(daily|weekly|monthly|yearly|annually)\b/gi, '')
      .replace(/\bevery (mon|tue|wed|thu|fri|sat|sun)\w*/gi, '')
      .replace(/\b(today|tomorrow)\b/gi, '')
      .replace(new RegExp(`\\b(${weekdays.join('|')})\\b`, 'gi'), '')
      .replace(/\bat\s+(noon|midnight)\b/gi, '')
      // A bare noon/midnight is only a time expression when no explicit "at noon|midnight"
      // already supplied the time; otherwise it is part of the title ("Midnight snack at midnight").
      .replace(explicitNoonMidnight ? /(?!)/g : /\b(noon|midnight)\b/gi, '')
      .replace(/\bat\s+\d{1,2}(:\d{2})?\s*(am|pm)?\b/gi, '')
      .replace(/\b\d{1,2}(:\d{2})?\s*(am|pm)\b/gi, '')
      .replace(/\b\d{1,2}:\d{2}\b/gi, '')
      .replace(/\bfor\s+\d{1,3}\s*(min|minute|minutes|hour|hours|hr)\b/gi, '')
      .replace(/\bon\b/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!title) title = 'New event';
    return {
      ok: true,
      result: {
        parsed: {
          title,
          start: target.toISOString(),
          end: new Date(target.getTime() + durMin * 60_000).toISOString(),
          recurrence,
          conferenceLink: conf,
          durationMin: durMin,
        },
        sourceText: text,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── AI scheduling (Reclaim.ai parity — auto-place tasks in free slots) ─

  registerLensAction("calendar", "ai-auto-schedule", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    ensureDefaultCalendars(s, userId);
    const day = String(params.day || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
    const workStartHour = Number.isFinite(Number(params.workStartHour)) ? Number(params.workStartHour) : 9;
    const workEndHour = Number.isFinite(Number(params.workEndHour)) ? Number(params.workEndHour) : 18;
    // Same zone treatment as availability-find (S2): with a zone the
    // work window is wall-clock there; without one, legacy UTC framing.
    const tz = isValidZoneName(params.tz) ? String(params.tz) : null;
    let winStart, winEnd;
    if (tz) {
      const [yy, mm, dd] = day.split("-").map(Number);
      if (!yy || !mm || !dd) return { ok: false, error: "invalid day" };
      winStart = wallTimeInZoneToUtcMs(tz, yy, mm, dd, workStartHour, 0);
      winEnd = wallTimeInZoneToUtcMs(tz, yy, mm, dd, workEndHour, 0);
    } else {
      const dayStart = new Date(`${day}T00:00:00.000Z`);
      if (isNaN(dayStart.getTime())) return { ok: false, error: "invalid day" };
      winStart = dayStart.getTime() + workStartHour * 3_600_000;
      winEnd = dayStart.getTime() + workEndHour * 3_600_000;
    }
    // Busy blocks for the day
    const busy = [];
    for (const e of listCal(s.events, userId)) {
      for (const occ of expandOccurrences(e, new Date(winStart), new Date(winEnd))) {
        busy.push([new Date(occ.occurrenceStart).getTime(), new Date(occ.occurrenceEnd).getTime()]);
      }
    }
    busy.sort((a, b) => a[0] - b[0]);
    // Open tasks, highest priority + soonest due first
    const prioRank = { high: 0, medium: 1, low: 2 };
    const tasks = listCal(s.tasks, userId)
      .filter(t => t.status === 'todo' && !t.blockedEventId)
      .sort((a, b) => (prioRank[a.priority] - prioRank[b.priority]) || ((a.dueAt || 'zzz').localeCompare(b.dueAt || 'zzz')));
    // Greedy place each task into the earliest fitting gap
    const proposals = [];
    let cursor = winStart;
    let busyIdx = 0;
    function nextFreeStart(needMs) {
      while (busyIdx < busy.length) {
        if (busy[busyIdx][0] - cursor >= needMs) return cursor;
        cursor = Math.max(cursor, busy[busyIdx][1]);
        busyIdx++;
      }
      return (winEnd - cursor >= needMs) ? cursor : null;
    }
    for (const task of tasks) {
      const needMs = (task.estimateMin || 30) * 60_000;
      const startMs = nextFreeStart(needMs);
      if (startMs === null) break; // day full
      proposals.push({
        taskId: task.id,
        title: task.title,
        priority: task.priority,
        estimateMin: task.estimateMin,
        proposedStart: new Date(startMs).toISOString(),
        proposedEnd: new Date(startMs + needMs).toISOString(),
      });
      cursor = startMs + needMs;
    }
    return {
      ok: true,
      result: {
        day,
        proposals,
        scheduledCount: proposals.length,
        unscheduledCount: tasks.length - proposals.length,
        tz: tz || "UTC",
        note: "Proposals only — call tasks-time-block to commit each one.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Dashboard summary ────────────────────────────────────────

  registerLensAction("calendar", "calendar-dashboard-summary", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const calendars = ensureDefaultCalendars(s, userId);
    const now = new Date();
    // F7: the tiles used to expand occurrences from NOW, so everything
    // earlier today vanished from "Events today" and the tiles read
    // 0–2 against 3–4 real events. The counts now cover the user's
    // actual day and calendar week (Sunday-start, as the grid renders)
    // in their zone — the same store and instants as the grid.
    const tz = isValidZoneName(params.tz) ? String(params.tz) : null;
    let dayStartMs, dayEndMs, weekStartMs, weekEndMs;
    if (tz) {
      const p = zonePartsAt(tz, now.getTime());
      const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
      dayStartMs = wallTimeInZoneToUtcMs(tz, p.year, p.month, p.day, 0, 0);
      dayEndMs = wallTimeInZoneToUtcMs(tz, p.year, p.month, p.day + 1, 0, 0);
      weekStartMs = wallTimeInZoneToUtcMs(tz, p.year, p.month, p.day - dow, 0, 0);
      weekEndMs = wallTimeInZoneToUtcMs(tz, p.year, p.month, p.day - dow + 7, 0, 0);
    } else {
      const sod = new Date(now); sod.setHours(0, 0, 0, 0);
      const eod = new Date(sod); eod.setDate(eod.getDate() + 1);
      const sow = new Date(sod); sow.setDate(sow.getDate() - sow.getDay());
      const eow = new Date(sow); eow.setDate(eow.getDate() + 7);
      dayStartMs = sod.getTime(); dayEndMs = eod.getTime();
      weekStartMs = sow.getTime(); weekEndMs = eow.getTime();
    }
    let todayCount = 0, weekCount = 0;
    for (const e of listCal(s.events, userId)) {
      for (const occ of expandOccurrences(e, new Date(weekStartMs), new Date(weekEndMs))) {
        const os = new Date(occ.occurrenceStart).getTime();
        if (os >= weekStartMs && os < weekEndMs) weekCount++;
        if (os >= dayStartMs && os < dayEndMs) todayCount++;
      }
    }
    const tasks = listCal(s.tasks, userId);
    const openTasks = tasks.filter(t => t.status === 'todo').length;
    const overdueTasks = tasks.filter(t => t.status === 'todo' && t.dueAt && new Date(t.dueAt) < now).length;
    return {
      ok: true,
      result: {
        calendarCount: calendars.length,
        eventsToday: todayCount,
        eventsThisWeek: weekCount,
        openTasks,
        overdueTasks,
        unblockedTasks: tasks.filter(t => t.status === 'todo' && !t.blockedEventId).length,
        tz: tz || "local",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Appointment schedules (Google Calendar 2026 booking pages) ───────
  // Publish bookable windows; let others reserve time slots.

  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Almanac steps 7-9: booking hours live in the OWNER's time zone, the
  // public page is addressed by an unguessable token (never the schedule
  // id), and buffers / minimum notice / daily limit / questions are
  // enforced here on the server, not just drawn in the form.
  function normalizeScheduleSettings(params, base = {}) {
    const clampInt = (v, lo, hi, dflt) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
    };
    return {
      tz: isValidZoneName(params.tz) ? String(params.tz) : (base.tz || null),
      bufferMin: clampInt(params.bufferMin, 0, 240, base.bufferMin || 0),
      minNoticeMin: clampInt(params.minNoticeMin, 0, 10080, base.minNoticeMin || 0),
      dailyLimit: clampInt(params.dailyLimit, 0, 100, base.dailyLimit || 0),
      questions: Array.isArray(params.questions)
        ? params.questions.map((q) => String(q).trim().slice(0, 160)).filter(Boolean).slice(0, 5)
        : (base.questions || []),
    };
  }

  function ensureSchedulePublic(schedule, ownerId) {
    if (!schedule.ownerId) schedule.ownerId = ownerId;
    if (!isStrongShareToken(schedule.publicToken, "book")) schedule.publicToken = newShareToken("book");
    if (!Array.isArray(schedule.bookings)) schedule.bookings = [];
    return schedule;
  }

  function scheduleView(schedule) {
    return { ...schedule, bookingUrl: `/meet/${schedule.publicToken}`, bookingCount: schedule.bookings.length };
  }

  function findScheduleByPublicToken(s, token) {
    if (!isStrongShareToken(token, "book")) return null;
    for (const [ownerId, list] of s.appointmentSchedules) {
      if (!Array.isArray(list)) continue;
      const schedule = list.find((sc) => sc.publicToken === token);
      if (schedule) return { ownerId, schedule: ensureSchedulePublic(schedule, ownerId) };
    }
    return null;
  }

  // F5: a bookable slot must respect the owner's REAL calendar (events
  // expanded over the slot window), not just other bookings.
  function slotEventConflict(s, userId, slotStartMs, slotEndMs, ignoreEventId = null) {
    const winStart = new Date(slotStartMs - 7 * 86_400_000);
    const winEnd = new Date(slotEndMs + 7 * 86_400_000);
    for (const e of listCal(s.events, userId)) {
      if (ignoreEventId && e.id === ignoreEventId) continue;
      for (const occ of expandOccurrences(e, winStart, winEnd)) {
        const os = new Date(occ.occurrenceStart).getTime();
        const oe = new Date(occ.occurrenceEnd).getTime();
        if (os < slotEndMs && oe > slotStartMs) return e;
      }
    }
    return null;
  }

  function bookingStartMs(b) {
    const ms = new Date(b.slotStartUtc || b.slotStart).getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  // Every offered slot for one owner-zone date, with availability and
  // the reason it is closed. Legacy schedules without a zone keep the
  // old server-local naive frame so old links/tests keep their meaning.
  function computeSlots(s, ownerId, schedule, dateStr, nowMs = Date.now()) {
    const [y, mo, d] = dateStr.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    if (!schedule.availability.weekdays.includes(weekday)) {
      return { weekday, slots: [], reason: "not an available weekday" };
    }
    const tz = isValidZoneName(schedule.tz) ? schedule.tz : null;
    const bufferMs = (schedule.bufferMin || 0) * 60_000;
    const noticeMs = (schedule.minNoticeMin || 0) * 60_000;
    const dayBookings = schedule.bookings.filter((b) => {
      const ms = bookingStartMs(b);
      if (ms == null) return false;
      if (tz) {
        const p = zonePartsAt(tz, ms);
        return p.year === y && p.month === mo && p.day === d;
      }
      return String(b.slotStart || "").slice(0, 10) === dateStr;
    });
    const limitHit = schedule.dailyLimit > 0 && dayBookings.length >= schedule.dailyLimit;
    const slots = [];
    for (let mins = schedule.availability.startHour * 60;
         mins + schedule.durationMin <= schedule.availability.endHour * 60;
         mins += schedule.durationMin) {
      const h = Math.floor(mins / 60), mi = mins % 60;
      const hh = String(h).padStart(2, "0"), mm = String(mi).padStart(2, "0");
      const startMs = tz
        ? wallTimeInZoneToUtcMs(tz, y, mo, d, h, mi)
        : new Date(`${dateStr}T${hh}:${mm}:00`).getTime();
      const endMs = startMs + schedule.durationMin * 60_000;
      const startUtc = new Date(startMs).toISOString();
      const naive = `${dateStr}T${hh}:${mm}:00`;
      const booked = schedule.bookings.some((b) => b.slotStartUtc === startUtc || b.slotStart === naive);
      let reason = null;
      let clash = null;
      if (booked) reason = "already booked";
      else if (startMs <= nowMs) reason = "in the past";
      else if (startMs < nowMs + noticeMs) reason = "inside the minimum notice";
      else if (limitHit) reason = "daily limit reached";
      else {
        clash = slotEventConflict(s, ownerId, startMs - bufferMs, endMs + bufferMs);
        if (clash) reason = "owner is busy";
      }
      slots.push({
        slotStart: tz ? startUtc : naive,
        startUtc,
        endUtc: new Date(endMs).toISOString(),
        label: `${hh}:${mm}`,
        tz: tz || "server local",
        available: !reason,
        ...(reason ? { reason } : {}),
        ...(clash ? { conflictTitle: clash.title } : {}),
      });
    }
    return { weekday, slots };
  }

  function createBooking(s, ownerId, schedule, slot, { bookerName, bookerEmail, note, answers }) {
    const booking = {
      id: uidCal("bk"),
      slotStart: slot.slotStart,
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      bookerName,
      bookerEmail: bookerEmail || "",
      note: note || "",
      answers: answers || {},
      cancelToken: newShareToken("bkc"),
      bookedAt: isoCal(),
      eventId: null,
    };
    const calendars = ensureDefaultCalendars(s, ownerId);
    const seq = ensureSeqCal(s, ownerId);
    const answerText = Object.entries(booking.answers).map(([q, a]) => `${q}: ${a}`).join("\n");
    const mirror = {
      id: uidCal("evt"),
      number: `EV-${String(seq.evt).padStart(6, "0")}`,
      calendarId: (calendars.find((c) => c.isDefault) || calendars[0]).id,
      title: `${schedule.title} — ${bookerName}`,
      description: [booking.note, answerText].filter(Boolean).join("\n"),
      location: "",
      start: slot.startUtc,
      end: slot.endUtc,
      tz: schedule.tz || null,
      allDay: false,
      recurrence: null,
      reminders: [10],
      attendees: bookerEmail ? [bookerEmail] : [],
      conferenceLink: "",
      createdAt: isoCal(),
      bookingId: booking.id,
      appointmentScheduleId: schedule.id,
    };
    seq.evt++;
    listCal(s.events, ownerId).push(mirror);
    booking.eventId = mirror.id;
    schedule.bookings.push(booking);
    schedule.bookings.sort((a, b) => String(a.slotStartUtc || a.slotStart).localeCompare(String(b.slotStartUtc || b.slotStart)));
    saveCal();
    return booking;
  }

  function removeBooking(s, ownerId, schedule, booking) {
    const i = schedule.bookings.findIndex((b) => b.id === booking.id);
    if (i >= 0) schedule.bookings.splice(i, 1);
    if (booking.eventId) {
      const evList = listCal(s.events, ownerId);
      const ei = evList.findIndex((e) => e.id === booking.eventId);
      if (ei >= 0) evList.splice(ei, 1);
    }
    saveCal();
  }

  registerLensAction("calendar", "appointment-schedule-create", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = String(params.title || "").trim().slice(0, 120);
    if (!title) return { ok: false, error: "schedule title required" };
    const durationMin = Math.max(5, Math.min(480, Math.round(Number(params.durationMin) || 30)));
    const startHour = Math.max(0, Math.min(23, Math.round(Number(params.startHour) || 9)));
    const endHour = Math.max(startHour + 1, Math.min(24, Math.round(Number(params.endHour) || 17)));
    let weekdays = Array.isArray(params.weekdays)
      ? [...new Set(params.weekdays.map(Number).filter((d) => d >= 0 && d <= 6))]
      : [1, 2, 3, 4, 5];
    if (weekdays.length === 0) weekdays = [1, 2, 3, 4, 5];
    const schedule = ensureSchedulePublic({
      id: uidCal("appt"),
      title,
      description: String(params.description || "").trim().slice(0, 400),
      durationMin,
      availability: { weekdays: weekdays.sort((a, b) => a - b), startHour, endHour },
      ...normalizeScheduleSettings(params),
      bookings: [],
      createdAt: isoCal(),
    }, aidCal(ctx));
    listCal(s.appointmentSchedules, aidCal(ctx)).push(schedule);
    saveCal();
    return { ok: true, result: { schedule: scheduleView(schedule) } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "appointment-schedule-update", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schedule = listCal(s.appointmentSchedules, aidCal(ctx)).find((sc) => sc.id === params.id);
    if (!schedule) return { ok: false, error: "schedule not found" };
    if (typeof params.title === "string" && params.title.trim()) schedule.title = params.title.trim().slice(0, 120);
    if (typeof params.description === "string") schedule.description = params.description.trim().slice(0, 400);
    if (Number(params.durationMin) > 0) schedule.durationMin = Math.max(5, Math.min(480, Math.round(Number(params.durationMin))));
    const startHour = Number.isFinite(Number(params.startHour)) ? Math.max(0, Math.min(23, Math.round(Number(params.startHour)))) : schedule.availability.startHour;
    const endHour = Number.isFinite(Number(params.endHour)) ? Math.max(startHour + 1, Math.min(24, Math.round(Number(params.endHour)))) : schedule.availability.endHour;
    let weekdays = Array.isArray(params.weekdays)
      ? [...new Set(params.weekdays.map(Number).filter((d) => d >= 0 && d <= 6))]
      : schedule.availability.weekdays;
    if (weekdays.length === 0) weekdays = schedule.availability.weekdays;
    schedule.availability = { weekdays: weekdays.sort((a, b) => a - b), startHour, endHour };
    Object.assign(schedule, normalizeScheduleSettings(params, schedule));
    ensureSchedulePublic(schedule, aidCal(ctx));
    saveCal();
    return { ok: true, result: { schedule: scheduleView(schedule) } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "appointment-schedule-list", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schedules = listCal(s.appointmentSchedules, aidCal(ctx))
      .map((sc) => scheduleView(ensureSchedulePublic(sc, aidCal(ctx))));
    return { ok: true, result: { schedules, count: schedules.length } };
  });

  registerLensAction("calendar", "appointment-schedule-delete", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = listCal(s.appointmentSchedules, aidCal(ctx));
    const i = arr.findIndex((sc) => sc.id === params.id);
    if (i < 0) return { ok: false, error: "schedule not found" };
    const doomed = new Set((arr[i].bookings || []).map((b) => b.eventId).filter(Boolean));
    if (doomed.size > 0) {
      const evList = listCal(s.events, aidCal(ctx));
      for (let k = evList.length - 1; k >= 0; k--) if (doomed.has(evList[k].id)) evList.splice(k, 1);
    }
    arr.splice(i, 1);
    saveCal();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("calendar", "appointment-slots", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schedule = listCal(s.appointmentSchedules, aidCal(ctx)).find((sc) => sc.id === params.scheduleId);
    if (!schedule) return { ok: false, error: "schedule not found" };
    ensureSchedulePublic(schedule, aidCal(ctx));
    const dateStr = String(params.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { ok: false, error: "date required (YYYY-MM-DD)" };
    const { weekday, slots, reason } = computeSlots(s, aidCal(ctx), schedule, dateStr);
    return { ok: true, result: { date: dateStr, weekday: WEEKDAY_NAMES[weekday], durationMin: schedule.durationMin, tz: schedule.tz || null, slots, ...(reason ? { reason } : {}) } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "appointment-book", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const schedule = listCal(s.appointmentSchedules, userId).find((sc) => sc.id === params.scheduleId);
    if (!schedule) return { ok: false, error: "schedule not found" };
    ensureSchedulePublic(schedule, userId);
    const bookerName = String(params.bookerName || params.name || "").trim().slice(0, 120);
    if (!bookerName) return { ok: false, error: "bookerName required" };
    const wanted = String(params.slotStartUtc || params.slotStart || "");
    const dateStr = wanted.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return { ok: false, error: "valid slotStart required" };
    // Owner-zone date of the wanted instant (a UTC slot can sit on the
    // neighbouring owner date near midnight).
    let ownerDate = dateStr;
    const wantedMs = new Date(wanted).getTime();
    if (schedule.tz && Number.isFinite(wantedMs)) {
      const p = zonePartsAt(schedule.tz, wantedMs);
      ownerDate = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
    }
    const { slots } = computeSlots(s, userId, schedule, ownerDate);
    const slot = slots.find((sl) => sl.slotStart === wanted || sl.startUtc === wanted);
    if (!slot) return { ok: false, error: "that time is not an offered slot" };
    if (!slot.available) {
      if (slot.reason === "already booked") return { ok: false, error: "slot already booked" };
      if (slot.reason === "in the past") return { ok: false, error: "slot is in the past" };
      if (slot.conflictTitle) return { ok: false, error: `slot conflicts with "${slot.conflictTitle}" on your calendar` };
      return { ok: false, error: `slot unavailable: ${slot.reason}` };
    }
    const booking = createBooking(s, userId, schedule, slot, {
      bookerName,
      bookerEmail: isEmail(params.bookerEmail || params.email) ? String(params.bookerEmail || params.email).trim() : "",
      note: String(params.note || "").trim().slice(0, 400),
      answers: sanitizeAnswers(schedule, params.answers),
    });
    return { ok: true, result: { booking } };
    } catch (e) { return handlerFailure(e); }
});

  function sanitizeAnswers(schedule, raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const q of schedule.questions || []) {
      if (typeof raw[q] === "string") out[q] = raw[q].trim().slice(0, 500);
    }
    return out;
  }

  registerLensAction("calendar", "appointment-bookings", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schedule = listCal(s.appointmentSchedules, aidCal(ctx)).find((sc) => sc.id === params.scheduleId);
    if (!schedule) return { ok: false, error: "schedule not found" };
    const upcoming = schedule.bookings.filter((b) => (bookingStartMs(b) || 0) > Date.now());
    return { ok: true, result: { scheduleId: schedule.id, title: schedule.title, bookings: schedule.bookings, upcomingCount: upcoming.length } };
  });

  registerLensAction("calendar", "appointment-cancel-booking", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schedule = listCal(s.appointmentSchedules, aidCal(ctx)).find((sc) => sc.id === params.scheduleId);
    if (!schedule) return { ok: false, error: "schedule not found" };
    const booking = schedule.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "booking not found" };
    removeBooking(s, aidCal(ctx), schedule, booking);
    return { ok: true, result: { cancelled: params.bookingId } };
  });

  // ── Public booking page (step 8): token-addressed, signed-out ─────
  // The guest sees only free slots and the page's own questions — never
  // the owner's events, other bookings, or schedule id.
  registerLensAction("calendar", "public-booking-page", (_ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const found = findScheduleByPublicToken(s, String(params.token || ""));
    if (!found) return { ok: false, error: "booking page not found" };
    const { ownerId, schedule } = found;
    let dateStr = String(params.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const tz = schedule.tz || "UTC";
      const p = zonePartsAt(tz, Date.now());
      dateStr = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
    }
    const { slots } = computeSlots(s, ownerId, schedule, dateStr);
    return {
      ok: true,
      result: {
        schedule: {
          title: schedule.title,
          description: schedule.description || "",
          durationMin: schedule.durationMin,
          tz: schedule.tz || null,
          questions: schedule.questions || [],
          // Working weekdays (0=Sun..6=Sat, owner-zone calendar days) so
          // the public picker can disable days the host never offers
          // instead of letting a guest pick a Saturday and find no slots.
          weekdays: schedule.availability?.weekdays || [1, 2, 3, 4, 5],
          ownerName: calUserLabel(ownerId),
        },
        date: dateStr,
        slots: slots.filter((sl) => sl.available)
          .map((sl) => ({ startUtc: sl.startUtc, endUtc: sl.endUtc, available: true })),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // Per-token booking attempts, in memory: a public write endpoint gets
  // a ceiling even before the route-level rate limiter.
  const _publicBookAttempts = new Map();
  function publicBookRateOk(token) {
    const now = Date.now();
    const arr = (_publicBookAttempts.get(token) || []).filter((t) => now - t < 3_600_000);
    if (arr.length >= 30) { _publicBookAttempts.set(token, arr); return false; }
    arr.push(now);
    _publicBookAttempts.set(token, arr);
    return true;
  }

  registerLensAction("calendar", "public-book", (_ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const token = String(params.token || "");
    const found = findScheduleByPublicToken(s, token);
    if (!found) return { ok: false, error: "booking page not found" };
    if (!publicBookRateOk(token)) return { ok: false, error: "too many booking attempts — try again later" };
    const { ownerId, schedule } = found;
    const name = String(params.name || params.bookerName || "").trim().slice(0, 120);
    const email = String(params.email || params.bookerEmail || "").trim().slice(0, 160);
    if (!name) return { ok: false, error: "your name is required" };
    if (!isEmail(email)) return { ok: false, error: "a valid email is required" };
    const wanted = String(params.slotStartUtc || params.slotStart || "");
    const wantedMs = new Date(wanted).getTime();
    if (!Number.isFinite(wantedMs)) return { ok: false, error: "pick a time first" };
    let ownerDate = wanted.slice(0, 10);
    if (schedule.tz) {
      const p = zonePartsAt(schedule.tz, wantedMs);
      ownerDate = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
    }
    const { slots } = computeSlots(s, ownerId, schedule, ownerDate);
    const slot = slots.find((sl) => sl.startUtc === new Date(wantedMs).toISOString());
    if (!slot) return { ok: false, error: "that time is not an offered slot" };
    if (!slot.available) return { ok: false, error: "that time was just taken — pick another" };
    const booking = createBooking(s, ownerId, schedule, slot, {
      bookerName: name,
      bookerEmail: email,
      note: String(params.note || "").trim().slice(0, 400),
      answers: sanitizeAnswers(schedule, params.answers),
    });
    notifyCalUser(ownerId, "booking",
      `${name} booked "${schedule.title}" for ${slot.startUtc}${schedule.tz ? ` (${schedule.tz})` : ""}.`);
    return {
      ok: true,
      result: {
        booking: {
          id: booking.id, title: schedule.title,
          startUtc: booking.slotStartUtc, endUtc: booking.slotEndUtc,
          tz: schedule.tz || null, bookerName: name,
        },
        cancelToken: booking.cancelToken,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "public-book-cancel", (_ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const found = findScheduleByPublicToken(s, String(params.token || ""));
    if (!found) return { ok: false, error: "booking page not found" };
    const { ownerId, schedule } = found;
    const cancelToken = String(params.cancelToken || "");
    if (!isStrongShareToken(cancelToken, "bkc")) return { ok: false, error: "cancel link not recognized" };
    const booking = schedule.bookings.find((b) => b.cancelToken === cancelToken);
    if (!booking) return { ok: false, error: "booking not found" };
    removeBooking(s, ownerId, schedule, booking);
    notifyCalUser(ownerId, "booking",
      `${booking.bookerName} cancelled "${schedule.title}" (${booking.slotStartUtc || booking.slotStart}).`);
    return { ok: true, result: { cancelled: true } };
    } catch (e) { return handlerFailure(e); }
});

  // ═══════════════════════════════════════════════════════════════
  //  Backlog parity — external account sync, calendar sharing,
  //  firing reminders, working-location / OOO event types,
  //  conference-link auto-gen, guest RSVP + invites.
  // ═══════════════════════════════════════════════════════════════

  function ensureBacklogMaps(s) {
    if (!(s.connectedAccounts instanceof Map)) s.connectedAccounts = new Map();   // userId -> Array<Account>
    if (!(s.calendarShares instanceof Map)) s.calendarShares = new Map();          // userId -> Array<Share>
    if (!(s.reminderQueue instanceof Map)) s.reminderQueue = new Map();            // userId -> Array<Notification>
    if (!(s.eventInvites instanceof Map)) s.eventInvites = new Map();              // userId -> Array<Invite>
    return s;
  }

  // ── Item 1 — Two-way external account sync (Google / Outlook) ──
  // Real ICS-URL subscription model (free, keyless): the user connects
  // an account by pasting their calendar's public/secret iCal feed URL.
  // sync pulls live events from that feed via cachedFetchJson-equivalent
  // fetch + ical-parse, importing them into a dedicated calendar.

  registerLensAction("calendar", "accounts-connect", async (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const userId = aidCal(ctx);
    const provider = ['google', 'outlook', 'apple', 'ics'].includes(params.provider) ? params.provider : 'ics';
    const label = String(params.label || "").trim().slice(0, 80);
    const icsUrl = String(params.icsUrl || "").trim();
    if (!label) return { ok: false, error: "label required" };
    if (!/^https?:\/\//i.test(icsUrl)) return { ok: false, error: "valid icsUrl (https) required" };
    // Refuse loopback/private/link-local/metadata/credentialed feed URLs before any request.
    const icsProblem = icsUrlProblem(icsUrl);
    if (icsProblem) return { ok: false, error: `icsUrl refused: ${icsProblem}` };
    // F14: validate the feed BEFORE the account exists — fetch it and parse-check it, so a bogus URL can never
    // become a "connected" account that only fails later at Sync time. The fetch is SSRF-guarded
    // (lib/ics-fetch.js -> lib/public-fetch): DNS/private-IP pin, per-hop redirect validation, timeout, size cap.
    const fetched = await fetchIcsText(icsUrl);
    if (!fetched.ok) return { ok: false, error: fetched.status ? `${fetched.error} — check the URL and try again` : fetched.error };
    const icsText = fetched.text;
    if (!icsText.includes("BEGIN:VCALENDAR")) return { ok: false, error: "that URL did not return an iCalendar (VCALENDAR) feed" };
    const validatedEventCount = (icsText.match(/BEGIN:VEVENT/g) || []).length;
    const account = {
      id: uidCal('acct'),
      provider,
      label,
      icsUrl,
      direction: ['pull', 'push', 'two-way'].includes(params.direction) ? params.direction : 'two-way',
      lastSyncAt: null,
      lastSyncCount: 0,
      validatedEventCount,
      connectedAt: isoCal(),
    };
    listCal(s.connectedAccounts, userId).push(account);
    saveCal();
    return { ok: true, result: { account, validatedEventCount } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "accounts-list", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    return { ok: true, result: { accounts: listCal(s.connectedAccounts, aidCal(ctx)) } };
  });

  // Track C — return the connector-OAuth authorize URL the frontend redirects to
  // so the user grants real Google Calendar access. Tokens persist under
  // connector_id "google_calendar" (what writeGoogleCalendarEvent reads). Scope
  // is least-privilege calendar.events (read/write events, not the whole calendar).
  registerLensAction("calendar", "accounts-connect-google", (_ctx, _a, params = {}) => {
    const scope = "https://www.googleapis.com/auth/calendar.events";
    const qs = new URLSearchParams({ token_key: "google_calendar", scopes: scope });
    if (params.redirect) qs.set("redirect", String(params.redirect));
    return {
      ok: true,
      result: {
        provider: "google",
        authorizeUrl: `/api/oauth/google/authorize?${qs.toString()}`,
        scopes: [scope],
      },
    };
  });

  // Track C — push an event back to the provider (real two-way sync). Honors the
  // account's direction (pull accounts refuse) and only supports providers with a
  // real connector client (Google today). Returns honest reasons; when no OAuth
  // credential is stored the connector client replies no_token/connector_not_configured.
  registerLensAction("calendar", "accounts-push-event", async (ctx, _a, params = {}) => {
    try {
      const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
      ensureBacklogMaps(s);
      const userId = aidCal(ctx);
      const acct = listCal(s.connectedAccounts, userId).find((a) => a.id === String(params.accountId || ""));
      if (!acct) return { ok: false, error: "account not found" };
      if (!["push", "two-way"].includes(acct.direction)) {
        return { ok: false, reason: "direction_pull_no_push", direction: acct.direction };
      }
      if (acct.provider !== "google") {
        return { ok: false, reason: "push_unsupported_provider", provider: acct.provider };
      }
      const event = params.event || {};
      if (!event.title && !event.summary) return { ok: false, error: "event.title required" };
      const res = await writeGoogleCalendarEvent(ctx.db, userId, event);
      if (!res.ok) return { ok: false, reason: res.reason || "push_failed", detail: res };
      acct.lastSyncAt = isoCal();
      saveCal();
      return { ok: true, result: { pushed: true, providerEventId: res.data?.id || null } };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  // Track C — pull events from the real Google Calendar API (not the legacy ICS
  // path). Reading is always safe regardless of the account's push/pull direction.
  // params: { accountId?, calendarId?, timeMin?, timeMax?, maxResults?, q? }.
  // Honest reasons when no OAuth credential is stored (no_token / connector_not_configured).
  registerLensAction("calendar", "accounts-pull-events", async (ctx, _a, params = {}) => {
    try {
      const userId = aidCal(ctx);
      if (!userId || userId === "anon") return { ok: false, reason: "no_user", error: "no_user" };
      if (!ctx?.db) return { ok: false, error: "db unavailable" };
      // If an accountId is given, require it to be a google account; otherwise
      // pull the user's primary google calendar directly.
      if (params.accountId) {
        const s = getCalState();
        const acct = s ? listCal(s.connectedAccounts, userId).find((a) => a.id === String(params.accountId)) : null;
        if (!acct) return { ok: false, error: "account not found" };
        if (acct.provider !== "google") return { ok: false, reason: "pull_unsupported_provider", error: "pull_unsupported_provider", provider: acct.provider };
      }
      for (const key of ["timeMin", "timeMax"]) {
        const v = params[key];
        if (v != null && String(v).trim() !== "" && !Number.isFinite(new Date(v).getTime())) {
          return { ok: false, error: "invalid_input", reason: "invalid_time" };
        }
      }
      const res = await readGoogleCalendarEvents(ctx.db, userId, {
        calendarId: params.calendarId || "primary",
        timeMin: params.timeMin,
        timeMax: params.timeMax,
        maxResults: params.maxResults,
        q: params.q,
      });
      // Mirror the connector reason into `error` so the calendar UI can detect
      // the not-connected state (lensRun surfaces `error`, not `reason`).
      if (!res.ok) return { ok: false, reason: res.reason || "pull_failed", error: res.reason || "pull_failed", detail: res };
      return { ok: true, result: { events: res.events, nextPageToken: res.nextPageToken, source: "google" } };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  registerLensAction("calendar", "accounts-disconnect", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const list = listCal(s.connectedAccounts, aidCal(ctx));
    const i = list.findIndex(a => a.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "account not found" };
    list.splice(i, 1);
    saveCal();
    return { ok: true, result: { disconnected: true } };
  });

  registerLensAction("calendar", "accounts-sync", async (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const userId = aidCal(ctx);
    const account = listCal(s.connectedAccounts, userId).find(a => a.id === String(params.id || ""));
    if (!account) return { ok: false, error: "account not found" };
    // SSRF-guarded: the URL is user-supplied. lib/ics-fetch.js goes through lib/public-fetch (scheme + private-IP +
    // DNS-rebinding pin), re-validates every redirect hop, and caps time and size.
    const fetched = await fetchIcsText(account.icsUrl);
    if (!fetched.ok) return { ok: false, error: fetched.error };
    const ics = fetched.text;
    if (!ics.includes("BEGIN:VCALENDAR")) return { ok: false, error: "feed did not return a valid VCALENDAR" };
    // Reuse the ical-parse logic.
    const unfolded = ics.replace(/\r\n[ \t]/g, "");
    const incoming = [];
    let cur = null;
    for (const line of unfolded.split(/\r?\n/)) {
      if (line === "BEGIN:VEVENT") { cur = {}; continue; }
      if (line === "END:VEVENT") { if (cur) incoming.push(cur); cur = null; continue; }
      if (!cur) continue;
      const sep = line.indexOf(":");
      if (sep < 0) continue;
      const key = line.slice(0, sep).split(";")[0].toUpperCase();
      const value = line.slice(sep + 1);
      if (key === "UID") cur.uid = value;
      else if (key === "SUMMARY") cur.summary = icsUnescape(value);
      else if (key === "DESCRIPTION") cur.description = icsUnescape(value);
      else if (key === "LOCATION") cur.location = icsUnescape(value);
      else if (key === "DTSTART") { cur.start = parseIcsDate(value); cur.tzid = (line.slice(0, sep).match(/TZID=([^;:]+)/) || [])[1] || null; }
      else if (key === "DTEND") cur.end = parseIcsDate(value);
      else if (key === "RRULE") cur.rrule = value;
    }
    // Dedicated calendar per account.
    const calendars = ensureDefaultCalendars(s, userId);
    let synced = calendars.find(c => c.externalAccountId === account.id);
    if (!synced) {
      const seq = ensureSeqCal(s, userId);
      synced = {
        id: uidCal('cal'),
        number: `CAL-${String(seq.cal).padStart(3, '0')}`,
        name: account.label,
        color: CAL_COLORS[calendars.length % CAL_COLORS.length],
        visible: true,
        isDefault: false,
        externalAccountId: account.id,
        readOnly: account.direction === 'pull',
        createdAt: isoCal(),
      };
      seq.cal++;
      calendars.push(synced);
    }
    const events = listCal(s.events, userId);
    let imported = 0, updated = 0;
    const seq = ensureSeqCal(s, userId);
    for (const inc of incoming) {
      if (!inc.start || isNaN(new Date(inc.start).getTime())) continue;
      const extKey = inc.uid ? `${account.id}:${inc.uid}` : null;
      const existing = extKey ? events.find(e => e.externalKey === extKey) : null;
      const tz = isValidZoneName(inc.tzid) ? inc.tzid : null;
      const startIso = icsNaiveToUtcIso(inc.start, tz);
      const end = inc.end && !isNaN(new Date(inc.end).getTime())
        ? icsNaiveToUtcIso(inc.end, tz)
        : new Date(new Date(startIso).getTime() + 3_600_000).toISOString();
      const recurrence = normalizeRecurrence(parseRrule(inc.rrule, tz));
      if (existing) {
        existing.title = inc.summary || existing.title;
        existing.description = inc.description || "";
        existing.location = inc.location || "";
        existing.start = startIso;
        existing.end = end;
        existing.tz = tz;
        existing.recurrence = recurrence;
        updated++;
      } else {
        events.push({
          id: uidCal('evt'),
          number: `EV-${String(seq.evt).padStart(6, '0')}`,
          calendarId: synced.id,
          title: inc.summary || "Untitled event",
          description: inc.description || "",
          location: inc.location || "",
          start: startIso, end,
          tz,
          allDay: false,
          recurrence,
          reminders: [10],
          attendees: [],
          conferenceLink: "",
          externalKey: extKey,
          externalAccountId: account.id,
          createdAt: isoCal(),
        });
        seq.evt++;
        imported++;
      }
    }
    account.lastSyncAt = isoCal();
    account.lastSyncCount = incoming.length;
    saveCal();
    return { ok: true, result: { accountId: account.id, calendarId: synced.id, feedEvents: incoming.length, imported, updated, direction: account.direction } };
  });

  // ── Item 2 — Calendar sharing + per-calendar permissions ──────

  registerLensAction("calendar", "calendar-share", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const userId = aidCal(ctx);
    let ownerId = userId;
    let cal = listCal(s.calendars, userId).find(c => c.id === String(params.calendarId || ""));
    if (!cal) {
      // A manager on a shared calendar may share it further.
      const managed = sharesForRecipient(s, userId)
        .find(({ share }) => share.calendarId === String(params.calendarId || "") && share.role === "manager");
      if (managed) {
        ownerId = managed.ownerId;
        cal = listCal(s.calendars, ownerId).find(c => c.id === managed.share.calendarId);
      }
    }
    if (!cal) return { ok: false, error: "calendar not found" };
    const sharedWith = String(params.sharedWith || "").trim().slice(0, 160);
    if (!sharedWith) return { ok: false, error: "sharedWith (username or email) required" };
    // Step 2 (honest sends): a share to a made-up name used to save
    // silently and reach nobody. Resolve the person server-side first;
    // unknown names are refused in plain words.
    const person = resolveCalUser(sharedWith);
    if (!person) return { ok: false, error: `${sharedWith.replace(/^@/, "")} doesn't have a Concord account` };
    if (person.id === ownerId) return { ok: false, error: "that's the calendar owner's own calendar" };
    const role = ['viewer', 'editor', 'manager'].includes(params.role) ? params.role : 'viewer';
    const list = listCal(s.calendarShares, ownerId);
    const existing = list.find(sh => sh.calendarId === cal.id && String(sh.sharedWithUserId || "") === person.id);
    if (existing) {
      existing.role = role;
      existing.sharedWith = person.username;
      existing.sharedWithUserId = person.id;
      saveCal();
      notifyCalUser(person.id, "calendar-share",
        `${calUserLabel(userId)} changed your access to the "${cal.name}" calendar to ${role}.`);
      return { ok: true, result: { share: existing, updated: true } };
    }
    const share = {
      id: uidCal('shr'),
      calendarId: cal.id,
      calendarName: cal.name,
      sharedWith: person.username,
      sharedWithUserId: person.id,
      role,
      createdAt: isoCal(),
    };
    list.push(share);
    saveCal();
    notifyCalUser(person.id, "calendar-share",
      `${calUserLabel(userId)} shared the "${cal.name}" calendar with you (${role}). It is under "Shared with me" in Calendar.`);
    return { ok: true, result: { share } };
  });

  registerLensAction("calendar", "calendar-shares-list", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    let list = listCal(s.calendarShares, aidCal(ctx));
    if (params.calendarId) list = list.filter(sh => sh.calendarId === String(params.calendarId));
    return { ok: true, result: { shares: list, count: list.length } };
  });

  registerLensAction("calendar", "calendar-unshare", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const me = aidCal(ctx);
    for (const [ownerId, list] of s.calendarShares) {
      if (!Array.isArray(list)) continue;
      const i = list.findIndex(sh => sh.id === String(params.id || ""));
      if (i < 0) continue;
      const share = list[i];
      const isManager = sharedAccess(s, me, ownerId, share.calendarId) === "manager";
      if (ownerId !== me && String(share.sharedWithUserId || "") !== String(me) && !isManager) {
        return { ok: false, error: "only the owner, a manager, or the person it is shared with can remove this share" };
      }
      list.splice(i, 1);
      saveCal();
      if (String(share.sharedWithUserId || "") !== String(me)) {
        notifyCalUser(share.sharedWithUserId, "calendar-share",
          `Your access to the "${share.calendarName || "shared"}" calendar was removed.`);
      }
      return { ok: true, result: { unshared: true } };
    }
    return { ok: false, error: "share not found" };
  });

  // ── Item 3 — Reminders / notifications that actually fire ─────
  // reminders-due computes which event-reminder offsets are now in
  // the firing window and emits them as persisted notifications.

  // S8 completion — the bell half. A fired reminder also lands in the
  // global Notifications bell through the platform notification
  // substrate (createNotification, server/emergent/social-layer.js) —
  // the same write path likes/comments/DMs use, read back by
  // server/routes/social-core.js for GET /api/social/notifications,
  // and pushed live over the social:notification socket. The payload
  // mirrors the budget-alert cycle's scheduler precedent: { userId,
  // type, content } — no fromUserId/postId (a reminder is not a post
  // and has no other actor). Fire-and-forget, artistry-style: a
  // substrate failure must never fail a calendar action. Called ONLY
  // from the materialization branch of reminders-due, which the
  // firedKeys guard runs exactly once per (event, occurrence,
  // offset) — re-polls can never duplicate a bell entry.
  function notifyReminderBell(userId, note, tz) {
    try {
      const STATE = globalThis._concordSTATE;
      if (!STATE || !userId) return;
      const at = new Date(note.occurrenceStart).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(isValidZoneName(tz) ? { timeZone: tz } : { timeZone: "UTC", timeZoneName: "short" }) });
      createNotification(STATE, {
        userId,
        type: "reminder",
        content: note.missed
          ? `Missed reminder: "${note.eventTitle}" started ${at} (its ${note.offsetMin}-minute reminder).`
          : `Reminder: "${note.eventTitle}" starts ${at} (${note.offsetMin} min before).`,
      });
    } catch (_e) { /* best effort — never break reminders over the bell */ }
  }

  // Step 13: one firing core, two callers — the page poll
  // (reminders-due) and the server heartbeat sweep
  // (reminders-sweep), so a reminder reaches the bell with no page open.
  function fireDueReminders(s, userId, now, lookAheadMin = 0) {
    const queue = listCal(s.reminderQueue, userId);
    const firedKeys = new Set(queue.map(n => n.key));
    // F8: a reminder fires at its NOMINAL time (event start − offset).
    // The old code materialized anything inside the caller's look-ahead
    // as already "fired" (~29 min early in the review) and silently
    // dropped reminders whose event had already started. Now: due
    // reminders materialize once fireAt <= now; ones whose event has
    // begun are marked missed (24 h window — older history stays
    // history); look-ahead only feeds the separate `upcoming` list.
    const winStart = new Date(now - 86_400_000);
    const winEnd = new Date(now + 30 * 86_400_000);
    let firedNow = 0;
    const upcoming = [];
    for (const e of listCal(s.events, userId)) {
      const reminders = Array.isArray(e.reminders) ? e.reminders : [];
      if (reminders.length === 0) continue;
      for (const occ of expandOccurrences(e, winStart, winEnd)) {
        const occMs = new Date(occ.occurrenceStart).getTime();
        for (const offsetMin of reminders) {
          const fireAt = occMs - Number(offsetMin) * 60_000;
          const key = `${e.id}:${occ.occurrenceStart}:${offsetMin}`;
          if (firedKeys.has(key)) continue;
          if (fireAt <= now && occMs > now - 86_400_000) {
            const note = {
              id: uidCal('ntf'),
              key,
              eventId: e.id,
              eventTitle: e.title,
              occurrenceStart: occ.occurrenceStart,
              offsetMin: Number(offsetMin),
              fireAt: new Date(fireAt).toISOString(),
              surfacedAt: isoCal(),
              missed: occMs <= now,
              acknowledged: false,
              snoozedUntil: null,
            };
            queue.push(note);
            notifyReminderBell(userId, note, e.tz || e.recurrence?.tz);
            firedKeys.add(key);
            firedNow++;
          } else if (lookAheadMin > 0 && fireAt > now && fireAt <= now + lookAheadMin * 60_000) {
            upcoming.push({
              eventId: e.id, eventTitle: e.title,
              occurrenceStart: occ.occurrenceStart,
              offsetMin: Number(offsetMin),
              fireAt: new Date(fireAt).toISOString(),
            });
          }
        }
      }
    }
    if (firedNow > 0) saveCal();
    upcoming.sort((a, b) => a.fireAt.localeCompare(b.fireAt));
    return { firedNow, upcoming, queue };
  }

  registerLensAction("calendar", "reminders-due", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const userId = aidCal(ctx);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const lookAheadMin = Math.max(0, Math.min(1440, Number(params.lookAheadMin) || 0));
    const { firedNow, upcoming, queue } = fireDueReminders(s, userId, now, lookAheadMin);
    const pending = queue
      .filter(n => !n.acknowledged && (!n.snoozedUntil || n.snoozedUntil <= nowIso))
      .sort((a, b) => String(a.fireAt || a.occurrenceStart).localeCompare(String(b.fireAt || b.occurrenceStart)));
    return { ok: true, result: { firedNow, pending, pendingCount: pending.length, upcoming } };
    } catch (e) { return handlerFailure(e); }
});

  // Server heartbeat entry (registered in server.js): fires due
  // reminders for every user. System/admin callers only — a member
  // calling this could otherwise trigger other people's bells early
  // (firedKeys makes it once-only, but the gate is the honest shape).
  registerLensAction("calendar", "reminders-sweep", (ctx, _a, _p = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const role = ctx?.actor?.role;
    if (!(ctx?.actor?.system === true || role === "admin" || role === "owner" || role === "founder")) {
      return { ok: false, error: "reminders-sweep is a server job" };
    }
    ensureBacklogMaps(s);
    const now = Date.now();
    let firedNow = 0, users = 0;
    for (const userId of s.events.keys()) {
      if (userId === "anon") continue;
      users++;
      firedNow += fireDueReminders(s, userId, now, 0).firedNow;
    }
    return { ok: true, result: { firedNow, users } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "reminders-acknowledge", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const queue = listCal(s.reminderQueue, aidCal(ctx));
    if (params.all === true) {
      let n = 0;
      for (const note of queue) if (!note.acknowledged) { note.acknowledged = true; note.acknowledgedAt = isoCal(); n++; }
      saveCal();
      return { ok: true, result: { acknowledged: n } };
    }
    const note = queue.find(x => x.id === String(params.id || ""));
    if (!note) return { ok: false, error: "notification not found" };
    // Snooze is not dismiss (F8): it hides the reminder until the snooze
    // expires without consuming it.
    const snoozeMin = Math.max(0, Math.min(1440, Number(params.snoozeMin) || 0));
    if (snoozeMin > 0) {
      note.snoozedUntil = new Date(Date.now() + snoozeMin * 60_000).toISOString();
      saveCal();
      return { ok: true, result: { notification: note, snoozedUntil: note.snoozedUntil } };
    }
    note.acknowledged = true;
    note.acknowledgedAt = isoCal();
    saveCal();
    return { ok: true, result: { notification: note } };
  });

  // ── Item 4 — Working-location + out-of-office event types ─────
  // Real first-class typed events stored in the same events array with
  // an eventCategory tag, so they render distinctly and feed availability.

  registerLensAction("calendar", "status-event-create", (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const calendars = ensureDefaultCalendars(s, userId);
    const kind = ['working-location', 'out-of-office', 'focus-time'].includes(params.kind) ? params.kind : null;
    if (!kind) return { ok: false, error: "kind must be working-location | out-of-office | focus-time" };
    const start = String(params.start || "");
    if (!start || isNaN(new Date(start).getTime())) return { ok: false, error: "valid start (ISO) required" };
    let end = String(params.end || "");
    if (!end || isNaN(new Date(end).getTime())) end = new Date(new Date(start).getTime() + 8 * 3_600_000).toISOString();
    const detail = String(params.detail || "").trim().slice(0, 200);
    const TITLES = {
      'working-location': detail ? `Working from ${detail}` : 'Working location',
      'out-of-office': detail ? `Out of office — ${detail}` : 'Out of office',
      'focus-time': detail ? `Focus: ${detail}` : 'Focus time',
    };
    const seq = ensureSeqCal(s, userId);
    const event = {
      id: uidCal('evt'),
      number: `EV-${String(seq.evt).padStart(6, '0')}`,
      calendarId: (calendars.find(c => c.isDefault) || calendars[0]).id,
      title: TITLES[kind],
      description: detail,
      location: kind === 'working-location' ? detail : '',
      start, end,
      allDay: Boolean(params.allDay),
      recurrence: null,
      reminders: [],
      attendees: [],
      conferenceLink: '',
      eventCategory: kind,
      // out-of-office and focus-time auto-decline / block availability
      blocksAvailability: kind !== 'working-location',
      createdAt: isoCal(),
    };
    seq.evt++;
    listCal(s.events, userId).push(event);
    saveCal();
    return { ok: true, result: { event } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "status-events-list", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const now = Date.now();
    const list = listCal(s.events, aidCal(ctx))
      .filter(e => !e.deletedAt && e.eventCategory && ['working-location', 'out-of-office', 'focus-time'].includes(e.eventCategory))
      .filter(e => params.includeAll === true || new Date(e.end || e.start).getTime() >= now)
      .sort((a, b) => a.start.localeCompare(b.start));
    return { ok: true, result: { statusEvents: list, count: list.length } };
  });

  // ── Item 5 — Video-conference link auto-generation ────────────
  // Deterministic room-name generation (no external API). Produces a
  // stable, joinable Jitsi Meet room URL (free, keyless, no account).

  registerLensAction("calendar", "conference-generate", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const provider = ['jitsi', 'concord'].includes(params.provider) ? params.provider : 'jitsi';
    const seed = `${userId}-${String(params.eventId || params.seed || Date.now())}-${Math.random().toString(36).slice(2, 8)}`;
    // Deterministic, URL-safe room slug.
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
    const room = `concord-${Math.abs(hash).toString(36)}-${Date.now().toString(36).slice(-4)}`;
    const url = provider === 'jitsi'
      ? `https://meet.jit.si/${room}`
      : `https://concord-os.org/meet/${room}`;
    let attached = false;
    if (params.eventId) {
      const e = listCal(s.events, userId).find(x => x.id === String(params.eventId));
      if (e && !e.deletedAt) { e.conferenceLink = url; e.conferenceProvider = provider; e.conferenceRoom = room; attached = true; saveCal(); }
    }
    return { ok: true, result: { provider, room, url, attachedToEvent: attached, eventId: params.eventId || null } };
  });

  registerLensAction("calendar", "conference-clear", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = listCal(s.events, aidCal(ctx)).find(x => x.id === String(params.eventId || ""));
    if (!e || e.deletedAt) return { ok: false, error: "event not found" };
    e.conferenceLink = '';
    delete e.conferenceProvider;
    delete e.conferenceRoom;
    saveCal();
    return { ok: true, result: { event: e } };
  });
  // ── Real invites (step 10) ────────────────────────────────────────
  // Account holders get a bell notice and answer from it (or the token
  // link); email guests get an emailed .ics when SMTP is configured,
  // otherwise the owner gets a copyable invite link + .ics and the UI
  // says so. Only the guest can RSVP — the owner answering for them
  // was the old fake.
  function buildEventIcs(event, guestEmail) {
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord OS//Calendar Lens//EN",
      "CALSCALE:GREGORIAN", "METHOD:REQUEST", "BEGIN:VEVENT",
      `UID:${event.id}@concord-os`,
      `DTSTAMP:${icsUtc(new Date())}`,
      `DTSTART:${icsUtc(new Date(event.start))}`,
      `DTEND:${icsUtc(new Date(event.end || event.start))}`,
      `SUMMARY:${icsEscape(event.title || "Untitled event")}`,
    ];
    if (event.description) lines.push(`DESCRIPTION:${icsEscape(event.description)}`);
    if (event.location) lines.push(`LOCATION:${icsEscape(event.location)}`);
    if (event.conferenceLink) lines.push(`URL:${icsEscape(event.conferenceLink)}`);
    if (guestEmail) lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${guestEmail.replace(/[\r\n,;]/g, "")}`);
    lines.push("END:VEVENT", "END:VCALENDAR");
    return lines.map(foldIcsLine).join("\r\n") + "\r\n";
  }

  function inviteView(iv) {
    return { ...iv, inviteUrl: `/invite/${iv.token}` };
  }

  function findInviteByToken(s, token) {
    if (!isStrongShareToken(token, "inv")) return null;
    for (const [ownerId, list] of s.eventInvites) {
      if (!Array.isArray(list)) continue;
      const invite = list.find((iv) => iv.token === token);
      if (invite) return { ownerId, invite };
    }
    return null;
  }

  function applyRsvp(s, ownerId, invite, rsvp) {
    invite.rsvp = rsvp;
    invite.respondedAt = isoCal();
    const event = listCal(s.events, ownerId).find((e) => e.id === invite.eventId);
    // An account guest who accepts gets the event on their own calendar.
    if (rsvp === "accepted" && invite.guestUserId && event && !event.deletedAt) {
      const guestEvents = listCal(s.events, invite.guestUserId);
      if (!guestEvents.some((e) => e.inviteId === invite.id)) {
        const calendars = ensureDefaultCalendars(s, invite.guestUserId);
        const seq = ensureSeqCal(s, invite.guestUserId);
        guestEvents.push({
          id: uidCal("evt"),
          number: `EV-${String(seq.evt).padStart(6, "0")}`,
          calendarId: (calendars.find((c) => c.isDefault) || calendars[0]).id,
          title: event.title, description: event.description || "",
          location: event.location || "", start: event.start, end: event.end,
          tz: event.tz || null, allDay: Boolean(event.allDay),
          recurrence: null, reminders: [10], attendees: event.attendees || [],
          conferenceLink: event.conferenceLink || "", createdAt: isoCal(),
          inviteId: invite.id, invitedBy: ownerId,
        });
        seq.evt++;
      }
    }
    if (rsvp === "declined" && invite.guestUserId) {
      const guestEvents = listCal(s.events, invite.guestUserId);
      const i = guestEvents.findIndex((e) => e.inviteId === invite.id);
      if (i >= 0) guestEvents.splice(i, 1);
    }
    saveCal();
    notifyCalUser(ownerId, "invite-rsvp",
      `${invite.guest} ${rsvp} "${invite.eventTitle}".`);
    return invite;
  }

  registerLensAction("calendar", "invites-send", async (ctx, _a, params = {}) => {
  try {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const userId = aidCal(ctx);
    const event = listCal(s.events, userId).find(e => e.id === String(params.eventId || ""));
    if (!event || event.deletedAt) return { ok: false, error: "event not found" };
    const guests = Array.isArray(params.guests) ? [...new Set(params.guests.map(g => String(g).trim()).filter(Boolean))] : [];
    if (guests.length === 0) return { ok: false, error: "guests array (usernames or emails) required" };
    if (guests.length > 50) return { ok: false, error: "invite at most 50 guests at a time" };
    // Resolve everyone first: an unknown username refuses the whole
    // send in plain words rather than silently inviting nobody.
    const resolved = [];
    for (const guest of guests) {
      const person = resolveCalUser(guest);
      if (person) {
        if (person.id === userId) return { ok: false, error: "you can't invite yourself" };
        resolved.push({ guest: person.username, person, email: person.email });
      } else if (isEmail(guest)) {
        resolved.push({ guest: guest.toLowerCase(), person: null, email: guest.toLowerCase() });
      } else {
        return { ok: false, error: `${guest.replace(/^@/, "")} doesn't have a Concord account — use their email instead` };
      }
    }
    const list = listCal(s.eventInvites, userId);
    const created = [];
    for (const { guest, person, email } of resolved) {
      if (list.some(iv => iv.eventId === event.id && iv.guest.toLowerCase() === guest.toLowerCase())) continue;
      const invite = {
        id: uidCal('inv'),
        token: newShareToken("inv"),
        eventId: event.id,
        eventTitle: event.title,
        eventStart: event.start,
        guest,
        guestUserId: person ? person.id : null,
        guestEmail: email || null,
        rsvp: 'pending',
        message: String(params.message || "").trim().slice(0, 500),
        sentAt: isoCal(),
        respondedAt: null,
        delivery: 'copy',
      };
      const ics = buildEventIcs(event, email);
      invite.ics = ics;
      if (person) {
        invite.delivery = notifyCalUser(person.id, "invite",
          `${calUserLabel(userId)} invited you to "${event.title}" (${event.start}). Answer here: /invite/${invite.token}`)
          ? 'notice' : 'copy';
      } else if (email && emailConfigured()) {
        const sent = await sendEmail({
          to: email,
          subject: `Invitation: ${event.title}`,
          text: `${calUserLabel(userId)} invited you to "${event.title}" at ${event.start}.\nAnswer here: https://concord-os.org/invite/${invite.token}\nThe attached .ics adds it to your calendar.`,
          attachments: [{ filename: "invite.ics", content: ics, contentType: "text/calendar" }],
        });
        invite.delivery = sent.ok ? 'email' : 'copy';
      }
      list.push(invite);
      created.push(inviteView(invite));
    }
    event.attendees = [...new Set([...(event.attendees || []), ...resolved.map((r) => r.guest)])];
    saveCal();
    return { ok: true, result: { eventId: event.id, sent: created.length, invites: created, attendees: event.attendees } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("calendar", "invites-list", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    let list = listCal(s.eventInvites, aidCal(ctx));
    if (params.eventId) list = list.filter(iv => iv.eventId === String(params.eventId));
    const counts = { accepted: 0, declined: 0, tentative: 0, pending: 0 };
    for (const iv of list) counts[iv.rsvp] = (counts[iv.rsvp] || 0) + 1;
    return { ok: true, result: { invites: list.map(inviteView), count: list.length, rsvpCounts: counts } };
  });

  // Invites addressed to the caller (their notice inbox in Calendar).
  registerLensAction("calendar", "invites-for-me", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const me = aidCal(ctx);
    const mine = [];
    for (const [ownerId, list] of s.eventInvites) {
      if (!Array.isArray(list)) continue;
      for (const iv of list) {
        if (String(iv.guestUserId || "") === String(me)) {
          const event = listCal(s.events, ownerId).find((e) => e.id === iv.eventId);
          mine.push({
            ...inviteView(iv), from: calUserLabel(ownerId),
            event: event ? { title: event.title, start: event.start, end: event.end, tz: event.tz || null, location: event.location || "" } : null,
          });
        }
      }
    }
    mine.sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
    return { ok: true, result: { invites: mine, count: mine.length } };
  });

  registerLensAction("calendar", "invite-rsvp", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const rsvp = ['accepted', 'declined', 'tentative'].includes(params.rsvp) ? params.rsvp : null;
    if (!rsvp) return { ok: false, error: "rsvp must be accepted | declined | tentative" };
    const me = aidCal(ctx);
    // By token: whoever holds the invite link is the guest.
    if (params.token) {
      const found = findInviteByToken(s, String(params.token));
      if (!found) return { ok: false, error: "invite not found" };
      if (found.ownerId === me && String(found.invite.guestUserId || "") !== String(me)) {
        return { ok: false, error: "only the guest can answer this invite" };
      }
      return { ok: true, result: { invite: inviteView(applyRsvp(s, found.ownerId, found.invite, rsvp)) } };
    }
    // By id: only the named guest account, never the owner.
    for (const [ownerId, list] of s.eventInvites) {
      if (!Array.isArray(list)) continue;
      const invite = list.find((iv) => iv.id === String(params.id || ""));
      if (!invite) continue;
      if (String(invite.guestUserId || "") !== String(me)) {
        return { ok: false, error: "only the guest can answer this invite" };
      }
      return { ok: true, result: { invite: inviteView(applyRsvp(s, ownerId, invite, rsvp)) } };
    }
    return { ok: false, error: "invite not found" };
  });

  registerLensAction("calendar", "invite-public-view", (_ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const found = findInviteByToken(s, String(params.token || ""));
    if (!found) return { ok: false, error: "invite not found" };
    const { ownerId, invite } = found;
    const event = listCal(s.events, ownerId).find((e) => e.id === invite.eventId);
    if (!event || event.deletedAt) return { ok: false, error: "this event was cancelled" };
    return {
      ok: true,
      result: {
        invite: { guest: invite.guest, rsvp: invite.rsvp, respondedAt: invite.respondedAt, message: invite.message || "" },
        from: calUserLabel(ownerId),
        event: {
          title: event.title, start: event.start, end: event.end,
          tz: event.tz || null, location: event.location || "",
          description: event.description || "", conferenceLink: event.conferenceLink || "",
        },
      },
    };
  });

  registerLensAction("calendar", "invite-public-rsvp", (_ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const rsvp = ['accepted', 'declined', 'tentative'].includes(params.rsvp) ? params.rsvp : null;
    if (!rsvp) return { ok: false, error: "rsvp must be accepted | declined | tentative" };
    const found = findInviteByToken(s, String(params.token || ""));
    if (!found) return { ok: false, error: "invite not found" };
    const invite = applyRsvp(s, found.ownerId, found.invite, rsvp);
    return { ok: true, result: { invite: { guest: invite.guest, rsvp: invite.rsvp, respondedAt: invite.respondedAt } } };
  });

  registerLensAction("calendar", "invite-revoke", (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureBacklogMaps(s);
    const list = listCal(s.eventInvites, aidCal(ctx));
    const i = list.findIndex(iv => iv.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "invite not found" };
    list.splice(i, 1);
    saveCal();
    return { ok: true, result: { revoked: true } };
  });

  // ── Subscribe out (step 14): a public ICS URL for Apple/Outlook ───
  // The token is the credential; rotating it kills the old URL. The
  // feed carries the owner's own events only, series as RRULE.
  registerLensAction("calendar", "subscribe-link", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    let feed = s.subscribeFeeds.get(userId);
    if (!feed || !isStrongShareToken(feed.token, "sub")) {
      feed = { token: newShareToken("sub"), createdAt: isoCal() };
      s.subscribeFeeds.set(userId, feed);
      saveCal();
    }
    return { ok: true, result: { url: `/api/calendar/subscribe/${feed.token}`, token: feed.token } };
  });

  registerLensAction("calendar", "subscribe-rotate", (ctx, _a, _p = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidCal(ctx);
    const feed = { token: newShareToken("sub"), createdAt: isoCal() };
    s.subscribeFeeds.set(userId, feed);
    saveCal();
    return { ok: true, result: { url: `/api/calendar/subscribe/${feed.token}`, token: feed.token } };
  });

  registerLensAction("calendar", "public-subscribe-feed", (_ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const token = String(params.token || "");
    if (!isStrongShareToken(token, "sub")) return { ok: false, error: "feed not found" };
    let ownerId = null;
    for (const [uid, feed] of s.subscribeFeeds) {
      if (feed && feed.token === token) { ownerId = uid; break; }
    }
    if (!ownerId) return { ok: false, error: "feed not found" };
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord OS//Calendar Lens//EN",
      "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(`${calUserLabel(ownerId)} — Concord Calendar`)}`,
    ];
    let count = 0;
    const events = listCal(s.events, ownerId).filter((e) => !e.deletedAt);
    // A repeating event keeps its wall-clock time across a clock change, so
    // it is written in its own zone; a UTC start would drift by an hour.
    const zoneOf = (rec) => (rec?.tz && isValidZoneName(rec.tz) && rec.tz !== "UTC" ? rec.tz : null);
    const stamp = (tz, iso) => (tz ? `;TZID=${tz}:${icsWall(zonePartsAt(tz, new Date(iso).getTime()))}` : `:${icsUtc(new Date(iso))}`);
    const zones = new Map();
    for (const e of events) {
      const tz = zoneOf(normalizeRecurrence(e.recurrence));
      const ms = new Date(e.start).getTime();
      if (tz && Number.isFinite(ms)) zones.set(tz, Math.min(ms, zones.get(tz) ?? Infinity));
    }
    for (const [tz, fromMs] of zones) lines.push(...icsTimezone(tz, fromMs, (ms) => zoneOffsetMsAt(tz, ms)));
    for (const e of events) {
      const rec = normalizeRecurrence(e.recurrence);
      const tz = zoneOf(rec);
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${e.id}@concord-os`);
      lines.push(`DTSTAMP:${icsUtc(new Date())}`);
      lines.push(`DTSTART${stamp(tz, e.start)}`);
      lines.push(`DTEND${stamp(tz, e.end || e.start)}`);
      lines.push(`SUMMARY:${icsEscape(e.title || "Untitled event")}`);
      if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
      if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`);
      let untilUtc = null;
      if (tz && rec.until && rec.until.length <= 10) {
        const [y, m, d] = rec.until.split("-").map(Number);
        untilUtc = icsUtc(new Date(wallTimeInZoneToUtcMs(tz, y, m, d, 23, 59, 59)));
      }
      const rrule = recurrenceToRrule(rec, untilUtc);
      if (rrule) lines.push(`RRULE:${rrule}`);
      for (const x of rec?.exdates || []) if (Number.isFinite(new Date(x).getTime())) lines.push(`EXDATE${stamp(tz, x)}`);
      lines.push("END:VEVENT");
      count++;
    }
    lines.push("END:VCALENDAR");
    return {
      ok: true,
      result: { ics: lines.map(foldIcsLine).join("\r\n") + "\r\n", eventCount: count, contentType: "text/calendar" },
    };
  });

  // feed — ingest upcoming public holidays (Nager.Date) as visible DTUs.
  registerLensAction("calendar", "feed", async (ctx, _a, params = {}) => {
    const s = getCalState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const country = String(params.country || "US").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "US";
    try {
      const r = await fetch(`https://date.nager.at/api/v3/NextPublicHolidays/${country}`);
      if (!r.ok) return { ok: false, error: `nager.date ${r.status}` };
      const holidays = await r.json();
      if (!Array.isArray(holidays)) return { ok: false, error: "nager.date returned no data" };
      const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
      let ingested = 0, skipped = 0;
      const dtuIds = [];
      for (const h of holidays.slice(0, limit)) {
        const key = `${country}-${h.date}-${h.name}`;
        if (s.feedSeen.has(key)) { skipped++; continue; }
        const title = `${h.name} — ${h.date}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${h.name} (${h.localName || h.name})\nDate: ${h.date}\nCountry: ${country}${h.global ? " · nationwide" : ""}`,
          tags: ["calendar", "feed", "public-holiday"],
          source: "nager-date-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { date: h.date, name: h.name, country, global: h.global },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(key); }
      }
      saveCal();
      return { ok: true, result: { ingested, skipped, source: "nager.date-public-holidays", dtuIds } };
    } catch (e) {
      return { ok: false, error: `nager.date unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}

// ── iCal helpers (RFC 5545 escaping + date format) ───────────────

function icsEscape(s) {
  // RFC 5545 §3.3.11 text escaping
  return String(s)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function icsUnescape(s) {
  return String(s)
    .replace(/\\n/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function icsUtc(d) {
  // RFC 5545 UTC datetime: YYYYMMDDTHHMMSSZ
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** Wall-clock parts as an RFC 5545 local date-time: YYYYMMDDTHHMMSS. */
function icsWall(p) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${p.year}${pad(p.month)}${pad(p.day)}T${pad(p.hour)}${pad(p.minute)}${pad(p.second)}`;
}

/** VTIMEZONE for `tz`: each clock change from the first event to five years ahead. */
function icsTimezone(tz, fromMs, offsetAt) {
  const DAY = 86_400_000;
  const wall = (ms) => {
    const d = new Date(ms);
    return icsWall({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() });
  };
  const off = (ms) => {
    const min = Math.round(Math.abs(ms) / 60_000);
    return `${ms < 0 ? "-" : "+"}${String(Math.floor(min / 60)).padStart(2, "0")}${String(min % 60).padStart(2, "0")}`;
  };
  const out = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  const rule = (ms, before, after) => {
    const kind = after > before ? "DAYLIGHT" : "STANDARD";
    out.push(`BEGIN:${kind}`, `DTSTART:${wall(ms + before)}`, `TZOFFSETFROM:${off(before)}`, `TZOFFSETTO:${off(after)}`, `END:${kind}`);
  };
  // Never look back more than ten years: a very old start date must not make this scan long.
  let t = Math.floor((Math.max(fromMs, Date.now() - 3650 * DAY) - DAY) / DAY) * DAY;
  let prev = offsetAt(t);
  rule(t, prev, prev);
  for (const end = Math.max(t, Date.now()) + 5 * 365 * DAY; t < end; t += 7 * DAY) {
    const next = offsetAt(t + 7 * DAY);
    if (next === prev) continue;
    let lo = t, hi = t + 7 * DAY;
    while (hi - lo > 60_000) { const mid = Math.floor((lo + hi) / 120_000) * 60_000; if (offsetAt(mid) === prev) lo = mid; else hi = mid; }
    rule(hi, prev, next);
    prev = next;
  }
  out.push("END:VTIMEZONE");
  return out;
}

function foldIcsLine(line) {
  // RFC 5545 §3.1: lines MUST NOT exceed 75 octets; fold by inserting
  // CRLF + single space.
  if (line.length <= 75) return line;
  let out = line.slice(0, 75);
  let i = 75;
  while (i < line.length) {
    out += "\r\n " + line.slice(i, i + 74);
    i += 74;
  }
  return out;
}

function parseIcsDate(raw) {
  // RFC 5545: either YYYYMMDD (date) or YYYYMMDDTHHMMSS(Z) (datetime)
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return raw;  // unrecognized → caller deals with it
  const [, y, mo, d, h = "00", mi = "00", s = "00", z] = m;
  return z
    ? `${y}-${mo}-${d}T${h}:${mi}:${s}Z`
    : `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}


// RRULE (RFC 5545) -> Concord recurrence shape, and back.
function parseRrule(raw, tz) {
  if (!raw || typeof raw !== "string") return null;
  const parts = {};
  for (const kv of raw.split(";")) {
    const [k, v] = kv.split("=");
    if (k && v) parts[k.trim().toUpperCase()] = v.trim();
  }
  const freq = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" }[parts.FREQ];
  if (!freq) return null;
  let until = null;
  if (parts.UNTIL) {
    const m = parts.UNTIL.match(/^(\d{4})(\d{2})(\d{2})/);
    if (m) until = `${m[1]}-${m[2]}-${m[3]}`;
  }
  return {
    freq,
    interval: Math.max(1, Number(parts.INTERVAL) || 1),
    count: Number(parts.COUNT) > 0 ? Math.floor(Number(parts.COUNT)) : null,
    until,
    byDay: parts.BYDAY ? parts.BYDAY.split(",").map((d) => d.trim().toUpperCase().slice(-2)) : [],
    tz: tz || null,
  };
}

function recurrenceToRrule(rec, untilUtc = null) {
  if (!rec || !rec.freq) return null;
  const parts = [`FREQ=${String(rec.freq).toUpperCase()}`];
  if (rec.interval && rec.interval > 1) parts.push(`INTERVAL=${rec.interval}`);
  if (rec.count) parts.push(`COUNT=${rec.count}`);
  if (untilUtc) parts.push(`UNTIL=${untilUtc}`);
  else if (rec.until) parts.push(`UNTIL=${String(rec.until).replace(/-/g, "").slice(0, 8)}`);
  if (Array.isArray(rec.byDay) && rec.byDay.length) parts.push(`BYDAY=${rec.byDay.join(",")}`);
  return parts.join(";");
}

// A naive ICS local time in a named zone -> true UTC ISO. Zone helpers
// live inside the registrar closure, so this uses Intl directly.
function icsNaiveToUtcIso(naive, tz) {
  if (!tz || typeof naive !== "string" || /Z$|[+-]\d{2}:?\d{2}$/.test(naive)) {
    const ms = new Date(naive).getTime();
    return Number.isFinite(ms) ? new Date(ms).toISOString() : naive;
  }
  const m = naive.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return naive;
  const wallAsUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const offsetAt = (utcMs) => {
    const parts = {};
    for (const p of fmt.formatToParts(new Date(utcMs))) if (p.type !== "literal") parts[p.type] = Number(p.value);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
      - Math.floor(utcMs / 1000) * 1000;
  };
  let utc = wallAsUtc - offsetAt(wallAsUtc);
  const refined = wallAsUtc - offsetAt(utc);
  if (refined !== utc) utc = refined;
  return new Date(utc).toISOString();
}

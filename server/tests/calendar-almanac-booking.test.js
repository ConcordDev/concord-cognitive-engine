// Almanac build (dossier steps 2, 7-14): booking links that work for
// other people, real invites, real sharing, group free time, server
// reminders, subscribe feed, ICS recurrence round-trip.
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import registerCalendarActions from "../domains/calendar.js";

const map = new Map();
registerCalendarActions((_d, n, fn) => map.set(n, fn));
const owner = { actor: { userId: "owner1" }, userId: "owner1" };
const guestAcct = { actor: { userId: "guest1" }, userId: "guest1" };
const anon = { actor: null, userId: "anon" };
const call = (n, p, ctx = owner) => map.get(n)(ctx, { data: p }, p);

function seedUsers() {
  globalThis._concordSTATE = {
    users: new Map([
      ["owner1", { id: "owner1", username: "samcoach", email: "sam@example.com" }],
      ["guest1", { id: "guest1", username: "dana", email: "dana@example.com" }],
      ["london1", { id: "london1", username: "priya", email: "priya@example.com" }],
    ]),
  };
}
beforeEach(seedUsers);

// Monday 2027-01-04. The clock is pinned before it, because past slots can't be booked.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T12:00:00Z") });
const DAY = "2027-01-04";

describe("step 2: honest sharing names", () => {
  it("unknown person is refused in plain words, nothing saved", () => {
    const cal = call("calendars-list", {}).result.calendars[0];
    const r = call("calendar-share", { calendarId: cal.id, sharedWith: "test-partner@example.invalid", role: "viewer" });
    assert.equal(r.ok, false);
    assert.match(r.error, /doesn't have a Concord account/);
    assert.equal(call("calendar-shares-list", {}).result.count, 0);
  });
});

function makeSchedule(extra = {}) {
  const r = call("appointment-schedule-create", {
    title: "Coaching call", durationMin: 30, startHour: 9, endHour: 17,
    weekdays: [1], tz: "America/New_York", ...extra,
  });
  assert.equal(r.ok, true, r.error);
  return r.result.schedule;
}

describe("step 7: booking in the owner's zone", () => {
  it("NY owner 9-17 in January gives 14:00-22:00 UTC slots, labelled 09:00", () => {
    const sc = makeSchedule();
    const r = call("appointment-slots", { scheduleId: sc.id, date: DAY });
    assert.equal(r.result.tz, "America/New_York");
    assert.equal(r.result.slots[0].label, "09:00");
    assert.equal(r.result.slots[0].startUtc, "2027-01-04T14:00:00.000Z"); // 9 AM EST
    assert.equal(r.result.slots.at(-1).startUtc, "2027-01-04T21:30:00.000Z");
    // A London guest renders that instant as 14:00 GMT.
    const london = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false })
      .format(new Date(r.result.slots[0].startUtc));
    assert.equal(london, "14:00");
  });
});

describe("step 8: public booking page", () => {
  it("signed-out guest books; owner gets the event; double booking refused", () => {
    const sc = makeSchedule();
    assert.match(sc.bookingUrl, /^\/meet\/book_/);
    const page = call("public-booking-page", { token: sc.publicToken, date: DAY }, anon);
    assert.equal(page.ok, true);
    assert.equal(page.result.schedule.tz, "America/New_York");
    // Working weekdays ride along so the public picker can disable
    // days the host never offers (makeSchedule defaults to Mondays).
    assert.deepEqual(page.result.schedule.weekdays, [1]);
    assert.ok(page.result.slots.length > 0);
    assert.equal(page.result.slots[0].startUtc, "2027-01-04T14:00:00.000Z");
    // Guest view carries no owner events / schedule id.
    assert.equal(JSON.stringify(page.result).includes(sc.id), false);

    const booked = call("public-book", {
      token: sc.publicToken, slotStartUtc: "2027-01-04T14:00:00.000Z",
      name: "Client Jo", email: "jo@example.com",
    }, anon);
    assert.equal(booked.ok, true, booked.error);
    assert.ok(booked.result.cancelToken);

    const evs = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-06" }).result.events;
    const mirror = evs.find((e) => e.title === "Coaching call — Client Jo");
    assert.ok(mirror, "owner calendar has the booking");
    assert.equal(mirror.start, "2027-01-04T14:00:00.000Z");

    const again = call("public-book", {
      token: sc.publicToken, slotStartUtc: "2027-01-04T14:00:00.000Z",
      name: "Other", email: "other@example.com",
    }, anon);
    assert.equal(again.ok, false);

    const page2 = call("public-booking-page", { token: sc.publicToken, date: DAY }, anon);
    assert.equal(page2.result.slots.some((s) => s.startUtc === "2027-01-04T14:00:00.000Z"), false);
  });

  it("another schedule's id / a made-up token is refused", () => {
    const sc = makeSchedule();
    assert.equal(call("public-booking-page", { token: sc.id, date: DAY }, anon).ok, false);
    assert.equal(call("public-booking-page", { token: "book_aaaaaaaaaaaaaaaaaaaaaaaa", date: DAY }, anon).ok, false);
    assert.equal(call("public-book", { token: sc.id, slotStartUtc: "2027-01-04T14:00:00.000Z", name: "X", email: "x@example.com" }, anon).ok, false);
  });

  it("guest needs a name and a real email", () => {
    const sc = makeSchedule();
    assert.equal(call("public-book", { token: sc.publicToken, slotStartUtc: "2027-01-04T14:00:00.000Z", name: "", email: "jo@example.com" }, anon).ok, false);
    assert.equal(call("public-book", { token: sc.publicToken, slotStartUtc: "2027-01-04T14:00:00.000Z", name: "Jo", email: "nope" }, anon).ok, false);
  });
});

describe("step 9: booking depth", () => {
  it("buffer closes slots next to owner events", () => {
    const sc = makeSchedule({ bufferMin: 60 });
    call("events-create", { title: "Busy", start: "2027-01-04T16:00:00.000Z", end: "2027-01-04T17:00:00.000Z" }); // 11-12 EST
    const slots = call("appointment-slots", { scheduleId: sc.id, date: DAY }).result.slots;
    const at = (label) => slots.find((s) => s.label === label);
    assert.equal(at("10:00").available, false, "10:00-10:30 + 60m buffer hits 11:00 event");
    assert.equal(at("09:00").available, true);
    assert.equal(at("13:00").available, true, "13:00 minus buffer = 12:00, event over");
  });

  it("minimum notice closes near slots", () => {
    const soon = new Date(Date.now() + 2 * 86_400_000);
    const dow = soon.getUTCDay();
    const sc = makeSchedule({ weekdays: [dow], minNoticeMin: 3 * 24 * 60, tz: "UTC", startHour: 0, endHour: 23 });
    const date = soon.toISOString().slice(0, 10);
    const slots = call("appointment-slots", { scheduleId: sc.id, date }).result.slots;
    assert.ok(slots.length > 0);
    assert.equal(slots.every((s) => !s.available), true);
  });

  it("daily limit closes the day after N bookings; questions are stored", () => {
    const sc = makeSchedule({ dailyLimit: 1, questions: ["What should we cover?"] });
    const page = call("public-booking-page", { token: sc.publicToken, date: DAY }, anon);
    assert.deepEqual(page.result.schedule.questions, ["What should we cover?"]);
    const b = call("public-book", {
      token: sc.publicToken, slotStartUtc: "2027-01-04T14:00:00.000Z",
      name: "Jo", email: "jo@example.com", answers: { "What should we cover?": "Pricing" },
    }, anon);
    assert.equal(b.ok, true, b.error);
    const page2 = call("public-booking-page", { token: sc.publicToken, date: DAY }, anon);
    assert.equal(page2.result.slots.length, 0, "daily limit reached");
    const bookings = call("appointment-bookings", { scheduleId: sc.id }).result.bookings;
    assert.equal(bookings[0].answers["What should we cover?"], "Pricing");
    assert.equal(bookings[0].bookerEmail, "jo@example.com");
  });

  it("guest cancel link frees the slot and removes the owner event", () => {
    const sc = makeSchedule();
    const b = call("public-book", {
      token: sc.publicToken, slotStartUtc: "2027-01-04T15:00:00.000Z",
      name: "Jo", email: "jo@example.com",
    }, anon);
    assert.equal(b.ok, true);
    assert.equal(call("public-book-cancel", { token: sc.publicToken, cancelToken: "bkc_aaaaaaaaaaaaaaaaaaaaaaaa" }, anon).ok, false);
    const c = call("public-book-cancel", { token: sc.publicToken, cancelToken: b.result.cancelToken }, anon);
    assert.equal(c.ok, true);
    const evs = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-06" }).result.events;
    assert.equal(evs.some((e) => e.title.includes("Jo")), false);
    const page = call("public-booking-page", { token: sc.publicToken, date: DAY }, anon);
    assert.ok(page.result.slots.some((s) => s.startUtc === "2027-01-04T15:00:00.000Z"));
  });
});

describe("step 10: real invites", () => {
  async function makeEvent() {
    const ev = call("events-create", { title: "Team lunch", start: "2027-01-04T17:00:00.000Z", end: "2027-01-04T18:00:00.000Z", tz: "America/New_York" }).result.event;
    return ev;
  }
  it("account guest gets a notice, answers, event lands on their calendar; owner cannot answer for them", async () => {
    const ev = await makeEvent();
    const r = await call("invites-send", { eventId: ev.id, guests: ["@dana"] });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.result.invites[0].delivery, "notice");
    const inv = r.result.invites[0];
    // Owner answering for the guest is refused, by id and by token.
    assert.equal(call("invite-rsvp", { id: inv.id, rsvp: "accepted" }).ok, false);
    assert.equal(call("invite-rsvp", { token: inv.token, rsvp: "accepted" }).ok, false);
    // Guest sees it in invites-for-me and answers.
    const mine = call("invites-for-me", {}, guestAcct);
    assert.equal(mine.result.count, 1);
    const resp = call("invite-rsvp", { id: inv.id, rsvp: "accepted" }, guestAcct);
    assert.equal(resp.ok, true, resp.error);
    assert.ok(resp.result.invite.respondedAt);
    const guestEvs = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-06" }, guestAcct).result.events;
    assert.ok(guestEvs.some((e) => e.title === "Team lunch"), "accepted event on guest calendar");
    assert.equal(call("invites-list", { eventId: ev.id }).result.rsvpCounts.accepted, 1);
  });
  it("email guest gets copy delivery + .ics when SMTP is not configured; token page answers", async () => {
    const ev = await makeEvent();
    const r = await call("invites-send", { eventId: ev.id, guests: ["outsider@example.com"] });
    assert.equal(r.ok, true);
    assert.equal(r.result.invites[0].delivery, "copy");
    assert.match(r.result.invites[0].ics, /BEGIN:VEVENT/);
    assert.match(r.result.invites[0].inviteUrl, /^\/invite\/inv_/);
    const view = call("invite-public-view", { token: r.result.invites[0].token }, anon);
    assert.equal(view.ok, true);
    assert.equal(view.result.event.title, "Team lunch");
    const resp = call("invite-public-rsvp", { token: r.result.invites[0].token, rsvp: "declined" }, anon);
    assert.equal(resp.ok, true);
    assert.equal(call("invites-list", { eventId: ev.id }).result.rsvpCounts.declined, 1);
  });
  it("unknown username refuses the whole send", async () => {
    const ev = await makeEvent();
    const r = await call("invites-send", { eventId: ev.id, guests: ["@nobodyhere"] });
    assert.equal(r.ok, false);
    assert.match(r.error, /doesn't have a Concord account/);
    assert.equal(call("invites-list", { eventId: ev.id }).result.count, 0);
  });
});

describe("step 11: real sharing", () => {
  it("sharee sees the calendar and its events; viewer cannot edit; unshare removes access", () => {
    const cal = call("calendars-create", { name: "Family", color: "#5E7F4A" }).result.calendar;
    call("events-create", { title: "Soccer", calendarId: cal.id, start: "2027-01-04T22:00:00.000Z", end: "2027-01-04T23:30:00.000Z" });
    const sh = call("calendar-share", { calendarId: cal.id, sharedWith: "@dana", role: "viewer" });
    assert.equal(sh.ok, true, sh.error);

    const guestCals = call("calendars-list", {}, guestAcct).result;
    assert.equal(guestCals.sharedWithMe.length, 1);
    assert.equal(guestCals.sharedWithMe[0].name, "Family");
    assert.equal(guestCals.sharedWithMe[0].role, "viewer");

    const guestEvs = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-06" }, guestAcct).result.events;
    const soccer = guestEvs.find((e) => e.title === "Soccer");
    assert.ok(soccer, "sharee sees shared events");
    assert.equal(soccer.calendarName, "Family");
    assert.equal(soccer.accessRole, "viewer");

    assert.equal(call("events-update", { id: soccer.id, title: "Hacked" }, guestAcct).ok, false);
    assert.equal(call("events-delete", { id: soccer.id }, guestAcct).ok, false);
    assert.equal(call("events-create", { title: "Nope", calendarId: cal.id, start: "2027-01-04T20:00:00.000Z" }, guestAcct).ok, false);

    // Promote to editor: now writes land in the owner's calendar.
    call("calendar-share", { calendarId: cal.id, sharedWith: "dana", role: "editor" });
    const added = call("events-create", { title: "Dentist", calendarId: cal.id, start: "2027-01-05T15:00:00.000Z", end: "2027-01-05T16:00:00.000Z" }, guestAcct);
    assert.equal(added.ok, true, added.error);
    const ownerEvs = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-07" }).result.events;
    assert.ok(ownerEvs.some((e) => e.title === "Dentist"), "editor's event is on the owner's calendar");

    assert.equal(call("calendar-unshare", { id: sh.result.share.id }).ok, true);
    const after = call("events-list", { rangeStart: DAY, rangeEnd: "2027-01-07" }, guestAcct).result.events;
    assert.equal(after.some((e) => e.title === "Soccer"), false, "unshare removes access");
  });
});

describe("step 12: group free time across zones", () => {
  it("NY + London overlap respects busy time on the shared calendar", () => {
    // Priya (London) shares her calendar with Sam (NY) and is busy
    // Mon 14:00-15:00Z (= 9-10 EST, 14-15 GMT).
    const priya = { actor: { userId: "london1" }, userId: "london1" };
    const cal = call("calendars-create", { name: "Priya work" }, priya).result.calendar;
    call("events-create", { title: "Priya busy", calendarId: cal.id, start: "2027-01-04T14:00:00.000Z", end: "2027-01-04T15:00:00.000Z" }, priya);
    call("calendar-share", { calendarId: cal.id, sharedWith: "@samcoach", role: "viewer" }, priya);

    const r = call("availability-group", {
      people: [{ name: "priya", tz: "Europe/London", workStartHour: 9, workEndHour: 17 }],
      tz: "America/New_York", workStartHour: 9, workEndHour: 17,
      rangeStart: "2027-01-04T00:00:00.000Z", rangeEnd: "2027-01-05T00:00:00.000Z",
      durationMin: 60,
    });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.result.unknown, []);
    const starts = r.result.slots.map((s) => s.start);
    // Overlap of NY 9-17 EST (14-22Z) and London 9-17 GMT is 14-17Z;
    // 14:00Z is busy, so the first shared free hour starts 15:00Z.
    assert.equal(starts[0], "2027-01-04T15:00:00.000Z");
    assert.ok(starts.every((s) => s >= "2027-01-04T15:00:00.000Z" && s <= "2027-01-04T16:00:00.000Z"));
  });
  it("unknown invitees are named, not silently dropped", () => {
    const r = call("availability-group", {
      invitees: ["@ghostperson"], rangeStart: "2027-01-04T00:00:00.000Z",
      rangeEnd: "2027-01-05T00:00:00.000Z", durationMin: 30,
    });
    assert.deepEqual(r.result.unknown, ["@ghostperson"]);
  });
});

describe("step 13: server-side reminders", () => {
  it("sweep fires a due reminder to the bell with no page polling; members cannot sweep", () => {
    const start = new Date(Date.now() + 5 * 60_000).toISOString();
    call("events-create", { title: "Soon", start, end: new Date(Date.now() + 35 * 60_000).toISOString(), reminders: [10] });
    assert.equal(call("reminders-sweep", {}).ok, false, "member cannot run the server job");
    const sys = { actor: { system: true, userId: "system" }, userId: "system" };
    const r = call("reminders-sweep", {}, sys);
    assert.equal(r.ok, true);
    assert.equal(r.result.firedNow, 1);
    const bell = globalThis._concordSTATE._social.notifications.get("owner1") || [];
    assert.ok(bell.some((n) => n.type === "reminder" && n.content.includes("Soon")), "bell entry exists");
    const again = call("reminders-sweep", {}, sys);
    assert.equal(again.result.firedNow, 0, "once only");
    // Snooze still works through the page path.
    const pending = call("reminders-due", {}).result.pending;
    assert.equal(pending.length, 1);
    const snoozed = call("reminders-acknowledge", { id: pending[0].id, snoozeMin: 30 });
    assert.ok(snoozed.result.snoozedUntil);
    assert.equal(call("reminders-due", {}).result.pending.length, 0);
  });
});

describe("step 14: ICS in/out keeps recurrence", () => {
  const ICS = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
    "UID:soccer-1@example.com", "SUMMARY:Kids soccer",
    "DTSTART;TZID=America/New_York:20270105T170000",
    "DTEND;TZID=America/New_York:20270105T183000",
    "RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=10",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  it("import keeps the weekly series in its zone; export round-trips the RRULE", () => {
    const r = call("ical-import", { ics: ICS });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.withRecurrence, 1);
    const evs = call("events-list", { rangeStart: "2027-01-01", rangeEnd: "2027-03-31" }).result.events
      .filter((e) => e.title === "Kids soccer");
    assert.equal(evs.length, 10, "series expands to 10 occurrences");
    assert.equal(evs[0].occurrenceStart, "2027-01-05T22:00:00.000Z", "5 PM EST");
    // Subscribe feed out carries the RRULE, signed-out, token-scoped.
    const link = call("subscribe-link", {}).result;
    assert.match(link.url, /^\/api\/calendar\/subscribe\/sub_/);
    const feed = call("public-subscribe-feed", { token: link.token }, anon);
    assert.equal(feed.ok, true);
    assert.match(feed.result.ics, /RRULE:FREQ=WEEKLY;COUNT=10;BYDAY=TU/);
    assert.equal(call("public-subscribe-feed", { token: "sub_aaaaaaaaaaaaaaaaaaaaaaaa" }, anon).ok, false);
    // The series is written in its own zone, so 5 PM stays 5 PM after the clocks change.
    assert.match(feed.result.ics, /DTSTART;TZID=America\/New_York:20270105T170000\r\n/);
    assert.match(feed.result.ics, /DTEND;TZID=America\/New_York:20270105T183000\r\n/);
    // 2027-03-14 02:00 EST -> EDT is in the zone block.
    assert.match(feed.result.ics, /BEGIN:DAYLIGHT\r\nDTSTART:20270314T020000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\n/);
    // Rotating kills the old URL.
    const rotated = call("subscribe-rotate", {}).result;
    assert.notEqual(rotated.token, link.token);
    assert.equal(call("public-subscribe-feed", { token: link.token }, anon).ok, false);
    assert.equal(call("public-subscribe-feed", { token: rotated.token }, anon).ok, true);
  });
});

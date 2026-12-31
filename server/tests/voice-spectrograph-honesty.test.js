// Voice Spectrograph honesty pins (approved look 2026-12-22 17:35 ET).
// Strip only from stored audio peaks or stated timecodes; untimed
// transcripts get no strip and no invented timecodes. Recording
// consent recorded before a strip is created. Voiceprint enrollment
// requires recorded agreement; board never returns vectors. Sharing
// notifies nobody; shared detail owner/collaborator only. Talk time
// derives from segment spans and reconciles; untimed = word share.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerVoiceActions from "../domains/voice.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`voice.${name}`);
  assert.ok(fn, `voice.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

before(() => { registerVoiceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {
    _media: { mediaDTUs: new Map([["m1", { id: "m1", ownerId: "user_a", author: "user_a", duration: 4, engagement: {} }]]),
      mediaBlobs: new Map(), views: new Map(), likes: new Map(), comments: new Map() },
    db: { prepare: (sql) => ({ get: (v) => {
      const users = { user_a: "alice", user_b: "bob" };
      if (/lower\(username\)/.test(sql)) {
        const hit = Object.entries(users).find(([, n]) => n === String(v).toLowerCase());
        return hit ? { id: hit[0], username: hit[1] } : undefined;
      }
      return users[v] ? { id: v, username: users[v] } : undefined;
    } }) },
  };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

describe("voice spectrograph honesty", () => {
  it("consent required; timed strip validates increasing timecodes; talk time reconciles", () => {
    const noConsent = call("strip-create", ctxA, {
      title: "Planning", mode: "timed",
      segments: [{ speaker: "Dana", text: "We will ship Friday.", startSec: 0 }],
    });
    assert.equal(noConsent.ok, false);
    assert.match(noConsent.error, /consent/i);
    const badOrder = call("strip-create", ctxA, {
      title: "Planning", mode: "timed", consentConfirmed: true,
      segments: [
        { speaker: "Dana", text: "First.", startSec: 42 },
        { speaker: "Jonas", text: "Second.", startSec: 10 },
      ],
    });
    assert.equal(badOrder.ok, false);
    assert.match(badOrder.error, /increasing/i);
    const made = call("strip-create", ctxA, {
      title: "Planning", mode: "timed", consentConfirmed: true, durationSec: 100,
      segments: [
        { speaker: "Dana", text: "We will ship the strip on Friday.", startSec: 0 },
        { speaker: "Jonas", text: "I will check the paper feed.", startSec: 58 },
      ],
    });
    assert.equal(made.ok, true, JSON.stringify(made));
    const board = call("strip-board", ctxA).result;
    const rec = board.recordings.find((r) => r.title === "Planning");
    assert.equal(rec.timing.kind, "timed");
    assert.equal(rec.consent.confirmed, true);
    assert.equal(rec.hasAudio, false);
    const dana = rec.talkTime.find((t) => t.speaker === "Dana");
    const jonas = rec.talkTime.find((t) => t.speaker === "Jonas");
    assert.equal(dana.seconds, 58);
    assert.equal(jonas.seconds, 42);
    assert.equal(dana.share + jonas.share, 100);
  });

  it("untimed transcript gets no strip, no timecodes, word share labelled", () => {
    const made = call("strip-create", ctxA, {
      title: "Field notes", mode: "untimed", consentConfirmed: true,
      segments: [
        { speaker: "Dana", text: "Four words spoken here today.", startSec: 999 },
        { speaker: "Jonas", text: "Two words.", startSec: 1000 },
      ],
    });
    assert.equal(made.ok, true, JSON.stringify(made));
    const rec = call("strip-board", ctxA).result.recordings[0];
    assert.equal(rec.timing.kind, "untimed");
    assert.equal(rec.talkTime, null);
    assert.ok(rec.segments.every((g) => g.startSec === null));
    const dana = rec.wordShare.find((t) => t.speaker === "Dana");
    assert.equal(dana.words, 5);
    assert.match(rec.stripNote, /no strip/i);
  });

  it("stored audio peaks validated; fake waveform values refused", () => {
    const bad = call("strip-create", ctxA, {
      title: "Take", mode: "timed", consentConfirmed: true, durationSec: 4,
      segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }],
      audio: { mediaId: "m1", waveform: [0.2, 2.5, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3], durationSec: 4 },
    });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /waveform/i);
    const made = call("strip-create", ctxA, {
      title: "Take", mode: "timed", consentConfirmed: true, durationSec: 4,
      segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }],
      audio: { mediaId: "m1", waveform: [0.2, 0.9, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3], durationSec: 4, mimeType: "audio/wav", filename: "take.wav" },
    });
    assert.equal(made.ok, true, JSON.stringify(made));
    const rec = call("strip-board", ctxA).result.recordings[0];
    assert.equal(rec.hasAudio, true);
    assert.equal(rec.audio.mediaId, "m1");
    assert.equal(rec.audio.waveform.length, 8);
  });

  it("legacy recording timing not stated — no strip claimed", () => {
    call("recording-create", ctxA, { title: "Old transcript", consentConfirmed: true, transcript: "First sentence here. Second sentence follows." });
    const rec = call("strip-board", ctxA).result.recordings[0];
    assert.equal(rec.timing.kind, "unstated");
    assert.equal(rec.talkTime, null);
    assert.ok(rec.segments.every((g) => g.startSec === null));
    assert.match(rec.stripNote, /not stated/i);
  });

  it("voiceprint enrollment requires agreement; board strips vectors", () => {
    const refused = call("strip-voiceprint-enroll", ctxA, { name: "Dana", vector: [0.1, 0.2, 0.3] });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /agree/i);
    const made = call("strip-voiceprint-enroll", ctxA, { name: "Dana", vector: [0.1, 0.2, 0.3], consentConfirmed: true });
    assert.equal(made.ok, true, JSON.stringify(made));
    const board = call("strip-board", ctxA).result;
    assert.equal(board.voicePrints.length, 1);
    assert.equal(board.voicePrints[0].consent.confirmed, true);
    assert.equal(board.voicePrints[0].vector, undefined);
    const exp = call("strip-export", ctxA).result;
    assert.ok(!exp.content.includes('"vector"'));
    assert.match(exp.content, /Provenance: Voice \(The Sound Spectrograph\)/);
  });

  it("sharing notifies nobody; shared detail collaborator-only; isolation", async () => {
    const made = call("strip-create", ctxA, {
      title: "Shared planning", mode: "timed", consentConfirmed: true, durationSec: 60,
      segments: [{ speaker: "Dana", text: "We will share these notes.", startSec: 0 }],
    });
    const id = made.result.recording.id;
    const share = call("recording-share", ctxA, { id, collaborators: ["user_b"] });
    assert.equal(share.ok, true);
    const boardB = call("strip-board", ctxB).result;
    assert.equal(boardB.sharedWithMe.length, 1);
    assert.equal(boardB.sharedWithMe[0].title, "Shared planning");
    const detailB = call("strip-shared-detail", ctxB, { recordingId: id });
    assert.equal(detailB.ok, true, JSON.stringify(detailB));
    assert.equal(detailB.result.recording.segments[0].text, "We will share these notes.");
    const ctxC = { actor: { userId: "user_c" }, userId: "user_c" };
    assert.equal(call("strip-shared-detail", ctxC, { recordingId: id }).ok, false);
    assert.equal(call("strip-board", ctxB).result.recordings.length, 0);
  });

  it("export/import dedupe, rejected named, audio file not carried", () => {
    call("strip-create", ctxA, {
      title: "Take", mode: "timed", consentConfirmed: true, durationSec: 4,
      segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }],
      audio: { mediaId: "m1", waveform: [0.2, 0.9, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3], durationSec: 4 },
    });
    const exp = JSON.parse(call("strip-export", ctxA).result.content);
    const again = call("strip-import", ctxA, { recordings: exp.recordings });
    assert.equal(again.result.imported, 0);
    assert.equal(again.result.deduped, 1);
    const probe = call("strip-import", ctxB, { recordings: [
      exp.recordings[0],
      { segments: [{ speaker: "X", text: "No title." }] },
      { title: "Broken timing", timing: { kind: "timed" }, segments: [
        { speaker: "X", text: "Later.", startSec: 50 },
        { speaker: "Y", text: "Earlier.", startSec: 5 },
      ] },
    ] });
    assert.equal(probe.result.imported, 2, JSON.stringify(probe));
    assert.equal(probe.result.rejected.length, 1);
    const boardB = call("strip-board", ctxB).result;
    const importedTake = boardB.recordings.find((r) => r.title === "Take");
    assert.equal(importedTake.hasAudio, false); // media file does not travel in JSON
    const broken = boardB.recordings.find((r) => r.title === "Broken timing");
    assert.equal(broken.timing.kind, "untimed"); // invalid timing demoted, named in note
    assert.match(probe.result.note, /audio file/i);
  });

  it("calendar meeting reminder confirmed + deduped; impossible date refused", async () => {
    const bad = await call("strip-calendar", ctxA, { title: "Record planning", date: "2026-02-30" });
    assert.equal(bad.ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "e1" } } }; }]]);
    const first = await call("strip-calendar", ctxA, { title: "Record planning", date: "2026-12-29" });
    assert.equal(first.result.confirmed, true, JSON.stringify(first));
    const second = await call("strip-calendar", ctxA, { title: "Record planning", date: "2026-12-29" });
    assert.equal(second.result.confirmed, false);
    assert.equal(second.result.deduped, false);
    assert.match(second.result.note, /could not verify/i);
    assert.equal(created, 1);
    delete globalThis.__concordLensActions;
    const absent = await call("strip-calendar", ctxA, { title: "Record other", date: "2026-12-30" });
    assert.equal(absent.result.confirmed, false);
    assert.equal(absent.result.recordOnly, true);
  });
});

describe("voice standing checks (checkpoint10)", () => {
  it("strict/atomic: non-string/over-long refused, no strip created", () => {
    const base = { mode: "timed", consentConfirmed: true, segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }] };
    assert.equal(call("strip-create", ctxA, { ...base, title: { x: 1 } }).ok, false);
    assert.equal(call("strip-create", ctxA, { ...base, title: "x".repeat(201) }).ok, false);
    assert.equal(call("strip-create", ctxA, { ...base, title: "Ok", segments: [{ speaker: "Dana", text: { x: 1 }, startSec: 0 }] }).ok, false);
    assert.equal(call("strip-create", ctxA, { ...base, title: "Ok", segments: [{ speaker: "x".repeat(61), text: "Hi.", startSec: 0 }] }).ok, false);
    assert.equal(call("strip-create", ctxA, { ...base, title: "Ok", durationSec: true }).ok, false);
    assert.equal(call("strip-voiceprint-enroll", ctxA, { name: { x: 1 }, consentConfirmed: true, vector: [0.1, 0.2] }).ok, false);
    assert.equal(call("strip-board", ctxA, {}).result.recordings.length, 0);
    const rec = call("strip-create", ctxA, { ...base, title: "Planning" }).result.recording;
    assert.equal(call("strip-consent", ctxA, { id: rec.id, confirmed: true, note: { x: 1 } }).ok, false);
  });
  it("import reconciles: cap/non-string rows rejected by row", () => {
    const rows = [{ title: { x: 1 } }, { title: "Good strip", segments: [{ speaker: "Dana", text: "Hi." }] }, "nope", { title: "x".repeat(201) }];
    const r = call("strip-import", ctxA, { recordings: rows });
    assert.equal(r.result.imported + r.result.deduped + r.result.rejected.length, rows.length);
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.rejected.length, 3);
  });
  it("calendar stale receipt heals exactly one; generic export own strips once, no vectors", async () => {
    call("strip-create", ctxA, { title: "Planning", mode: "timed", consentConfirmed: true, segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }] });
    let events = []; let seq = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const r1 = await call("strip-calendar", ctxA, { title: "Planning", date: "2027-01-15", time: "10:00" });
    assert.equal(r1.result.confirmed, true); assert.equal(events.length, 1);
    events = [];
    const r2 = await call("strip-calendar", ctxA, { title: "Planning", date: "2027-01-15", time: "10:00" });
    assert.equal(r2.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("voice"), true);
    const exp = await collectLensExport({ domain: "voice", ctx: ctxA, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "voice-strip").length, 1);
    assert.equal(JSON.stringify(rows).includes('"vector"'), false);
  });
});

describe("voice audit 7-10 pass2", () => {
  it("P1 legacy voiceprint-enroll: agreement required, consent note kept, vector never returned", () => {
    assert.equal(call("voiceprint-enroll", ctxA, { name: "Dana", vector: [0.1, 0.2, 0.3] }).ok, false);
    assert.equal(call("voiceprint-enroll", ctxA, { name: "Dana", vector: [0.1, "x", true], consentConfirmed: true }).ok, false);
    const made = call("voiceprint-enroll", ctxA, { name: "Dana", vector: [0.1, 0.2, 0.3], consentConfirmed: true, consentNote: "Dana agreed in the room" });
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal(made.result.voicePrint.vector, undefined);
    assert.equal(made.result.voicePrint.consent.note, "Dana agreed in the room");
    assert.ok(!JSON.stringify(made).includes("0.1"));
    const again = call("voiceprint-enroll", ctxA, { name: "Dana", vector: [0.2, 0.3, 0.4], consentConfirmed: true, consentNote: "Agreed again" });
    assert.equal(again.result.voicePrint.vector, undefined);
    assert.equal(again.result.voicePrint.consent.note, "Agreed again");
    assert.equal(call("strip-board", ctxA).result.voicePrints[0].vector, undefined);
  });
  it("P1 recording-create consent + strict segments; detail/list/board/export never return vectors; no invented timing", () => {
    assert.equal(call("recording-create", ctxA, { title: "No consent", segments: [{ speaker: "Dana", text: "Hi.", startSec: 0 }] }).ok, false);
    assert.equal(call("recording-create", ctxA, { title: "Bad seg", consentConfirmed: true, segments: [{ speaker: { x: 1 }, text: "Hi.", startSec: 0 }] }).ok, false);
    assert.equal(call("recording-create", ctxA, { title: "Bad start", consentConfirmed: true, segments: [{ speaker: "Dana", text: "Hi.", startSec: "0" }] }).ok, false);
    assert.equal(call("recording-create", ctxA, { title: "Bool start", consentConfirmed: true, segments: [{ speaker: "Dana", text: "Hi.", startSec: true }] }).ok, false);
    const made = call("recording-create", ctxA, { title: "Consented", consentConfirmed: true, consentNote: "Everyone agreed",
      segments: [{ speaker: "Dana", text: "Hello there.", vector: [0.1, 0.2, 0.3] }, { speaker: "Jonas", text: "Hi back." }] });
    assert.equal(made.ok, true, JSON.stringify(made));
    const rec = made.result.recording;
    assert.equal(rec.consent.confirmed, true);
    assert.equal(rec.timing.kind, "untimed");
    assert.equal(rec.durationSec, null);
    assert.ok(rec.segments.every((g) => g.startSec === null && g.vector === undefined));
    const detail = call("recording-detail", ctxA, { id: rec.id }).result.recording;
    assert.ok(detail.segments.every((g) => g.vector === undefined));
    assert.ok(!JSON.stringify(detail).includes('"vector"'));
    assert.ok(!call("strip-export", ctxA).result.content.includes('"vector"'));
    // Timed only when every segment carries a real increasing startSec + duration stated or last-start basis named
    const timed = call("recording-create", ctxA, { title: "Timed", consentConfirmed: true, durationSec: 30,
      segments: [{ speaker: "Dana", text: "One.", startSec: 0 }, { speaker: "Jonas", text: "Two.", startSec: 12 }] });
    assert.equal(timed.result.recording.timing.kind, "timed");
    assert.equal(timed.result.recording.durationSec, 30);
  });
  it("P1 recording-delete removes share: collaborator can no longer read or comment", () => {
    const made = call("strip-create", ctxA, { title: "Shared", mode: "timed", consentConfirmed: true, durationSec: 60,
      segments: [{ speaker: "Dana", text: "Share me.", startSec: 0 }] });
    const id = made.result.recording.id;
    assert.equal(call("recording-share", ctxA, { id, collaborators: ["user_b"] }).ok, true);
    assert.equal(call("segment-comment-add", ctxB, { recordingId: id, segmentId: made.result.recording.segments[0].id, body: "Nice" }).ok, true);
    assert.equal(call("recording-delete", ctxA, { id }).ok, true);
    assert.equal(call("share-detail", ctxB, { recordingId: id }).ok, false);
    assert.equal(call("strip-shared-detail", ctxB, { recordingId: id }).ok, false);
    assert.equal(call("segment-comment-add", ctxB, { recordingId: id, segmentId: "sg_x", body: "Still here?" }).ok, false);
    assert.equal(call("segment-comments-list", ctxB, { recordingId: id }).ok, false);
    assert.equal(call("strip-board", ctxB).result.sharedWithMe.length, 0);
  });
  it("audio attach ownership + strict claim: arbitrary/other-owned media, bool waveform/duration refused; peaks labelled browser-decoded", () => {
    const made = call("strip-create", ctxA, { title: "Take", mode: "timed", consentConfirmed: true, durationSec: 60,
      segments: [{ speaker: "Dana", text: "Hello.", startSec: 0 }] });
    const id = made.result.recording.id;
    const wave = [0.2, 0.9, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3];
    assert.equal(call("strip-attach-audio", ctxA, { id, audio: { mediaId: "arbitrary-id", waveform: wave, durationSec: 4 } }).ok, false);
    globalThis._concordSTATE._media.mediaDTUs.set("m_other", { id: "m_other", ownerId: "user_b", author: "user_b", duration: 4, engagement: {} });
    assert.equal(call("strip-attach-audio", ctxA, { id, audio: { mediaId: "m_other", waveform: wave, durationSec: 4 } }).ok, false);
    assert.equal(call("strip-attach-audio", ctxA, { id, audio: { mediaId: "m1", waveform: [true, 0.9, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3], durationSec: 4 } }).ok, false);
    assert.equal(call("strip-attach-audio", ctxA, { id, audio: { mediaId: "m1", waveform: wave, durationSec: true } }).ok, false);
    assert.equal(call("strip-attach-audio", ctxA, { id, audio: { mediaId: { x: 1 }, waveform: wave, durationSec: 4 } }).ok, false);
    const okAttach = call("strip-attach-audio", ctxA, { id, audio: { mediaId: "m1", waveform: wave, durationSec: 4 } });
    assert.equal(okAttach.ok, true, JSON.stringify(okAttach));
    assert.match(okAttach.result.note, /browser|as decoded|not re-decoded/i);
    assert.doesNotMatch(okAttach.result.note, /^Stored audio attached — strip peaks decoded from the actual file\.$/);
  });
  it("share collaborators real accounts only, strict, cap refused not sliced", () => {
    const made = call("strip-create", ctxA, { title: "Shared", mode: "timed", consentConfirmed: true, durationSec: 60,
      segments: [{ speaker: "Dana", text: "Share me.", startSec: 0 }] });
    const id = made.result.recording.id;
    assert.equal(call("recording-share", ctxA, { id, collaborators: ["ghost_user_999"] }).ok, false);
    assert.equal(call("recording-share", ctxA, { id, collaborators: [{ x: 1 }] }).ok, false);
    assert.equal(call("recording-share", ctxA, { id, collaborators: Array.from({ length: 51 }, () => "user_b") }).ok, false);
    const byName = call("recording-share", ctxA, { id, collaborators: ["bob"] });
    assert.equal(byName.ok, true, JSON.stringify(byName));
    assert.deepEqual(byName.result.share.collaborators, ["user_b"]);
  });
  it("import summary/consent strict: vector never rides board/export, nested speaker/text strict", () => {
    const r = call("strip-import", ctxA, { recordings: [
      { title: "Obj speaker", segments: [{ speaker: { x: 1 }, text: "Hi." }] },
      { title: "Long text", segments: [{ speaker: "Dana", text: "x".repeat(5000) }] },
      { title: "Vector summary", segments: [{ speaker: "Dana", text: "Hi." }],
        summary: { keyPoints: ["Hi"], vector: [0.1, 0.2], speakers: ["Dana"] },
        consent: { confirmed: true, note: "agreed", vector: [0.3] } },
      { title: "Forged consent", segments: [{ speaker: "Dana", text: "Hi." }], consent: { confirmed: "yes" } },
    ] });
    assert.equal(r.result.imported, 1, JSON.stringify(r));
    assert.equal(r.result.rejected.length, 3);
    const board = call("strip-board", ctxA).result;
    assert.ok(!JSON.stringify(board).includes('"vector"'));
    assert.ok(!call("strip-export", ctxA).result.content.includes('"vector"'));
    const kept = board.recordings.find((x) => x.title === "Vector summary");
    assert.deepEqual(kept.summary.keyPoints, ["Hi"]);
    assert.equal(kept.consent.confirmed, true);
  });
  it("live/meeting consent gates; autoRecord defaults false; mode/startSec/calendar time strict", async () => {
    assert.equal(call("live-start", ctxA, { title: "Live" }).ok, false);
    const live = call("live-start", ctxA, { title: "Live", consentConfirmed: true });
    assert.equal(live.ok, true);
    assert.equal(live.result.session.consent.confirmed, true);
    const mtg = call("meeting-schedule", ctxA, { title: "Review", startAt: "2027-01-15T10:00:00Z" });
    assert.equal(mtg.ok, true, JSON.stringify(mtg));
    assert.equal(mtg.result.meeting.autoRecord, false);
    assert.equal(call("meeting-bot-join", ctxA, { id: mtg.result.meeting.id }).ok, false);
    assert.equal(call("meeting-bot-join", ctxA, { id: mtg.result.meeting.id, consentConfirmed: true }).ok, true);
    assert.equal(call("strip-create", ctxA, { title: "Bogus mode", mode: "bogus", consentConfirmed: true,
      segments: [{ speaker: "Dana", text: "Hi.", startSec: 0 }] }).ok, false);
    assert.equal(call("strip-create", ctxA, { title: "Bool start", mode: "timed", consentConfirmed: true,
      segments: [{ speaker: "Dana", text: "Hi.", startSec: true }] }).ok, false);
    assert.equal(call("strip-create", ctxA, { title: "String start", mode: "timed", consentConfirmed: true,
      segments: [{ speaker: "Dana", text: "Hi.", startSec: "0" }] }).ok, false);
    const badTime = await call("strip-calendar", ctxA, { title: "Record", date: "2027-01-15", time: "99:99" });
    assert.equal(badTime.ok, false);
    assert.match(badTime.error, /time/i);
  });
});

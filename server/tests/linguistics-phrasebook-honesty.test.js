// Language — The Phrasebook honesty pins (approved look 2026-12-22).
// Pencil to ink: machine/unconfirmed output stays pencil, inks only on
// server confirmation. Machine output never inks itself.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLinguisticsActions from "../domains/linguistics.js";
import { collectLensExport } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`linguistics.${name}`);
  if (!fn) throw new Error(`linguistics.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerLinguisticsActions(register); });
const A = { actor: { userId: "phrase_a" }, userId: "phrase_a" };
const B = { actor: { userId: "phrase_b" }, userId: "phrase_b" };
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });

function setup() {
  const s = call("phrase-settings-save", A, {
    myLanguage: "English", myCode: "en", targetLanguage: "Portuguese", targetCode: "pt",
    weeklyGoal: 10,
  });
  assert.equal(s.ok, true, s.error);
  return s.result.settings;
}

describe("language phrasebook honesty", () => {
  it("settings operator-chosen languages/goal; cross-user isolation", () => {
    setup();
    assert.equal(call("phrase-settings-save", A, { myLanguage: "English", targetLanguage: "English" }).ok, false);
    assert.equal(call("phrase-settings-save", A, { myLanguage: "E", targetLanguage: "Portuguese" }).ok, false);
    assert.equal(call("phrase-settings-save", A, { myLanguage: "English", targetLanguage: "Portuguese", weeklyGoal: 0 }).ok, false);
    const board = call("phrase-board", B, {}).result;
    assert.equal(board.phrases.length, 0);
    assert.equal(board.settings.myLanguage, null);
  });

  it("phrase starts pencil suggested, inks only on confirm, edit returns to pencil", () => {
    setup();
    const added = call("phrase-add", A, {
      sourceText: "Where is the station?", targetText: "Onde fica a estação?",
      ipa: "ˈõdɨ ˈfikɐ ɐ ɨʃtɐˈsɐ̃w", example: "Onde fica a estação, por favor?",
      sourceKind: "operator",
    });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.phrase.state, "suggested");
    assert.equal(added.result.phrase.inked, false);
    assert.match(added.result.note, /pencil|suggested/i);
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.phrases, 1);
    assert.equal(board.aggregate.suggested, 1);
    assert.equal(board.aggregate.inked, 0);
    const confirmed = call("phrase-confirm", A, { id: added.result.phrase.id });
    assert.equal(confirmed.ok, true, confirmed.error);
    assert.equal(confirmed.result.phrase.state, "inked");
    assert.equal(confirmed.result.phrase.inked, true);
    assert.ok(confirmed.result.phrase.confirmedAt);
    const edited = call("phrase-add", A, {
      id: added.result.phrase.id, sourceText: "Where is the station?",
      targetText: "Onde é a estação?", ipa: "", example: "",
    });
    assert.equal(edited.ok, true, edited.error);
    assert.equal(edited.result.phrase.state, "suggested");
    board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.phrases, 1);
    assert.equal(board.aggregate.inked, 0);
    assert.equal(call("phrase-confirm", B, { id: added.result.phrase.id }).ok, false);
  });

  it("duplicate phrase refused; IPA/example never invented when blank", () => {
    setup();
    call("phrase-add", A, { sourceText: "Thank you", targetText: "Obrigado" });
    const dup = call("phrase-add", A, { sourceText: "thank you", targetText: "Obrigada" });
    assert.equal(dup.ok, false);
    assert.match(dup.error, /already|duplicate/i);
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.phrases[0].ipa, null);
    assert.equal(board.phrases[0].example, null);
    assert.equal(board.phrases[0].audio, null);
  });

  it("machine translation stays pencil segment; unavailable honest; confirm stores inked phrase", async () => {
    setup();
    const absent = await call("phrase-translate", A, { text: "Good morning", targetLanguage: "Portuguese" });
    assert.equal(absent.ok, true);
    assert.equal(absent.result.available, false);
    assert.equal(absent.result.segment, null);
    assert.match(absent.result.note, /unavailable|not.*fabricat/i);
    globalThis.__concordLensActions = new Map([["translation.translate", async () => ({
      ok: true,
      result: { translated: "Bom dia", targetLanguage: "Portuguese", sourceLanguage: "English", chars: 12, model: "test-model" },
    })]]);
    const machine = await call("phrase-translate", A, { text: "Good morning", targetLanguage: "Portuguese" });
    assert.equal(machine.ok, true, machine.error);
    assert.equal(machine.result.available, true);
    assert.equal(machine.result.segment.state, "suggested");
    assert.equal(machine.result.segment.inked, false);
    assert.equal(machine.result.segment.sourceKind, "machine");
    assert.equal(machine.result.segment.chars, 12);
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.inked, 0);
    assert.equal(board.segments.length, 1);
    const confirmed = call("phrase-segment-confirm", A, {
      id: machine.result.segment.id, targetText: "Bom dia",
    });
    assert.equal(confirmed.ok, true, confirmed.error);
    assert.equal(confirmed.result.phrase.state, "inked");
    assert.equal(confirmed.result.phrase.sourceKind, "machine-confirmed");
    board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.inked, 1);
    assert.equal(board.segments.length, 0);
  });

  it("manual segment draft pencil; empty target cannot ink", async () => {
    setup();
    const draft = call("phrase-segment-save", A, {
      sourceText: "The bill, please", targetText: "A conta, por favor", sourceKind: "operator",
    });
    assert.equal(draft.ok, true, draft.error);
    assert.equal(draft.result.segment.state, "suggested");
    const blank = call("phrase-segment-save", A, { sourceText: "Hello", targetText: "" });
    assert.equal(blank.ok, true);
    const refused = call("phrase-segment-confirm", A, { id: blank.result.segment.id, targetText: "" });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /target|translation/i);
  });

  it("cards Again/Good/Easy Leitner, mastered only level 5, counts reconcile", () => {
    setup();
    const p = call("phrase-add", A, { sourceText: "Water", targetText: "Água" }).result.phrase;
    // Suggested phrases are not review cards until inked.
    assert.equal(call("phrase-board", A, {}).result.cards.length, 0);
    call("phrase-confirm", A, { id: p.id });
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.cards.length, 1);
    assert.equal(board.aggregate.due, 1);
    // Not-due cards refuse grading (AUDIT-1 P2-1), so the chain
    // advances the due date between graded reviews like real days.
    const makeDue = () => {
      globalThis._concordSTATE.linguisticsLens.phrasebook.get("phrase_a")
        .phrases.find((x) => x.id === p.id).due = new Date(Date.now() - 1000).toISOString();
    };
    let graded = call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "good" });
    assert.equal(graded.result.level, 1);
    assert.equal(graded.result.mastered, false);
    makeDue();
    graded = call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "easy" });
    assert.equal(graded.result.level, 3);
    makeDue();
    graded = call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "again" });
    assert.equal(graded.result.level, 0);
    for (let i = 0; i < 3; i++) { graded = call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "easy" }); makeDue(); }
    assert.equal(graded.result.level, 5);
    assert.equal(graded.result.mastered, true);
    board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.mastered, 1);
    assert.equal(board.progress.reviewsThisWeek, 6);
    assert.equal(board.progress.correctThisWeek, 5);
    assert.equal(board.progress.weekly.length, 7);
    assert.equal(board.progress.weekly.reduce((n, d) => n + d.reviews, 0), 6);
  });

  it("legacy vocab/decks read through lexicon and cards; manual vocab no auto-fetch claim", async () => {
    setup();
    const deck = call("deck-create", A, { name: "TEST deck", theme: "travel" }).result.deck;
    const vocab = await call("vocab-add", A, {
      word: "saudade", definition: "A deep longing (operator-entered).",
      partOfSpeech: "noun", deckId: deck.id, autoFetch: false,
    });
    assert.equal(vocab.ok, true, vocab.error);
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.lexicon.vocab.length, 1);
    assert.equal(board.lexicon.vocab[0].legacy, true);
    assert.equal(board.lexicon.decks[0].wordCount, 1);
    assert.equal(board.cards.some((c) => c.kind === "vocab" && c.id === vocab.result.word.id), true);
    const graded = call("phrase-grade", A, { kind: "vocab", id: vocab.result.word.id, grade: "good" });
    assert.equal(graded.ok, true, graded.error);
    assert.equal(graded.result.level, 1);
  });

  it("calendar dedupe/absent honest, export provenance, import dedupe/rejections", async () => {
    setup();
    call("phrase-add", A, { sourceText: "Hello", targetText: "Olá" });
    const absent = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(absent.result.calendarConfirmed, false);
    assert.match(absent.result.note, /record only/);
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { calls++; return { ok: true, result: { event: { id: "cal_lang_1" } } }; }]]);
    const first = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    const second = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(first.result.calendarConfirmed, true);
    assert.equal(second.result.deduped, true);
    assert.equal(calls, 1);
    const imp = call("phrase-import", A, { rows: [
      { sourceText: "Please", targetText: "Por favor" },
      { sourceText: "Hello", targetText: "Olá" },
      { sourceText: "", targetText: "X" },
    ] });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.deduped, 1);
    assert.equal(imp.result.rejected.length, 1);
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.phrases.find((p) => p.sourceText === "Please").state, "suggested");
    const exp = call("phrase-export", A, {});
    assert.match(exp.result.provenance, /operator records|confirmed/i);
    assert.equal(JSON.parse(exp.result.content).phrases.length, 2);
    assert.equal(exp.result.content.includes("cardNumber"), false);
  });

  it("standing: impossible dates refuse/fall back; import null row named, no partial crash", async () => {
    setup();
    const bad = await call("phrase-calendar", A, { date: "2026-02-30", title: "Trip" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /real date/i);
    const board = call("phrase-board", A, { today: "2026-02-30" }).result;
    assert.notEqual(board.today, "2026-02-30");
    assert.match(board.today, /^\d{4}-\d{2}-\d{2}$/);
    const imp = call("phrase-import", A, { rows: [
      { sourceText: "Good morning", targetText: "Bom dia" }, null, "junk",
      { sourceText: "Good night", targetText: "Boa noite" },
    ] });
    assert.equal(imp.ok, true, imp.error);
    assert.equal(imp.result.imported, 2);
    assert.equal(imp.result.rejected.length, 2);
  });

  it("standing: confirm idempotent; ghost deck refused; object deck-import word skipped", async () => {
    setup();
    const p = call("phrase-add", A, { sourceText: "Hello", targetText: "Olá" }).result.phrase;
    const c1 = call("phrase-confirm", A, { id: p.id });
    const c2 = call("phrase-confirm", A, { id: p.id });
    assert.equal(c2.ok, true);
    assert.equal(c2.result.deduped, true);
    assert.equal(c2.result.phrase.confirmedAt, c1.result.phrase.confirmedAt);
    const ghost = await call("vocab-add", A, { word: "casa", definition: "house", deckId: "dk_nope", autoFetch: false });
    assert.equal(ghost.ok, false);
    assert.equal(call("phrase-board", A, {}).result.lexicon.vocab.length, 0);
    const deck = call("deck-create", A, { name: "TEST" }).result.deck;
    const di = await call("deck-import", A, { deckId: deck.id, words: [{ word: "x" }, "mesa"], autoFetch: false });
    assert.equal(di.ok, true, di.error);
    assert.deepEqual(di.result.added, ["mesa"]);
    assert.equal(call("phrase-board", A, {}).result.lexicon.vocab.some((w) => w.word.includes("object")), false);
  });

  it("standing: vocab without meaning is not drilled; count named", async () => {
    setup();
    await call("vocab-add", A, { word: "madrugada", definition: "", autoFetch: false });
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.cards.some((c) => c.front === "madrugada"), false);
    assert.equal(board.aggregate.cardsHeldNoMeaning, 1);
  });

  it("standing: generic export own buckets once, other user absent", async () => {
    setup();
    const p = call("phrase-add", A, { sourceText: "Own phrase", targetText: "Frase própria" }).result.phrase;
    call("phrase-confirm", A, { id: p.id });
    call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "good" });
    call("phrase-segment-save", A, { sourceText: "Own segment", targetText: "Segmento" });
    const deck = call("phrase-deck-create", A, { name: "Own deck" }).result.deck;
    call("phrase-vocab-add", A, { word: "ownword", definition: "mine", deckId: deck.id });
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => ({ ok: true, result: { event: { id: "ev_lang_export" } } })]]);
    await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    call("phrase-settings-save", B, { myLanguage: "English", targetLanguage: "Spanish" });
    call("phrase-add", B, { sourceText: "Other phrase", targetText: "Otra frase" });
    const runMacro = async (domain, action) => action === "list" && domain === "lens"
      ? { ok: true, artifacts: [] } : { ok: true, dtus: [] };
    const out = await collectLensExport({ runMacro, domain: "linguistics", ctx: A });
    assert.equal(out.ok, true);
    const blob = JSON.stringify(out.artifacts);
    assert.equal(out.artifacts.filter((r) => r.title === "Own phrase").length, 1, "own phrase exactly once");
    assert.ok(!blob.includes("Other phrase"), "other user absent");
    for (const type of ["phrase", "segment", "vocab_word", "vocab_deck", "phrasebook-settings", "review-log", "calendar-link"]) {
      assert.ok(out.artifacts.some((r) => r.type === type), `export carries ${type}`);
    }
  });

  it("standing: calendar link stale event recreates exactly one", async () => {
    setup();
    let creates = 0; let live = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { creates++; const ev = { id: `ev_${creates}`, title: params.title, description: params.description, start: params.start }; live.push(ev); return { ok: true, result: { event: ev } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const q = String(params.query).toLowerCase(); const hits = live.filter((e) => [e.title, e.description].some((f) => String(f || "").toLowerCase().includes(q))); return { ok: true, result: { events: hits.slice(0, params.limit || 100), total: hits.length } }; }],
    ]);
    const first = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(first.result.calendarConfirmed, true);
    const again = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(again.result.deduped, true);
    assert.equal(creates, 1);
    live = []; // event deleted in Calendar
    const healed = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(healed.result.calendarConfirmed, true);
    assert.equal(healed.result.deduped, false);
    assert.equal(creates, 2);
    assert.equal(live.length, 1);
  });

  // AUDIT-1 pass 2 pins (fail-before on 479340964).
  const phraseDue = (id) => {
    const doc = globalThis._concordSTATE.linguisticsLens.phrasebook.get("phrase_a");
    doc.phrases.find((p) => p.id === id).due = new Date(Date.now() - 1000).toISOString();
  };
  const vocabRec = (id) => globalThis._concordSTATE.linguisticsLens.words.get("phrase_a").find((w) => w.id === id);

  it("audit P2-1: held and not-due cards refuse grading; legacy review aligned; progress unchanged", async () => {
    setup();
    const held = call("phrase-vocab-add", A, { word: "madrugada", definition: "" }).result.word;
    const heldGrade = call("phrase-grade", A, { kind: "vocab", id: held.id, grade: "easy" });
    assert.equal(heldGrade.ok, false);
    assert.match(heldGrade.error, /meaning|held/i);
    assert.equal(call("vocab-review", A, { id: held.id, known: true }).ok, false);
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.progress.reviewsThisWeek, 0);
    assert.equal(board.lexicon.vocab[0].level, 0);
    const p = call("phrase-add", A, { sourceText: "Water", targetText: "Água" }).result.phrase;
    call("phrase-confirm", A, { id: p.id });
    assert.equal(call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "easy" }).result.level, 2);
    const repeat = call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "easy" });
    assert.equal(repeat.ok, false);
    assert.match(repeat.error, /not due/i);
    board = call("phrase-board", A, {}).result;
    assert.equal(board.progress.reviewsThisWeek, 1);
    assert.equal(board.phrases[0].level, 2);
    // Again stays due and can be graded again.
    const q = call("phrase-add", A, { sourceText: "Bread", targetText: "Pão" }).result.phrase;
    call("phrase-confirm", A, { id: q.id });
    assert.equal(call("phrase-grade", A, { kind: "phrase", id: q.id, grade: "again" }).ok, true);
    assert.equal(call("phrase-grade", A, { kind: "phrase", id: q.id, grade: "good" }).ok, true);
    // Legacy vocab-review: due once, then not-due refuses.
    const v = call("phrase-vocab-add", A, { word: "comboio", definition: "train" }).result.word;
    assert.equal(call("vocab-review", A, { id: v.id, known: true }).result.level, 1);
    const legacyRepeat = call("vocab-review", A, { id: v.id, known: true });
    assert.equal(legacyRepeat.ok, false);
    assert.match(legacyRepeat.error, /not due/i);
    assert.equal(vocabRec(v.id).level, 1);
  });

  it("audit P2-2: edited mastered wording resets level/reviews basis; re-ink is not mastered", () => {
    setup();
    const p = call("phrase-add", A, { sourceText: "Water", targetText: "Água" }).result.phrase;
    call("phrase-confirm", A, { id: p.id });
    for (let i = 0; i < 3; i++) {
      call("phrase-grade", A, { kind: "phrase", id: p.id, grade: "easy" });
      phraseDue(p.id);
    }
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.mastered, 1);
    const edited = call("phrase-add", A, { id: p.id, sourceText: "The train leaves at dawn", targetText: "O comboio parte ao amanhecer" });
    assert.equal(edited.ok, true, edited.error);
    assert.equal(edited.result.phrase.level, 0);
    assert.equal(edited.result.phrase.mastered, false);
    assert.equal(edited.result.phrase.reviewCount, 0);
    assert.match(edited.result.note, /reset/i);
    call("phrase-confirm", A, { id: p.id });
    board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.mastered, 0);
    assert.equal(board.cards[0].level, 0);
    // Past graded events stay in the weekly log as history.
    assert.equal(board.progress.reviewsThisWeek, 3);
  });

  it("audit P2-3: import truncation counts reconcile; non-string fields rejected by row", () => {
    setup();
    const rows = Array.from({ length: 505 }, (_, i) => ({ sourceText: `Phrase ${i}`, targetText: `Frase ${i}` }));
    const imp = call("phrase-import", A, { rows });
    assert.equal(imp.ok, true, imp.error);
    assert.equal(imp.result.imported, 500);
    assert.equal(imp.result.rejected.length, 5);
    assert.equal(imp.result.imported + imp.result.deduped + imp.result.rejected.length, 505);
    assert.equal(imp.result.total, 505);
    assert.match(imp.result.rejected[0].reason, /500|cap|limit/i);
    assert.equal(imp.result.rejected[0].row, 501);
    const bad = call("phrase-import", A, { rows: [
      { sourceText: { x: 1 }, targetText: ["a"] },
      { sourceText: "Okay", targetText: "Certo" },
    ] });
    assert.equal(bad.result.imported, 1);
    assert.equal(bad.result.rejected.length, 1);
    assert.match(bad.result.rejected[0].reason, /text/i);
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.phrases.some((p) => p.sourceText.includes("object")), false);
  });

  it("audit P2-4: calendar heal exactly-one under rename, truncated search, and true deletion", async () => {
    setup();
    let creates = 0; let live = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { creates++; const ev = { id: `ev_${creates}`, title: params.title, description: params.description, start: params.start }; live.push(ev); return { ok: true, result: { event: ev } }; }],
      ["calendar.events-search", async (_c, _a, params) => {
        const q = String(params.query).toLowerCase();
        const hits = live.filter((e) => [e.title, e.description].some((f) => String(f || "").toLowerCase().includes(q)));
        return { ok: true, result: { events: hits.slice(0, params.limit || 100), total: hits.length } };
      }],
    ]);
    const first = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(first.result.calendarConfirmed, true);
    // Renamed in Calendar: title search misses, stable marker finds it.
    live[0].title = "Renamed in Calendar";
    const renamed = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(renamed.result.deduped, true);
    assert.equal(creates, 1);
    assert.equal(live.length, 1);
    // Truncated page: absence from the page is not proof of deletion.
    const marker = live[0].description;
    const fillers = Array.from({ length: 150 }, (_, i) => ({ id: `filler_${i}`, title: "Trip phrases review", description: marker }));
    live = [...fillers, live[0]];
    const truncated = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(truncated.result.deduped, true);
    assert.equal(creates, 1);
    // Truly deleted: conclusive searches heal to exactly one.
    live = [];
    const healed = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(healed.result.calendarConfirmed, true);
    assert.equal(healed.result.deduped, false);
    assert.equal(creates, 2);
    assert.equal(live.length, 1);
    const again = await call("phrase-calendar", A, { date: "2027-05-01", title: "Trip phrases review" });
    assert.equal(again.result.deduped, true);
    assert.equal(creates, 2);
    assert.equal(live.length, 1);
  });

  it("audit P2-5: held word gains meaning via edit, joins due cards; delete works; mastered basis aligned", () => {
    setup();
    const deck = call("phrase-deck-create", A, { name: "Held deck" }).result.deck;
    const held = call("phrase-vocab-add", A, { word: "madrugada", definition: "", deckId: deck.id }).result.word;
    vocabRec(held.id).level = 5; // legacy state: level without a meaning
    let board = call("phrase-board", A, {}).result;
    assert.equal(board.lexicon.vocab[0].mastered, false);
    assert.equal(board.lexicon.decks[0].mastered, 0);
    assert.equal(board.aggregate.mastered, 0);
    assert.equal(board.aggregate.cardsHeldNoMeaning, 1);
    const badEdit = call("phrase-vocab-update", A, { id: held.id, definition: { x: 1 } });
    assert.equal(badEdit.ok, false);
    assert.equal(call("phrase-board", A, {}).result.aggregate.cardsHeldNoMeaning, 1);
    const edited = call("phrase-vocab-update", A, { id: held.id, definition: "the small hours before dawn" });
    assert.equal(edited.ok, true, edited.error);
    board = call("phrase-board", A, {}).result;
    assert.equal(board.aggregate.cardsHeldNoMeaning, 0);
    assert.equal(board.cards.some((c) => c.kind === "vocab" && c.id === held.id && c.dueNow), true);
    assert.equal(board.lexicon.vocab[0].level, 0);
    assert.equal(board.aggregate.mastered, 0);
    const del = call("phrase-vocab-delete", A, { id: held.id });
    assert.equal(del.ok, true, del.error);
    assert.equal(call("phrase-board", A, {}).result.lexicon.vocab.length, 0);
    // Legacy vocab-update definition change also resets inherited level.
    const v = call("phrase-vocab-add", A, { word: "casa", definition: "house" }).result.word;
    vocabRec(v.id).level = 5;
    call("vocab-update", A, { id: v.id, definition: "a completely different meaning" });
    assert.equal(vocabRec(v.id).level, 0);
  });

  it("audit P3: segment confirm refuses over-long source instead of truncating silently", () => {
    setup();
    const seg = call("phrase-segment-save", A, { sourceText: "x".repeat(600), targetText: "y".repeat(10) }).result.segment;
    const refused = call("phrase-segment-confirm", A, { id: seg.id, targetText: "y".repeat(10) });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /500|too long|truncat/i);
    const board = call("phrase-board", A, {}).result;
    assert.equal(board.phrases.length, 0);
    assert.equal(board.segments.length, 1);
  });
});

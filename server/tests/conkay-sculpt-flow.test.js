// Shapes from scratch, from the words to the saved shape. The model is a
// stand-in that answers what each test needs; the solids and checks are real.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up, down } from "../migrations/606_conkay_sculpts.js";
import { CHAT_MS, designFromWords, readAnswer } from "../lib/conkay/sculpt/design.js";
import { STALE_S, startSculpt, openSculpt, listSculpts, undoSculpt, removeSculpt, sculptExamples, sculptExample } from "../lib/conkay/sculpt/index.js";
import { makeInWorker, stopSculptWorker } from "../lib/conkay/sculpt/queue.js";
import { readDesign } from "../lib/conkay/sculpt/make.js";
import registerConkayDesign from "../domains/conkay-design.js";
import { executeAccountDeletion, exportUserData } from "../lib/account-lifecycle.js";

after(() => stopSculptWorker());
const fresh = () => { const db = new Database(":memory:"); up(db); return db; };
const block = (size, title = "Block") => ({ title, pieces: [{ name: "Body", shape: { is: "box", size, at: [0, 0, size[2] / 2] } }] });
const good = { good: true };
/** A model that gives these answers in turn, and keeps what it was asked. */
function model(...answers) { const asked = [], chat = async (m) => { asked.push(structuredClone(m)); const a = answers[Math.min(asked.length, answers.length) - 1]; return a?.ok === false ? a : { ok: true, text: typeof a === "string" ? a : "```json\n" + JSON.stringify(a) + "\n```" }; }; return { chat, asked }; }

test("migration 606 goes up, down and up again", () => { const db = fresh(), has = () => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'conkay_sculpts'").get()); assert.ok(has()); down(db); assert.equal(has(), false); up(db); up(db); assert.ok(has()); });

test("a fault the checks find goes back to the model in words, and the fixed one is kept", async () => {
  const { chat, asked } = model(block([40, 40, 0.7], "Thin"), block([40, 40, 10], "Thick"), good), steps = [], r = await designFromWords({ words: "a tile", chat, onStep: (s) => steps.push(s) });
  assert.ok(r.ok); assert.equal(r.design.title, "Thick"); assert.deepEqual(r.made.faults, []); assert.equal(asked.length, 3); assert.match(asked[1].at(-1).content, /gets down to 0\.7 mm/); assert.equal(steps.length, 5);
});
test("once it passes it is shown what it made, once, and may put that right", async () => {
  const hollow = { title: "Cup", pieces: [{ name: "Cup", shape: { is: "cut", from: { is: "rod", from: [0, 0, 0], to: [0, 0, 80], r: 40 }, take: [{ is: "rod", from: [0, 0, 4], to: [0, 0, 90], r: 36 }] } }] };
  const { chat, asked } = model({ title: "Lump", pieces: [{ name: "Cup", shape: { is: "rod", from: [0, 0, 0], to: [0, 0, 80], r: 40 } }] }, hollow, good), r = await designFromWords({ words: "a cup", chat });
  assert.equal(r.design.title, "Cup"); assert.equal(asked.length, 2, "looked over once, not for ever"); const seen = asked[1].at(-1).content; assert.match(seen, /a cup/); assert.match(seen, /498\.\d g|49\d(\.\d)? g/); assert.match(seen, /A{30,}/); assert.doesNotMatch(seen, /A\.+A/); assert.match(r.made.look, /A\.{20,}A/);
  const worse = model(block([20, 20, 20], "Fine"), block([20, 20, 0.5], "Spoiled")); assert.equal((await designFromWords({ words: "x", chat: worse.chat })).design.title, "Fine");
});
test("when it can't be put right, the best try comes back with its fault still named", async () => {
  const worst = { title: "Worst", pieces: [{ name: "Body", shape: { is: "join", of: [{ is: "box", size: [40, 40, 0.7] }, { is: "ball", r: 5, at: [60, 0, 0] }] } }] }, { chat, asked } = model(worst, block([40, 40, 0.7], "Better"), worst), r = await designFromWords({ words: "x", chat });
  assert.ok(r.ok); assert.equal(asked.length, 4); assert.equal(r.design.title, "Better"); assert.equal(r.made.faults.length, 1);
});
test("an answer that isn't a design, or is cut off, is asked for again and then said plainly", async () => {
  const { chat, asked } = model("Sure! Here you go", '{"title":"x","pieces":[{"name":"A"', { pieces: [{ name: "A", shape: { is: "blob" } }] }), r = await designFromWords({ words: "x", chat });
  assert.equal(asked.length, 7); assert.equal(r.ok, false); assert.equal(r.error, "no_design"); assert.match(asked[1].at(-1).content, /wasn't a JSON design/); assert.match(asked[2].at(-1).content, /cut off/);
});
test("a stray bracket or a trailing comma in an answer is mended; a real break says where", () => {
  assert.deepEqual(readAnswer('{"a": [{"b": 1}}, {"c": "x}]"},]}').raw, { a: [{ b: 1 }, { c: "x}]" }] }); assert.deepEqual(readAnswer('<think>{"no"}</think>Here:\n```json\n{"a": 1}\n```').raw, { a: 1 });
  const bad = readAnswer('{"title": "Cup", "pieces" [1]}'); assert.equal(bad.raw, null); assert.match(bad.why, /broken just after: .*"pieces"/); assert.match(readAnswer('{"title": "Cup", "pieces": [{"na').why, /cut off|broken/); assert.match(readAnswer("no").why, /wasn't a JSON/);
});
test("out of AI, unreachable and refused each say so, and nothing is asked twice", async () => {
  const out = model({ ok: false, error: "ai_allowance_person", message: "Your free AI for today is used up. It resets at midnight." }), a = await designFromWords({ words: "x", chat: out.chat }); assert.equal(a.message, "Your free AI for today is used up. It resets at midnight."); assert.equal(out.asked.length, 1);
  const gone = await designFromWords({ words: "x", chat: async () => { throw new Error("ECONNREFUSED"); } }); assert.equal(gone.ok, false); assert.match(gone.message, /can't reach its language model/); assert.doesNotMatch(gone.message, /ECONNREFUSED/);
  const weapon = model({ refuse: "I don't make working weapons." }), w = await designFromWords({ words: "x", chat: weapon.chat }); assert.equal(w.error, "refused"); assert.equal(w.message, "I don't make working weapons."); assert.equal(weapon.asked.length, 1);
});
test("if the model stops partway through fixing, what was already made is kept", async () => { const { chat } = model(block([40, 40, 0.7]), { ok: false, error: "timeout" }), r = await designFromWords({ words: "x", chat }); assert.ok(r.ok); assert.equal(r.made.faults.length, 1); });

test("start answers at once, then the shape is there to open, change, undo and remove", async () => {
  const db = fresh(), first = model(block([20, 20, 20], "Cube")), s = startSculpt(db, { userId: "a", words: "a cube", chat: first.chat }); assert.ok(s.ok);
  const going = await openSculpt(db, { userId: "a", id: s.id }); assert.equal(going.sculpt.status, "working"); assert.deepEqual(going.sculpt.pieces, []); assert.equal(startSculpt(db, { userId: "a", words: "another", chat: first.chat }).error, "already_working"); await s.done;
  const open = (await openSculpt(db, { userId: "a", id: s.id })).sculpt; assert.equal(open.status, "ready"); assert.equal(open.title, "Cube"); assert.equal(open.pieces.length, 1); assert.deepEqual(open.faults, []); assert.equal(open.versions, 0);
  const next = model(block([20, 20, 40], "Tall")), c = startSculpt(db, { userId: "a", id: s.id, words: "twice as tall", chat: next.chat }); assert.equal(c.id, s.id); await c.done; assert.match(next.asked[0][1].content, /This is the design now:[\s\S]*Cube[\s\S]*Change it: twice as tall/);
  const tall = (await openSculpt(db, { userId: "a", id: s.id })).sculpt; assert.equal(tall.title, "Tall"); assert.equal(tall.versions, 1); assert.ok(tall.facts.size[2] > 39);
  assert.ok(undoSculpt(db, { userId: "a", id: s.id }).ok); const back = (await openSculpt(db, { userId: "a", id: s.id })).sculpt; assert.equal(back.title, "Cube"); assert.equal(back.versions, 0); assert.equal(undoSculpt(db, { userId: "a", id: s.id }).error, "nothing_to_undo");
  assert.ok(removeSculpt(db, { userId: "a", id: s.id }).ok); assert.equal((await openSculpt(db, { userId: "a", id: s.id })).error, "not_found");
});
test("a change that fails leaves the shape as it was, and says why", async () => {
  const db = fresh(), s = startSculpt(db, { userId: "a", words: "a cube", chat: model(block([20, 20, 20], "Cube")).chat }); await s.done; await startSculpt(db, { userId: "a", id: s.id, words: "x", chat: model({ ok: false, error: "model unavailable" }).chat }).done;
  const o = (await openSculpt(db, { userId: "a", id: s.id })).sculpt; assert.equal(o.status, "ready"); assert.equal(o.title, "Cube"); assert.match(o.message, /can't reach/); assert.equal(o.versions, 0);
});
test("a first try that fails is kept as failed, with the reason", async () => { const db = fresh(), s = startSculpt(db, { userId: "a", words: "x", chat: model({ ok: false, error: "model unavailable" }).chat }); await s.done; const o = (await openSculpt(db, { userId: "a", id: s.id })).sculpt; assert.equal(o.status, "failed"); assert.match(o.message, /can't reach/); assert.equal(startSculpt(db, { userId: "a", id: s.id, words: "y" }).error, "nothing_to_change"); });
test("a model that thinks for five minutes still gets its design made; one that never answers is stopped", async (c) => {
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  const slow = () => new Promise((r) => setTimeout(() => r({ ok: true, text: JSON.stringify(block([9, 9, 9])) }), 300_000));
  const made = designFromWords({ words: "a block", chat: slow, rounds: 1, make: async () => ({ ok: true, faults: [], look: "a block" }) }); await turn(); c.mock.timers.tick(300_000); const r = await made; assert.equal(r.ok, true, r.message);
  const never = designFromWords({ words: "a block", chat: () => new Promise(() => {}), rounds: 1 }); await turn(); c.mock.timers.tick(CHAT_MS); assert.equal((await never).error, "planner_timeout");
  assert.ok(STALE_S * 1000 > CHAT_MS, "a shape mustn't be called stopped while its answer is still allowed to arrive");
});
test("one left working by a restart is called stopped, and doesn't block a new one", async () => { const db = fresh(); db.prepare("INSERT INTO conkay_sculpts (id, user_id, asked, status, step, updated_at) VALUES ('old', 'a', 'x', 'working', 'Designing it', unixepoch() - 3600)").run(); assert.equal((await openSculpt(db, { userId: "a", id: "old" })).sculpt.status, "stopped"); const s = startSculpt(db, { userId: "a", words: "y", chat: model(block([9, 9, 9])).chat }); assert.ok(s.ok); await s.done; });
test("someone else's shape reads as not found everywhere", async () => {
  const db = fresh(), s = startSculpt(db, { userId: "a", words: "x", chat: model(block([20, 20, 20])).chat }); await s.done;
  for (const r of [await openSculpt(db, { userId: "b", id: s.id }), undoSculpt(db, { userId: "b", id: s.id }), removeSculpt(db, { userId: "b", id: s.id }), startSculpt(db, { userId: "b", id: s.id, words: "x" })]) assert.equal(r.error, "not_found"); assert.equal(listSculpts(db, { userId: "b" }).sculpts.length, 0); assert.equal(listSculpts(db, { userId: "a" }).sculpts.length, 1);
});
test("deleting an account deletes its shapes, and an export holds them", () => {
  const db = fresh(); db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, email TEXT, password_hash TEXT DEFAULT 'x', role TEXT DEFAULT 'member', created_at TEXT, last_login_at TEXT, is_active INTEGER DEFAULT 1)"); const add = db.prepare("INSERT INTO users (id, username, email) VALUES (?, ?, ?)"), shape = db.prepare("INSERT INTO conkay_sculpts (id, user_id, asked) VALUES (?, ?, ?)");
  for (const u of ["a", "b"]) { add.run(u, u, `${u}@example.com`); shape.run(`s-${u}`, u, `words of ${u}`); } assert.deepEqual(exportUserData(db, "a").data.shapesFromScratch.map((s) => s.asked), ["words of a"]); executeAccountDeletion(db, "a"); assert.deepEqual(db.prepare("SELECT user_id FROM conkay_sculpts").all(), [{ user_id: "b" }]);
});

test("a shape that takes too long is stopped, and the next one still gets made", async () => {
  const slow = readDesign({ pieces: [{ name: "A", shape: { is: "hollow", wall: 1.5, of: { is: "ball", r: 100 } } }] }).design, quick = readDesign(block([10, 10, 10])).design; const [a, b] = await Promise.all([makeInWorker(slow, { limitMs: 60 }), makeInWorker(quick)]); assert.equal(a.error, "too_slow"); assert.ok(b.ok, b.message);
});
test("the actions: examples need no account, making needs one, and the work isn't waited for", async () => {
  const acts = {}; registerConkayDesign((d, n, fn) => { acts[`${d}.${n}`] = fn; }); const db = fresh(), call = (n, ctx, p) => acts[`conkay_design.sculpt.${n}`](ctx, null, p);
  assert.deepEqual((await call("examples", {}, {})).result.examples.map((e) => e.id), sculptExamples().map((e) => e.id)); const box = (await call("example", {}, { id: "sliding-box" })).result.sculpt; assert.equal(box.pieces.length, 2); assert.equal(box.id, null); assert.equal((await call("example", {}, { id: "nope" })).error, "not_found"); assert.equal((await sculptExample("sliding-box")).sculpt.pieces.length, 2);
  for (const n of ["make", "change", "get", "list", "undo", "remove"]) for (const ctx of [{ db }, { db, actor: { userId: "anon" } }]) assert.equal((await call(n, ctx, { words: "x", id: "y" })).error, "auth_required", n);
  const me = { db, actor: { userId: "a" } }; assert.equal((await call("make", me, { words: "  " })).error, "words_required"); assert.equal((await call("change", me, { words: "x" })).error, "id_required"); assert.equal((await call("list", me, {})).result.sculpts.length, 0);
});

test("undo brings back what was still wrong with the older version", async () => {
  const db = fresh(), ball = { title: "Ball", stands: true, pieces: [{ name: "Ball", shape: { is: "box", size: [20, 20, 0.5], at: [0, 0, 0.25] } }] }, cube = { title: "Cube", pieces: [{ name: "Cube", shape: { is: "box", size: [20, 20, 20], at: [0, 0, 10] } }] };
  const says = (d) => async () => ({ ok: true, text: JSON.stringify(d) }), faults = () => listSculpts(db, { userId: "a" }).sculpts[0].faults;
  const s = startSculpt(db, { userId: "a", words: "a sheet", chat: says(ball) }); await s.done; const before = faults(); assert.ok(before > 0);
  await startSculpt(db, { userId: "a", id: s.id, words: "thicker", chat: says(cube) }).done; assert.equal(faults(), 0);
  undoSculpt(db, { userId: "a", id: s.id }); assert.equal(faults(), before);
});

test("the examples open without an account, from the no-login routes", async () => {
  const { default: express } = await import("express"), { default: demo } = await import("../routes/conkay-demo.js"), app = express(); app.use("/d", demo({})); const server = app.listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r));
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/d/sculpts${p}`); return { status: r.status, body: await r.json() }; };
  try {
    assert.deepEqual((await get("")).body.result.examples, sculptExamples()); const one = await get("/phone-stand"); assert.equal(one.status, 200); assert.ok(one.body.result.sculpt.pieces.length > 0); assert.equal(one.body.result.sculpt.id, null);
    assert.equal((await get("/nope")).status, 404);
  } finally { server.close(); }
});

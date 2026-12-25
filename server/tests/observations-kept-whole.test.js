// Every stored observation was cut at 200 characters, often mid-word (PR-B2).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";

const SENTENCE = "The oak samples list densities near 700 kg per cubic metre and the pine ones sit closer to 450, which is the usual gap. ";
const text = (chars) => { let s = ""; for (let i = 1; s.length < chars + SENTENCE.length; i++) s += SENTENCE.replace("700", String(700 + i)); return s; };
const T450 = "Four of these five timber notes agree on one thing: the wetter the board, the later it cracks. The oak panel was planed at eleven percent moisture and split within a week, while the green ash beside it held until spring. Only the pine sheet disagrees, and its author measured near a stove. Taken together they suggest that drying speed, not species, decides where a joint fails first, which would be easy to check by weighing one offcut every mornin.";
const T2000 = text(2000).slice(0, 2000);

let db, reply = "", brain, EmergentMinorAgent, runIdleBehavior;
const saved = { ...process.env };
before(async () => {
  brain = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ message: { role: "assistant", content: reply }, response: reply, done: true, done_reason: "stop" })); });
  });
  await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
  const url = `http://127.0.0.1:${brain.address().port}`;
  Object.assign(process.env, { BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_CONSCIOUS_URL: url, BRAIN_REPAIR_URL: url, CONCORD_BG_CRITIQUE_SAMPLE: "0", CONCORD_IDLE_WEIGHTS: "browse_lens:0,observe_substrate:1,dream:0,communicate:0" });
  ({ EmergentMinorAgent } = await import("../emergent/minor-agent.js"));
  ({ runIdleBehavior } = await import("../emergent/idle-behavior.js"));
  db = new Database(":memory:");
  await runMigrations(db);
  db.pragma("foreign_keys = OFF");
  const { configureAiAllowance } = await import("../lib/ai-allowance.js");
  configureAiAllowance({ db });
});
after(() => { brain.close(); brain.closeAllConnections(); db.close(); process.env = saved; });

const stored = (finalText) => {
  db.exec("DELETE FROM emergent_observations");
  new EmergentMinorAgent("e1", db, null)._recordObservation({ id: "t1", task_type: "synthesis" }, { finalText });
  return db.prepare("SELECT observation FROM emergent_observations").get().observation.replace("[synthesis] ", "");
};

test("a 450-character observation is stored in full", () => {
  assert.equal(T450.length, 450);
  assert.equal(stored(T450), T450);
});

test("a 2,000-character observation ends at a sentence", () => {
  const kept = stored(T2000);
  assert.ok(kept.length > 1000 && kept.length <= 1200, `${kept.length}`);
  assert.ok(kept.endsWith("which is the usual gap."));
  assert.ok(T2000.startsWith(kept));
});

test("with no sentence end to use it stops between words, and says so", () => {
  const kept = stored("grain ".repeat(400));
  assert.ok(kept.endsWith("grain…"));
  assert.ok(kept.length <= 1200);
  const dots = stored(`version 3.14 of the ${"part ".repeat(400)}`);
  assert.ok(dots.endsWith("part…"), "a decimal point is not a sentence end");
});

test("an idle observation reaches the feed whole", async () => {
  const add = db.prepare("INSERT INTO dtus (id, title, body_json, tags_json, owner_user_id) VALUES (?, ?, '{}', '[]', 'u')");
  if (!db.pragma("table_info(dtus)").some((c) => c.name === "content")) db.exec("ALTER TABLE dtus ADD COLUMN content TEXT");
  for (let i = 0; i < 8; i++) add.run(`d${i}`, `Timber sample ${i}`);
  reply = T450;
  const r = await runIdleBehavior({ id: "e_idle", given_name: "Vesper" }, db, null);
  assert.equal(r.observation, T450, JSON.stringify(r));
});

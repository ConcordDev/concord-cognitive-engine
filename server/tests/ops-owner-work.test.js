// The owner hands their agent small jobs by text: a draft to write, or a sum to work out. They go
// through the real Telegram webhook with a scripted model (tests/lib/ops-desk-harness.js).
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readWork } from "../lib/ops-owner-work.js";
import { openDesk } from "./lib/ops-desk-harness.js";

const BO = 701, ANA = 801;

describe("work the owner hands over", () => {
  let d, shop, n = 0;
  before(async () => { d = await openDesk({ env: { OPS_OWNER_JOBS_PER_DAY: "3" } }); });
  after(() => { delete process.env.OPS_OWNER_JOBS_PER_DAY; return d.close(); });
  const own = async (text) => (await d.send(BO + n, text, { name: "Bo" })).replies.join("\n---\n");
  const jobs = () => d.db.prepare("SELECT payload_json FROM ops_owner_asks WHERE business_id = ? AND kind = 'work' ORDER BY rowid").all(shop.business_id).map((r) => JSON.parse(r.payload_json));
  const prompts = () => d.model.seen.map((m) => m.map((x) => x.content).join("\n"));

  beforeEach(async () => {
    n += 1000; d.model.on = true; d.model.reply = () => "ESCALATE"; d.ops._resetOpsRateLimits();
    shop = await d.shop({ owner: BO + n, facts: ["A full detail is $180."] });
    while (!d.texts(BO + n).length) await new Promise((r) => { setTimeout(r, 5); });
    d.model.seen.length = 0;
  });

  it("knows a job from a question or an order", () => {
    for (const s of ["write an Instagram post about our Friday special", "Draft a thank you email to a customer", "can you come up with 5 slogans", "please make me a flyer for spring", "I need a job posting for a part-time washer", "give me ideas for a slow Tuesday"]) assert.equal(readWork(s), "write", s);
    for (const s of ["what should I charge: 3 hours at $65, parts $140 plus 20%", "work out 15% of 2400", "can you figure out my profit if I sell 40 at $12 and they cost $7"]) assert.equal(readWork(s), "figure", s);
    for (const s of ["what should I charge", "who is waiting", "close 4", "give me the messages from today", "can you make me 5 appointments", "we're closed Monday", "book Ana at 3pm", "how much did I make this week", "the full detail is $200 now", "tell Ana the post is fine"]) assert.equal(readWork(s), null, s);
  });

  it("writes a draft from the shop's facts, shown only to the owner and marked as not sent", async () => {
    d.model.reply = () => "Your car deserves a fresh start. A full detail is $180 at Shine Detailing.";
    const before = d.calls.length;
    const out = await own("write an Instagram post about our full detail");
    assert.match(out, /^Here's a draft\. I haven't sent or posted it:\n\nYour car deserves/);
    assert.match(prompts()[0], /A full detail is \$180/);
    assert.match(prompts()[0], /You do small jobs for the owner/);
    assert.ok(d.calls.slice(before).every((c) => String(c.chat_id) === String(BO + n)));
  });

  it("changes the last draft when asked, and only for a while", async () => {
    d.model.reply = () => "Come see us for a full detail, $180, done with care.";
    await own("write a post about our full detail");
    d.model.reply = () => "Full detail, $180.";
    assert.match(await own("shorter"), /Full detail, \$180\./);
    assert.match(prompts().at(-1), /WHICH THEY WANT CHANGED\nCome see us/);
    assert.match(prompts().at(-1), /Change it like this: shorter/);
    d.later(31 * 60);
    const asked = jobs().length;
    await own("shorter");
    assert.equal(jobs().length, asked);
    d.clock.offset = 0;
  });

  it("holds back a price, phone number or link nobody gave, and doesn't count the try", async () => {
    for (const bad of ["Full detail now only $99!", "Call us at 212-555-0188 today.", "Book at https://shine-deals.test/now"]) {
      d.model.reply = () => bad;
      const out = await own("write a post about our full detail");
      assert.match(out, /couldn't come up with one I'd trust/, bad);
      assert.ok(!out.includes(bad));
    }
    assert.equal(jobs().length, 0);
  });

  it("may use a number and link the owner put in the job", async () => {
    d.model.reply = () => "20% off this Friday. Call 212-555-0188 or see https://shine.test/friday.";
    assert.match(await own("write a post: 20% off this Friday, call 212-555-0188, link https://shine.test/friday"), /20% off this Friday\. Call/);
  });

  it("stops at the day's limit, and starts again the next day", async () => {
    d.model.reply = () => "A clean car feels new.";
    for (let i = 0; i < 3; i++) assert.match(await own("write a slogan"), /Here's a draft/);
    const seen = d.model.seen.length;
    assert.match(await own("write a slogan"), /3 jobs in a day/);
    assert.equal(d.model.seen.length, seen);
    d.later(86401);
    assert.match(await own("write a slogan"), /Here's a draft/);
    d.clock.offset = 0;
  });

  it("says so when the month's allowance is used up, without asking the AI", async () => {
    d.db.prepare("INSERT INTO ops_ai_caps (business_id, micros, set_by, set_at) VALUES (?, 0, 'x', 1)").run(shop.business_id);
    assert.match(await own("write a slogan"), /used up this month's allowance/);
    assert.equal(d.model.seen.length, 0);
    assert.equal(jobs().length, 0);
  });

  it("says it can't when the AI is down", async () => {
    d.model.on = false;
    assert.match(await own("write a slogan"), /couldn't come up with one|can't write/);
    assert.equal(jobs().length, 0);
  });

  it("does none of this for a customer", async () => {
    await shop.enter(ANA + n);
    d.model.reply = () => "ESCALATE";
    await d.send(ANA + n, "write an Instagram post about our full detail");
    assert.equal(jobs().length, 0);
    assert.ok(prompts().every((p) => !p.includes("You do small jobs for the owner")));
  });
});

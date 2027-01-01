// server/lib/conkay/sculpt/design.js
//
// Words → a design → solids → what's wrong with them → a better design, a few
// times at most. What comes back is the best one made, with any fault still in
// it named. The model only ever writes data; shapes.js decides what it means.

import { SCULPT_SYSTEM } from "../../prompt-registry.js";
import { looksTruncated, classifyPlannerFailure } from "../build/planner.js";
import { readDesign } from "./make.js";
import { makeInWorker } from "./queue.js";

/** How many designs may be made, and how many answers asked for: one that can't be read costs an answer, not a try. */
export const ROUNDS = 4, ANSWERS = 7;
/** A model that thinks first needs minutes for one answer: cut off at three, most designs never arrived. */
export const CHAT_MS = 600_000;
const lines = (list) => list.map((f) => `- ${f}`).join("\n");

/** Brackets that close something that isn't open are left out, and commas before a close: the commonest slips in a long answer. */
function mended(s) {
  const open = []; let out = "", quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) { out += c; if (c === "\\") { i += 1; out += s[i] ?? ""; } else if (c === '"') { quoted = false; } continue; }
    if (c === '"') { quoted = true; } else if (c === "{" || c === "[") { open.push(c === "{" ? "}" : "]"); } else if (c === "}" || c === "]") { if (open.at(-1) !== c) { continue; } open.pop(); out = out.replace(/,\s*$/, ""); }
    out += c;
  }
  return out;
}

/** The design in an answer, or what to tell the model about why it couldn't be read. */
export function readAnswer(text) {
  const all = String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, ""), from = all.indexOf("{"); if (from < 0) { return { raw: null, why: "the answer wasn't a JSON design" }; }
  const s = all.slice(from, all.lastIndexOf("}") + 1); let slip = NaN;
  for (const t of [s, mended(s)]) { try { return { raw: JSON.parse(t), why: "" }; } catch (e) { if (Number.isNaN(slip)) { slip = Number(/position (\d+)/.exec(e.message)?.[1]); } } }
  // An answer that was finished ends by closing something; one that ran out of room stops anywhere.
  if (looksTruncated(all) && !/[}\]]\s*(```)?\s*$/.test(all)) { return { raw: null, why: "the answer was cut off before the end: make the design smaller" }; }
  return { raw: null, why: `the JSON is broken${Number.isFinite(slip) ? ` just after: ${s.slice(Math.max(0, slip - 60), slip)}` : ""}` };
}

async function ask(chat, messages, ms) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(() => chat(messages)), new Promise((r) => { timer = setTimeout(() => r({ ok: false, plannerTimeout: true, error: "timed out" }), ms); timer.unref?.(); })]);
  } catch (e) { return { ok: false, error: e?.message || String(e) }; } finally { clearTimeout(timer); }
}

/** The model's failure in words that fit a shape, not a solver build. */
function stopped(r) {
  const why = classifyPlannerFailure(r);
  if (why.code === "planner_budget" && r?.message) return { ok: false, error: why.code, message: String(r.message) };
  return { ok: false, error: why.code, message: why.code === "planner_timeout" ? "Designing it took too long, so nothing was made. Try again, or ask for something simpler."
    : why.code === "planner_budget" ? "There's no AI left to design with right now. Try again once your limit resets." : "ConKay can't reach its language model right now, so nothing was made. Try again in a minute." };
}

/**
 * @param {{ words: string, previous?: object|null, chat: Function, make?: Function, onStep?: (s: string) => void, rounds?: number }} o
 * @returns {Promise<{ ok: true, design: object, made: object, rounds: number } | { ok: false, error: string, message: string }>}
 */
export async function designFromWords({ words, previous = null, chat, make = makeInWorker, onStep = () => {}, rounds = ROUNDS }) {
  const talk = [{ role: "system", content: SCULPT_SYSTEM }, { role: "user", content: previous ? `This is the design now:\n${JSON.stringify(previous)}\n\nChange it: ${words}` : `Make: ${words}` }];
  let best = null, last = null, shown = null;
  for (let round = 1, tried = 0; round <= ANSWERS && tried < rounds; round += 1) {
    onStep(round === 1 ? (previous ? "Working out the change" : "Designing it") : shown ? "Looking over what it made" : "Putting right what the checks found");
    const r = await ask(chat, talk, CHAT_MS);
    if (!r?.ok) { last = stopped(r); break; }
    const { raw, why } = readAnswer(r.text);
    if (shown && raw?.good === true) { break; }
    if (raw && typeof raw.refuse === "string") return { ok: false, error: "refused", message: raw.refuse.slice(0, 300) };
    const read = raw ? readDesign(raw) : { ok: false, errors: [why] };
    let wrong;
    if (!read.ok) { wrong = read.errors; last ??= { ok: false, error: "no_design", message: "ConKay couldn't turn that into a shape. Try describing it more simply, or one part at a time." }; } else {
      onStep("Making it solid and checking it");
      const made = await make(read.design); tried += 1;
      // Fewest faults wins. Once one passes, a later one that also passes is the looked-over version of it.
      if (made.ok && (!best || made.faults.length < best.made.faults.length || (!made.faults.length && shown))) { best = { design: read.design, made, round }; }
      if (!made.ok && made.error === "busy") { last = made; break; }
      if (made.ok && !made.faults.length) {
        if (shown || tried >= rounds) { break; }
        shown = raw;
        talk.splice(2, talk.length, { role: "assistant", content: JSON.stringify(raw) }, { role: "user", content: `It passes the checks. This is what it came out as:\n${made.look}\n\nLook at it as the person who asked for "${words}" would. Is anything missing, solid that should be hollow, closed that should be open, the wrong size or weight for the real thing, or too plain? If it is right, answer {"good": true}. If not, answer with the whole design again, put right.` });
        continue;
      }
      wrong = made.ok || made.faults?.length ? made.faults : [made.message]; if (!made.ok) { last = { ok: false, error: made.error || "make_failed", message: made.message || "ConKay's design couldn't be made solid. Try describing it more simply." }; }
      if (made.look) { wrong = [...wrong, `this is what it came out as, which may show why:\n${made.look}`]; }
    }
    // Only the latest attempt goes back, so a long design isn't paid for three times over.
    talk.splice(2, talk.length, { role: "assistant", content: raw ? JSON.stringify(raw) : String(r.text || "").slice(0, 4000) }, { role: "user", content: `These are wrong:\n${lines(wrong)}\n\nFix them and answer with the whole design again.` });
  }
  if (!best) return last || { ok: false, error: "no_design", message: "ConKay couldn't turn that into a shape. Try describing it more simply." };
  return { ok: true, design: best.design, made: best.made, rounds: best.round };
}

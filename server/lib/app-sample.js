// server/lib/app-sample.js
//
// A made-up version of an app that anyone can work, signed in or not.
//
// It runs the app's real actions on a store that lives for one call: fill it, replay
// the caller's own steps in order, return the board. Ids are counted, not random, so
// the same steps always land on the same records. Nothing is saved, and no account's
// records can be reached.
const MAX_STEPS = 60;
const MAX_STEP_CHARS = 6000;
export const plusDays = (day, n) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/**
 *   domain, name, board   "travel", "trunk-sample", "trunk-board"
 *   register(put, uid)    registers the app's actions on a fresh store
 *   fill(must, today)     puts the made-up records in
 *   allowed               the actions a visitor may take
 *   refuse(action, input) true for an allowed action used in a way that needs an account
 */
export function registerAppSample(registerLensAction, { domain, name, board, register, fill, allowed, refuse = () => false, view = [], what }) {
  registerLensAction(domain, name, async (_ctx, _a, params = {}) => {
    const utc = new Date().toISOString().slice(0, 10), today = [-1, 0, 1].map((n) => plusDays(utc, n)).includes(params.today) ? params.today : utc;
    const steps = Array.isArray(params.steps) ? params.steps : [];
    if (steps.length > MAX_STEPS) return { ok: false, error: "That is as far as the sample goes. Make a free account to keep working, or start the sample again." };
    const run = new Map(); let n = 0;
    register((_d, action, handler) => run.set(action, handler), (p) => `${p}_s${++n}`);
    const ctx = { actor: { userId: "sample" } }, call = async (action, input = {}) => run.get(action)(ctx, null, { ...input, today, tz: params.tz });
    await fill(async (action, input) => { const r = await call(action, input); if (!r?.ok) throw new Error(`${name}: ${action}: ${r?.error}`); return r.result; }, today);
    let result = null;
    for (const step of steps) {
      const input = step?.input && typeof step.input === "object" && !Array.isArray(step.input) ? step.input : {};
      if (!allowed.has(step?.action) || refuse(step.action, input)) return { ok: false, error: `This is a sample. Make a free account to do that with your own ${what}.` };
      if (JSON.stringify(input).length > MAX_STEP_CHARS) return { ok: false, error: "That is too long for the sample." };
      const r = await call(step.action, input); if (!r?.ok) return { ok: false, error: r?.error || "The sample could not do that." };
      result = r.result;
    }
    const shown = await call(board, Object.fromEntries(view.map((k) => [k, params[k]])));
    return { ok: true, result: { board: shown.result, result, stepsLeft: MAX_STEPS - steps.length } };
  }, { guestRead: true });
}

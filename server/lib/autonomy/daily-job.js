// server/lib/autonomy/daily-job.js
//
// When a budgeted autonomous job may run. CONCORD_AI_INTENSITY decides:
//   idle (default)  only when somebody asks for it (`triggered`)
//   low, normal     also by itself, a fixed number of times a day
//   off             never
// A job keeps its own record of when it last tried, in the database, so a
// restart does not earn it another go. A failed try counts as a try.

const DAY = 86_400_000;
const running = new Set(); // job names, a handful fixed in code

export function autonomyLevel(env = process.env) {
  const v = String(env.CONCORD_AI_INTENSITY || "").trim().toLowerCase();
  if (["off", "0", "false", "none"].includes(v)) return "off";
  return v === "low" || v === "normal" ? v : "idle"; // unset or a typo must not mean full pace
}

// The background pace (lib/background-ai.js) refuses unattended model calls
// unless they say they are a daily job. Without that module nothing refuses them.
const pace = import("../background-ai.js").catch(() => null);

/**
 * @param {object} job
 * @param {string} job.name
 * @param {() => number} job.lastTryAt  ms, 0 for never
 * @param {() => Promise<object>} job.work
 * @param {number} [job.perDay]
 * @param {boolean} [job.triggered]  somebody asked for it now
 */
export async function runDailyJob({ name, lastTryAt, work, perDay = 1, triggered = false, now = Date.now() }) {
  const level = autonomyLevel();
  if (level === "off") return { ok: true, skipped: "off" };
  if (!triggered && level === "idle") return { ok: true, skipped: "idle" };
  if (!triggered && now - lastTryAt() < DAY / perDay) return { ok: true, skipped: "daily_cap" };
  if (running.has(name)) return { ok: true, skipped: "already_running" };
  running.add(name);
  try {
    const bg = await pace;
    return await (bg?.runAsBackground ? bg.runAsBackground(name, work, { job: true, demand: triggered }) : work());
  } finally { running.delete(name); }
}

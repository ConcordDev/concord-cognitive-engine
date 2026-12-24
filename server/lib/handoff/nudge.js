// server/lib/handoff/nudge.js
//
// The one thing about a person's own work worth reaching out about: two
// records that stopped agreeing, a job whose day has gone by, or finished work
// nobody billed. Read from their records, so it is never made up. Each piece
// of work is brought up at most once a week, and not at all while the last
// talk left them unhappy (emergent/initiative-cycle.js).

import { threadsInMotion, broughtUp, markBroughtUp } from "./engine.js";
import { LIVE_JOB } from "./passports.js";
import { rows, wallText } from "./read.js";

const AGAIN_MS = 7 * 86_400_000, DAY_MS = 86_400_000;
const LOW = -0.3;

/** @returns {{ message: string, ref: string, noted: () => void } | null} */
export function pendingWork(db, userId, { valence = 0, now = Date.now() } = {}) {
  if (valence < LOW) return null;
  const { threads } = threadsInMotion({ db, actor: { userId, via: "agent" } }, userId, { limit: 30 }).result;
  const due = [
    ...threads.filter((t) => t.disagrees).map((t) => [t.ref, `Something doesn't match on "${t.title}". ${t.says} Want to sort it out?`]),
    ...rows("tradesLens", "jobs", userId).flatMap((j) => {
      // The job keeps its own wall clock, so a whole day has to pass before it's late in every zone.
      if (LIVE_JOB(j) && j.scheduledFor && Date.parse(`${j.scheduledFor.slice(0, 16)}:00Z`) < now - DAY_MS) return [[`trades.job:${j.id}`, `"${j.description}" was booked for ${wallText(j.scheduledFor)} and isn't marked done. Did it happen?`]];
      if (j.status === "completed" && Date.parse(j.completedAt || j.updatedAt) < now - DAY_MS) return [[`trades.job:${j.id}`, `"${j.description}" is finished and hasn't been billed yet. Want to bill it?`]];
      return [];
    }),
  ].find(([ref]) => !(now - Date.parse(broughtUp(userId, ref)) < AGAIN_MS));
  return due ? { ref: due[0], message: due[1], noted: () => markBroughtUp(userId, due[0], now) } : null;
}

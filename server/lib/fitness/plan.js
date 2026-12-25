// Builds a block of training days, and mends one when days get missed. Rules, not a model:
// the same answers always give the same plan, and each rule is named beside what it did.
export const plusDays = (day, n) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** Monday of the week a day is in. */
export const weekOf = (day) => plusDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const tenth = (n) => Math.round(n * 10) / 10, half = (n) => Math.round(n * 2) / 2;

export const AIMS = {
  strength: { name: "Get stronger", kind: "lift" }, muscle: { name: "Build muscle", kind: "lift" },
  "5k": { name: "Run a 5K", kind: "run", km: 5, long: 7, weeks: [4, 12] }, "10k": { name: "Run a 10K", kind: "run", km: 10, long: 12, weeks: [6, 14] }, half: { name: "Run a half marathon", kind: "run", km: 21.1, long: 18, weeks: [8, 18] },
};

/**
 * aim, days (0 = Monday), weeks, start day, longest run lately, and routines to rotate.
 * Long runs grow by a kilometre or a tenth a week, whichever is more, with an easier week every fourth, and ease off before the end.
 */
export function buildPlan({ aim, days, weeks, start, longest = 3, routines }) {
  const a = AIMS[aim], monday = weekOf(start), out = [], sorted = [...days].sort((x, y) => x - y), notes = [];
  const put = (w, d, s) => { const date = plusDays(monday, w * 7 + d); if (date >= start) out.push({ date, week: w + 1, ...s }); };
  if (a.kind === "lift") {
    let turn = 0; const reps = aim === "strength" ? [[5, 5], [4, 5], [3, 5]] : [[10, 12], [8, 10], [6, 8]];
    for (let w = 0; w < weeks; w++) {
      const easy = weeks > 4 && w % 4 === 3, [lo, hi] = reps[Math.min(2, Math.floor((w / weeks) * 3))];
      for (const d of sorted) { const r = routines[turn++ % routines.length]; put(w, d, { kind: "lift", title: r.name, routineId: r.id, lo, hi, easy, note: easy ? "Easier week: one set fewer on each lift." : `Main lifts at ${lo === hi ? lo : `${lo} to ${hi}`} reps.` }); }
    }
    notes.push(`Main lifts go from ${reps[0][0] === reps[0][1] ? reps[0][0] : reps[0].join(" to ")} reps down to ${reps[2].join(" to ")} as the weights go up.`); if (weeks > 4) notes.push("Every fourth week is easier, so the work has time to pay off.");
  } else {
    // The longest run sits on the last chosen day, which people usually leave open.
    let long = Math.max(2, Math.min(longest, a.long)), best = long; const taper = a.km > 15 ? 2 : 1;
    for (let w = 0; w < weeks; w++) {
      const left = weeks - 1 - w, easing = left < taper, easy = !easing && w % 4 === 3; if (w && !easy && !easing) long = best = Math.min(a.long, Math.max(best + 1, best * 1.1));
      const today = easing ? best * (taper === 2 && left === 1 ? 0.65 : 0.45) : easy ? best * 0.75 : long;
      sorted.forEach((d, i) => {
        const last = i === sorted.length - 1;
        if (last && left === 0) return put(w, d, { kind: "run", title: `Your ${aim === "half" ? "half marathon" : aim.toUpperCase()}`, km: a.km, type: "race", note: "This is the one. Start slower than feels right." });
        if (last) return put(w, d, { kind: "run", title: "Long run", km: half(today), type: "long", easy: easy || easing, note: "Slow enough to talk the whole way." });
        const quick = sorted.length >= 3 && i === 1 && !easy && !easing && w > 0;
        const hard = Math.min(20, 6 + w * 2), turns = Math.min(8, 3 + Math.floor(w / 2) + 1);
        return put(w, d, !quick ? { kind: "run", title: "Easy run", km: half(Math.max(2, today * 0.5)), type: "easy", easy: easy || easing, note: "Easier than you think it should be." }
          : w % 2 ? { kind: "run", title: "Steady hard middle", minutes: 20 + hard, type: "tempo", note: `Ten minutes easy, ${hard} at a pace you could just hold for an hour, ten easy.` }
            : { kind: "run", title: "Short and quick", minutes: 20 + turns * 4, type: "intervals", note: `Ten minutes easy, then ${turns} lots of 2 minutes quick and 2 easy, ten easy.` });
      });
    }
    notes.push("The long run grows by a kilometre a week, or a tenth once it's past ten. Every fourth week is shorter."); notes.push(`${taper === 1 ? "The last week eases" : "The last two weeks ease"} off so you start fresh.`);
    if (best < a.long * 0.85) notes.push(`${weeks} weeks gets your long run to ${tenth(best)} km. ${a.km > 15 ? "More weeks would make the day itself more comfortable." : "That's enough to cover the distance if you take it slowly."}`);
  }
  return { name: `${a.name}, ${weeks} weeks`, days: out, notes };
}

/** What to do about days that went by. `days` hold { id, date, state }. */
export function mendPlan(days, today, how) {
  const open = days.filter((d) => d.state === "ahead" || d.state === "today" || d.state === "missed").sort((a, b) => a.date.localeCompare(b.date)), missed = open.filter((d) => d.state === "missed");
  if (!missed.length) return null;
  if (how === "skip") return { moves: [], skip: missed.map((d) => d.id), why: `Let ${missed.length === 1 ? "the missed day" : `${missed.length} missed days`} go and carried on from here.` };
  // Whole weeks, so Tuesday's session stays on a Tuesday.
  const weeks = how === "week" ? 1 : Math.max(1, Math.ceil((Date.parse(today) - Date.parse(missed[0].date)) / (7 * 86_400_000)));
  return { moves: open.map((d) => ({ id: d.id, date: plusDays(d.date, weeks * 7) })), skip: [], why: `Moved everything not done yet ${weeks === 1 ? "a week" : `${weeks} weeks`} later, on the same weekdays, so you pick up where you stopped.` };
}

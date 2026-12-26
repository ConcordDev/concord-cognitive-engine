// server/lib/fair-share.js
//
// Fair turns between people when something scarce (a model slot, the compute
// machine) has a line. Whoever has used the least of it lately goes next, so
// one person running a loop can't crowd everyone else out.
//
// It only decides ORDER. Nothing is refused or slowed because of it: with no
// line, the heaviest user gets everything there is.
//
//   - Use is the time a person's calls take, plus one second a call so many
//     quick ones still count. Calls under way count too, or somebody could
//     start fifty before the first one is charged.
//   - Use fades by half every minute.
//   - After 30 seconds without a turn and with nothing running, the slate is
//     clean. That is also what keeps a heavy user from waiting for ever: after
//     30 seconds unserved they stand level with everyone, first come first served.
//
// People never see a score, and ids don't leave this module.

const BACKGROUND = "\u0000background"; // work nobody in particular asked for shares one turn

export function createFairShare({ halfLifeMs = 60_000, idleResetMs = 30_000, perCallMs = 1000, maxPeople = 5000, now = Date.now } = {}) {
  const people = new Map(); // id -> { used, at, running: Map<token, startedAt> }
  let outOfTurn = 0;
  const idOf = (person) => (person == null || person === "" ? BACKGROUND : String(person));

  /** Bring a record up to date; true when the slate is clean. */
  function settle(p, t) {
    if (!p.running.size && t - p.at >= idleResetMs) return true;
    p.used *= 0.5 ** (Math.max(0, t - p.at) / halfLifeMs);
    p.at = Math.max(p.at, t);
    return false;
  }

  /** Lately used, in milliseconds. 0 = a clean slate. Reading it changes nothing. */
  function score(person) {
    const p = people.get(idOf(person));
    if (!p) return 0;
    const t = now();
    if (!p.running.size && t - p.at >= idleResetMs) return 0;
    let s = p.used * 0.5 ** (Math.max(0, t - p.at) / halfLifeMs);
    for (const startedAt of p.running.values()) s += perCallMs + Math.max(0, t - startedAt);
    return s;
  }

  /** A person's call starts now; call the returned function once it ends. */
  function start(person) {
    const id = idOf(person), t = now();
    if (people.size >= maxPeople) for (const [k, v] of people) if (!v.running.size && t - v.at >= idleResetMs) people.delete(k);
    let p = people.get(id);
    if (!p || settle(p, t)) { p = { used: 0, at: t, running: new Map() }; people.set(id, p); }
    const token = Symbol("call");
    p.running.set(token, t);
    return () => {
      if (!p.running.delete(token)) return;
      const end = now();
      p.used = p.used * 0.5 ** (Math.max(0, end - p.at) / halfLifeMs) + perCallMs + Math.max(0, end - t);
      p.at = Math.max(p.at, end);
    };
  }

  /** Index of who goes next in a line kept in arrival order: least used first, then longest waiting. */
  function next(line, personOf = (x) => x.person) {
    let best = 0, bestScore = Infinity;
    const seen = new Map();
    for (let i = 0; i < line.length && bestScore > 0; i++) {
      const id = idOf(personOf(line[i]));
      if (seen.has(id)) continue; // their earlier place already spoke for them
      const s = score(id);
      seen.set(id, s);
      if (s < bestScore) { best = i; bestScore = s; }
    }
    if (best > 0) outOfTurn++;
    return best;
  }

  /** Index to give up when the line is too long: the newest place of whoever has used the most. */
  function last(line, personOf = (x) => x.person) {
    let worst = line.length - 1, worstScore = -1;
    const seen = new Set();
    for (let i = line.length - 1; i >= 0; i--) {
      const id = idOf(personOf(line[i]));
      if (seen.has(id)) continue;
      seen.add(id);
      const s = score(id);
      if (s > worstScore) { worst = i; worstScore = s; }
    }
    return worst;
  }

  /** Counts only, never who. */
  const snapshot = () => ({ people: people.size, running: [...people.values()].reduce((n, p) => n + p.running.size, 0), servedOutOfTurn: outOfTurn });

  return { start, score, next, last, snapshot };
}

/**
 * A door that lets `limit` calls through at once and holds the rest in a fair
 * line. run() throws an error with code "FAIR_GATE_WAIT" when a call has not
 * got through within maxWaitMs, or "FAIR_GATE_FULL" when the line is too long.
 */
export function createFairGate({ limit = 1, maxWaiting = 200, fair = createFairShare() } = {}) {
  const line = [];
  let through = 0;
  const problem = (code, waitedMs) => Object.assign(new Error(code), { code, waitedMs });

  function pump() {
    while (through < limit && line.length) line.splice(fair.next(line), 1)[0].go();
  }

  return {
    waiting: () => line.length,
    snapshot: () => ({ waiting: line.length, through, ...fair.snapshot() }),
    /** @param {(waitedMs: number) => Promise<any>} fn */
    async run(fn, { person = null, maxWaitMs = 120_000 } = {}) {
      const since = Date.now();
      if (line.length >= maxWaiting) throw problem("FAIR_GATE_FULL", 0);
      const done = await new Promise((resolve, reject) => {
        const place = { person, go: () => { clearTimeout(timer); through++; resolve(fair.start(person)); } };
        const timer = setTimeout(() => {
          const i = line.indexOf(place);
          if (i >= 0) { line.splice(i, 1); reject(problem("FAIR_GATE_WAIT", Date.now() - since)); }
        }, maxWaitMs);
        line.push(place);
        pump();
      });
      try { return await fn(Date.now() - since); } finally { through--; done(); pump(); }
    },
  };
}

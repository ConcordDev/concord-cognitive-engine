// server/lib/fitness/people.js
//
// The parts of the Platform with other people in them.
//
//   a coach's group   members join with a code and choose what the coach may see. They
//                     can change it or leave whenever they like. The coach gets totals,
//                     and one person at a time by searching for them, never a wall of names.
//   a club            totals only, from members who said yes, and none at all under three.
//                     Nobody is named, ranked or counted without having agreed.
//   a shared workout  a page anyone can open. It holds the workout and nothing about
//                     whoever made it, unless they put their name on it.
import { bad, listOf, many, readLifts, settingsOf, actView } from "./floor.js";
import { plusDays, weekOf } from "./plan.js";
import { clean, finished, isDay, r2, sessionView } from "./records.js";

const SHARES = { sessions: "When you train and how long", lifts: "Every lift, set and weight", runs: "Runs and rides: distance and time", body: "Body weight" };
const COUNTS = { sessions: "Sessions", kg: "Weight lifted", km: "Distance", minutes: "Minutes", climbM: "Climb" };
export const ENOUGH = 3;

export function registerPeople(floor, { body }) {
  const { on, done, uid, stamp, putDay, routineOf, code } = floor;
  const doneBy = (s, userId) => finished((s.workouts.get(userId) || []).map(sessionView)), actsBy = (s, userId) => (s.activities.get(userId) || []).map((a) => actView(a, false));
  const totals = (s, userId, from, to) => { const l = doneBy(s, userId).filter((x) => x.day >= from && x.day <= to), a = actsBy(s, userId).filter((x) => x.day >= from && x.day <= to), sum = (r, f) => r.reduce((n, x) => n + f(x), 0); return { sessions: l.length + a.length, kg: sum(l, (x) => x.kg), km: r2(sum(a, (x) => x.km)), minutes: Math.round(sum(l, (x) => x.minutes || 0) + sum(a, (x) => x.secs) / 60), climbM: sum(a, (x) => x.climbM) }; };
  const nameOf = (c, given) => clean(given, 60) || settingsOf(c.s, c.userId).name || clean(c.ctx?.actor?.displayName, 60);
  const freshCode = (map, key) => { let k; do k = code(); while ([...map.values()].some((x) => x[key] === k)); return k; };
  const asCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);

  // ── Coach ────────────────────────────────────────────────────────────
  const mineOf = (c, id) => { const g = c.s.coachGroups.get(String(id || "")); return g?.ownerId === c.userId ? g : null; };
  const inOf = (c, id) => { const g = c.s.coachGroups.get(String(id || "")), m = g?.members.find((x) => x.userId === c.userId); return m ? { g, m } : null; };
  const readShares = (raw) => Object.fromEntries(Object.keys(SHARES).map((k) => [k, !!raw?.[k]]));
  function groupTotals(c, g) {
    const from = plusDays(c.today, -6), open = g.members.filter((m) => m.shares.sessions), t = open.map((m) => totals(c.s, m.userId, from, c.today));
    return { members: g.members.length, sharing: open.length, trained: t.filter((x) => x.sessions).length, sessions: t.reduce((n, x) => n + x.sessions, 0), minutes: t.reduce((n, x) => n + x.minutes, 0) };
  }
  on("floor-group-save", (c, p) => {
    const g = p.id ? mineOf(c, p.id) : null; if (p.id && !g) return bad("That group was not found."); const name = clean(p.name ?? g?.name, 80), coach = clean(p.coach ?? g?.coach ?? nameOf(c), 60); if (!name) return bad("Name the group."); if (!coach) return bad("Add the name your members know you by.");
    if (g) { Object.assign(g, { name, coach }); if (p.newCode) g.code = freshCode(c.s.coachGroups, "code"); return done({ groupId: g.id, note: p.newCode ? "New code made. The old one stopped working." : "Saved." }); }
    if ([...c.s.coachGroups.values()].filter((x) => x.ownerId === c.userId).length >= 50) return bad("50 groups is the most you can run."); const row = { id: uid("group"), ownerId: c.userId, name, coach, code: freshCode(c.s.coachGroups, "code"), members: [], sent: [], createdAt: stamp() }; c.s.coachGroups.set(row.id, row); return done({ groupId: row.id, note: `${name} is ready. Give people the code ${row.code}.` });
  });
  on("floor-group-delete", (c, p) => { const g = mineOf(c, p.id); if (!g) return bad("That group was not found."); c.s.coachGroups.delete(g.id); return done({ note: `${g.name} deleted. Nobody's training was touched.` }); });
  on("floor-group-look", (c, p) => { const g = [...c.s.coachGroups.values()].find((x) => x.code === asCode(p.code)); if (!g) return bad("No group has that code. Check it with your coach."); return { ok: true, result: { group: { id: g.id, name: g.name, coach: g.coach }, shares: SHARES, in: g.members.some((m) => m.userId === c.userId) } }; });
  on("floor-group-join", (c, p) => {
    const g = [...c.s.coachGroups.values()].find((x) => x.code === asCode(p.code)); if (!g) return bad("No group has that code. Check it with your coach."); if (g.ownerId === c.userId) return bad("That's your own group."); if (g.members.some((m) => m.userId === c.userId)) return bad("You're already in this group."); if (g.members.length >= 500) return bad("This group is full.");
    const name = nameOf(c, p.name); if (!name) return bad("Add the name your coach knows you by."); g.members.push({ id: uid("member"), userId: c.userId, name, shares: readShares(p.shares), joinedAt: stamp() }); return done({ groupId: g.id, note: `You're in ${g.name}. ${g.coach} sees only what you switched on.` });
  });
  on("floor-group-shares-save", (c, p) => { const x = inOf(c, p.id); if (!x) return bad("You're not in that group."); x.m.shares = readShares(p.shares); return done({ note: Object.values(x.m.shares).some(Boolean) ? "Saved. Your coach sees only what's on." : "Everything is off. Your coach sees your name and nothing else." }); });
  on("floor-group-leave", (c, p) => { const x = inOf(c, p.id); if (!x) return bad("You're not in that group."); x.g.members = x.g.members.filter((m) => m !== x.m); for (const q of x.g.sent) { delete q.took?.[c.userId]; delete q.passed?.[c.userId]; } return done({ note: `You left ${x.g.name}. Your coach can't see anything of yours now.` }); });
  on("floor-group-find", (c, p) => {
    const g = mineOf(c, p.id); if (!g) return bad("That group was not found."); const q = clean(p.q, 60).toLowerCase(); if (q.length < 2) return bad("Type at least two letters of their name.");
    const hits = g.members.filter((m) => m.name.toLowerCase().includes(q)); return { ok: true, result: { people: hits.slice(0, 8).map((m) => ({ id: m.id, name: m.name })), more: Math.max(0, hits.length - 8) } };
  });
  on("floor-group-person", async (c, p) => {
    const g = mineOf(c, p.id), m = g?.members.find((x) => x.id === p.memberId); if (!m) return bad("That person isn't in this group."); const from = plusDays(c.today, -27), l = doneBy(c.s, m.userId).filter((x) => x.day >= from), a = actsBy(c.s, m.userId).filter((x) => x.day >= from), see = m.shares;
    return { ok: true, result: { person: {
      id: m.id, name: m.name, joined: m.joinedAt.slice(0, 10), shares: see,
      weeks: see.sessions ? [3, 2, 1, 0].map((n) => { const w = plusDays(weekOf(c.today), -7 * n); return { from: w, ...totals(c.s, m.userId, w, plusDays(w, 6)) }; }).map(({ from: f, sessions, minutes }) => ({ from: f, sessions, minutes })) : null,
      sessions: see.lifts ? l.map((x) => ({ id: x.id, name: x.name, day: x.day, minutes: x.minutes, note: x.note, effort: x.effort, lifts: x.lifts.map((q) => ({ name: q.name, mode: q.mode, pain: q.pain, sets: q.sets })) })) : null,
      activities: see.runs ? a.map(({ id, kind, name, day, km, secs, pace }) => ({ id, kind, name, day, km, secs, pace })) : null,
      weight: see.body ? (await body.list(c.ctx, m.userId)).filter((r) => r.kind === "weight" && r.day >= from).map((r) => ({ day: r.day, kg: r.value })) : null,
      sent: g.sent.filter((q) => q.to === "all" || q.to.includes(m.id)).slice(-20).map((q) => ({ id: q.id, title: q.title, date: q.date, state: stateOf(c.s, q, m) })),
    } } };
  });
  function stateOf(s, q, m) { const dayId = q.took?.[m.userId]; if (q.passed?.[m.userId]) return "passed"; if (!dayId) return "waiting"; const d = (s.trainingPlans.get(m.userId) || []).flatMap((p) => p.sessions || []).find((x) => x.id === dayId); return d?.doneId && m.shares.sessions ? "done" : "taken"; }
  on("floor-group-remove", (c, p) => { const g = mineOf(c, p.id), m = g?.members.find((x) => x.id === p.memberId); if (!m) return bad("That person isn't in this group."); g.members = g.members.filter((x) => x !== m); return done({ note: `${m.name} is out of ${g.name}. Their training is still theirs.` }); });
  on("floor-group-send", (c, p) => {
    const g = mineOf(c, p.id); if (!g) return bad("That group was not found."); if (!g.members.length) return bad("Nobody has joined yet."); if (!isDay(p.date) || p.date < c.today) return bad("Choose today or later."); const to = p.memberId ? [p.memberId] : "all"; if (p.memberId && !g.members.some((m) => m.id === p.memberId)) return bad("That person isn't in this group.");
    const r = p.routineId ? routineOf(c, p.routineId) : null; if (p.routineId && !r) return bad("That workout was not found."); const title = clean(p.title || r?.name, 120), note = clean(p.note, 500) || null, km = Number(p.km) > 0 && Number(p.km) < 500 ? r2(Number(p.km)) : null; if (!title) return bad("Choose a workout, or say what they should do."); if (g.sent.length >= 500) g.sent.shift();
    g.sent.push({ id: uid("sent"), title, kind: r ? "lift" : "run", lifts: r?.lifts || null, km, note, date: p.date, to, at: stamp(), took: {} }); return done({ note: `${title} is waiting for ${to === "all" ? many(g.members.length, "person", "people") : g.members.find((m) => m.id === p.memberId).name}. They choose whether to add it.` });
  });
  on("floor-group-answer", (c, p) => {
    const x = inOf(c, p.id), q = x?.g.sent.find((s) => s.id === p.sentId && (s.to === "all" || s.to.includes(x.m.id))); if (!q) return bad("That was not found."); if (q.took?.[c.userId]) return bad("It's already in your plan."); if (!p.take) { (q.passed ||= {})[c.userId] = true; return done({ note: "Passed on it." }); }
    const date = isDay(p.date) && p.date >= c.today ? p.date : q.date < c.today ? c.today : q.date, d = putDay(c, { date, kind: q.kind, title: q.title, note: q.note, km: q.km, lifts: q.lifts, from: x.g.coach }); (q.took ||= {})[c.userId] = d.id; delete q.passed?.[c.userId]; return done({ planDayId: d.id, note: `${q.title} is in your plan.` });
  });

  // ── Club ─────────────────────────────────────────────────────────────
  /** Totals for a club, or null when too few have said yes for a total to hide anyone. */
  function clubTotals(c, k, from, to) { const yes = (k.sharing || []).filter((id) => k.members.includes(id)); if (yes.length < ENOUGH) return null; const all = yes.map((id) => totals(c.s, id, from, to)); return Object.fromEntries(Object.keys(COUNTS).map((m) => [m, r2(all.reduce((n, x) => n + x[m], 0))])); }
  const inClub = (c, id) => { const k = c.s.clubs.get(String(id || "")); return k?.members.includes(c.userId) ? k : null; }, ownClub = (c, id) => { const k = c.s.clubs.get(String(id || "")); return k?.ownerUserId === c.userId ? k : null; };
  function clubView(c, k) {
    const sharing = (k.sharing || []).filter((id) => k.members.includes(id)), week = weekOf(c.today);
    return { id: k.id, name: k.name, about: k.description || null, open: k.open !== false, code: k.ownerUserId === c.userId || k.open !== false ? k.code || null : null, mine: k.ownerUserId === c.userId, members: k.members.length, sharing: sharing.length, me: sharing.includes(c.userId), week: clubTotals(c, k, week, c.today), short: Math.max(0, ENOUGH - sharing.length),
      goals: (k.goals || []).map((g) => ({ ...g, value: clubTotals(c, k, g.from, g.to < c.today ? g.to : c.today)?.[g.metric] ?? null })) };
  }
  on("floor-club-save", (c, p) => {
    const k = p.id ? ownClub(c, p.id) : null; if (p.id && !k) return bad("Only the person who made the club can change it."); const name = clean(p.name ?? k?.name, 80); if (!name) return bad("Name the club."); const about = clean(p.about ?? k?.description, 400) || null, open = p.open === undefined ? k?.open !== false && !!k : !!p.open;
    if (k) { Object.assign(k, { name, description: about, open }); k.code ||= freshCode(c.s.clubs, "code"); return done({ clubId: k.id, note: "Saved." }); }
    const row = { id: uid("club"), name, ownerUserId: c.userId, sport: "workout", description: about, members: [c.userId], sharing: [], goals: [], open, code: freshCode(c.s.clubs, "code"), createdAt: stamp() }; c.s.clubs.set(row.id, row); return done({ clubId: row.id, note: `${name} is ready. ${open ? "Anyone can find it." : `People join with the code ${row.code}.`}` });
  });
  on("floor-club-browse", (c, p) => { const q = clean(p.q, 60).toLowerCase(); return { ok: true, result: { clubs: [...c.s.clubs.values()].filter((k) => k.open !== false && !k.members.includes(c.userId) && (!q || k.name.toLowerCase().includes(q))).slice(0, 30).map((k) => ({ id: k.id, name: k.name, about: k.description || null, members: k.members.length })) } }; });
  on("floor-club-join", (c, p) => { const k = p.id ? c.s.clubs.get(String(p.id)) : [...c.s.clubs.values()].find((x) => x.code && x.code === asCode(p.code)); if (!k || (p.id && k.open === false)) return bad(p.id ? "That club was not found." : "No club has that code."); if (k.members.includes(c.userId)) return bad("You're already in it."); k.members.push(c.userId); return done({ clubId: k.id, note: `You're in ${k.name}. Your training isn't counted until you say so.` }); });
  on("floor-club-leave", (c, p) => { const k = inClub(c, p.id); if (!k) return bad("You're not in that club."); k.members = k.members.filter((x) => x !== c.userId); k.sharing = (k.sharing || []).filter((x) => x !== c.userId); if (!k.members.length) c.s.clubs.delete(k.id); else if (k.ownerUserId === c.userId) k.ownerUserId = k.members[0]; return done({ note: `You left ${k.name}.` }); });
  on("floor-club-delete", (c, p) => { const k = ownClub(c, p.id); if (!k) return bad("Only the person who made the club can delete it."); c.s.clubs.delete(k.id); return done({ note: `${k.name} deleted.` }); });
  on("floor-club-count-set", (c, p) => { const k = inClub(c, p.id); if (!k) return bad("You're not in that club."); k.sharing = (k.sharing || []).filter((x) => x !== c.userId); if (p.on) k.sharing.push(c.userId); return done({ note: p.on ? "Counted in. Only totals, never your name." : "Taken out of the totals." }); });
  on("floor-club-goal-save", (c, p) => { const k = ownClub(c, p.id); if (!k) return bad("Only the person who made the club can set a target."); if (!COUNTS[p.metric]) return bad("What are you counting?"); const target = Number(p.target); if (!(target > 0) || target > 1e9) return bad("What are you aiming for?"); const from = isDay(p.from) ? p.from : c.today; if (!isDay(p.to) || p.to <= from) return bad("When should you get there by?"); (k.goals ||= []).push({ id: uid("goal"), metric: p.metric, target, from, to: p.to, name: clean(p.name, 80) || null }); return done({ note: "Target set for the club." }); });
  on("floor-club-goal-delete", (c, p) => { const k = ownClub(c, p.id), i = k?.goals?.findIndex((g) => g.id === p.goalId) ?? -1; if (i < 0) return bad("That target was not found."); k.goals.splice(i, 1); return done({ note: "Target removed." }); });

  // ── A workout anyone can open ────────────────────────────────────────
  on("floor-share", (c, p) => {
    const r = (c.s.routines.get(c.userId) || []).find((x) => x.id === p.routineId); if (!r) return bad("Save the workout first, then share it."); const was = [...c.s.sharedWorkouts].find(([, x]) => x.userId === c.userId && x.routineId === r.id);
    if (p.stop) { if (!was) return bad("That workout isn't shared."); c.s.sharedWorkouts.delete(was[0]); return done({ note: "The link has stopped working." }); }
    const slug = was?.[0] || `${clean(r.name, 40).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workout"}-${code(5).toLowerCase()}`;
    c.s.sharedWorkouts.set(slug, { userId: c.userId, routineId: r.id, by: clean(p.by, 60) || null, copy: { name: r.name, about: r.about, lifts: r.lifts }, at: stamp() }); return done({ link: `/w/${slug}`, note: was ? "The page is up to date." : "Anyone with the link can open this workout." });
  });
  on("floor-workout-page", (c, p) => { const x = c.s.sharedWorkouts.get(String(p.slug || "")); return x ? { ok: true, result: { workout: { slug: String(p.slug), by: x.by, at: x.at, ...x.copy } } } : bad("That workout isn't shared any more."); }, { guestRead: true });
  on("floor-routine-take", (c, p) => {
    const x = c.s.sharedWorkouts.get(String(p.slug || "")); if (!x) return bad("That workout isn't shared any more."); const list = listOf(c.s.routines, c.userId), had = list.find((r) => r.takenFrom === p.slug); if (had) return { ok: true, result: { routine: had, note: "You already have this one." } };
    const read = readLifts(x.copy.lifts); if (!read.ok) return read; const r = { id: uid("rout"), name: x.copy.name, about: x.copy.about, lifts: read.lifts, by: x.by, takenFrom: String(p.slug), createdAt: stamp() }; list.push(r); return done({ routine: r, note: `${r.name} is in your workouts.` });
  });

  floor.setPeople((c) => ({
    shared: Object.fromEntries([...c.s.sharedWorkouts].filter(([, x]) => x.userId === c.userId).map(([slug, x]) => [x.routineId, { link: `/w/${slug}`, by: x.by, stale: JSON.stringify(x.copy) !== JSON.stringify((({ name, about, lifts }) => ({ name, about, lifts }))((c.s.routines.get(c.userId) || []).find((r) => r.id === x.routineId) || {})) }])),
    coaching: { shares: SHARES, mine: [...c.s.coachGroups.values()].filter((g) => g.ownerId === c.userId).map((g) => ({ id: g.id, name: g.name, coach: g.coach, code: g.code, ...groupTotals(c, g), sent: g.sent.slice(-12).reverse().map((q) => { const to = g.members.filter((m) => q.to === "all" || q.to.includes(m.id)), st = to.map((m) => stateOf(c.s, q, m)); return { id: q.id, title: q.title, date: q.date, to: to.length, taken: st.filter((x) => x === "taken" || x === "done").length, done: st.filter((x) => x === "done").length }; }) })),
      with: [...c.s.coachGroups.values()].flatMap((g) => { const m = g.members.find((x) => x.userId === c.userId); return m ? [{ id: g.id, name: g.name, coach: g.coach, as: m.name, shares: m.shares, sent: g.sent.filter((q) => (q.to === "all" || q.to.includes(m.id)) && !q.took?.[c.userId] && !q.passed?.[c.userId] && q.date >= plusDays(c.today, -14)).map((q) => ({ id: q.id, title: q.title, date: q.date, note: q.note, km: q.km, lifts: q.lifts?.length || 0 })) }] : []; }) },
    clubs: { counts: COUNTS, enough: ENOUGH, mine: [...c.s.clubs.values()].filter((k) => k.members.includes(c.userId)).map((k) => clubView(c, k)) },
  }));
}

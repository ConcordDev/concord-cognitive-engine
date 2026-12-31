// server/domains/productivity.js
// Domain actions for the productivity lens — Todoist + Things shape.
// 4 macros over task / project / focus / daily summary.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { lookupUserIdentity, resolveUserByHandle } from "../lib/user-identity.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerProductivityActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * taskCreate — append a task to the artifact tasks list.
   *   params.title, params.project?, params.priority? (1-4), params.dueDate?
   */
  registerLensAction("productivity", "taskCreate", (ctx, artifact, params = {}) => {
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "invalid_input", field: "title", reason: "title required" };
    const s = getProdState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const projectName = params.project ? String(params.project).trim() : "";
    let projectId = null;
    if (projectName && projectName.toLowerCase() !== "inbox") {
      const existing = (s.projects.get(userId) || []).find((p) => p.name.toLowerCase() === projectName.toLowerCase());
      if (existing) projectId = existing.id;
      else {
        const np = { id: pdId("prj"), name: projectName.slice(0, 80), color: "blue", createdAt: pdNow() };
        pdListB(s.projects, userId).push(np);
        projectId = np.id;
      }
    }
    const priority = [1, 2, 3, 4].includes(parseInt(params.priority, 10)) ? parseInt(params.priority, 10) : 4;
    const task = {
      id: pdId("tsk"),
      content: title.slice(0, 500),
      title: title.slice(0, 500),
      project: projectName || "Inbox",
      projectId,
      priority,
      dueDate: pdDay(params.dueDate) || null,
      labels: [],
      recurring: null,
      subtasks: [],
      assigneeId: null,
      comments: [],
      done: false,
      completed: false,
      completedAt: null,
      createdAt: pdNow(),
    };
    // The task list, detail, and delete actions read this per-user store.
    // Writing only onto the call's artifact left the task invisible after
    // the request, so task-list stayed empty and task-delete 404'd.
    pdListB(s.tasks, userId).push(task);
    saveProdState();
    if (artifact) {
      const tasks = Array.isArray(artifact.data?.tasks) ? artifact.data.tasks : [];
      tasks.push(task);
      artifact.data = { ...(artifact.data || {}), tasks };
    }
    const open = (s.tasks.get(userId) || []).filter((t) => !t.done && !t.completed).length;
    return { ok: true, result: { task, totalOpen: open } };
  });

  /**
   * projectFilter — filter tasks by project + open/done.
   *   params.project, params.status ('open' | 'done' | 'all')
   */
  registerLensAction("productivity", "projectFilter", (_ctx, artifact, params = {}) => {
    const tasks = artifact.data?.tasks || [];
    const project = params.project || "Inbox";
    const status = ["open", "done", "all"].includes(params.status) ? params.status : "open";
    const matches = tasks.filter((t) => {
      if (project !== "_all_" && t.project !== project) return false;
      if (status === "open" && t.completed) return false;
      if (status === "done" && !t.completed) return false;
      return true;
    });
    const byPriority = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const t of matches) byPriority[t.priority || 4]++;
    return {
      ok: true,
      result: {
        project, status,
        count: matches.length,
        tasks: matches.slice(0, 50),
        byPriority,
      },
    };
  });

  /**
   * focusBlock — propose a 25-minute focus block (pomodoro-style)
   * given the user's open tasks and current energy.
   *   params.energy ('high' | 'medium' | 'low')
   */
  registerLensAction("productivity", "focusBlock", (_ctx, artifact, params = {}) => {
    const tasks = (artifact.data?.tasks || []).filter((t) => !t.completed);
    if (tasks.length === 0) return { ok: true, result: { message: "No open tasks. Capture something first." } };
    const energy = ["high", "medium", "low"].includes(params.energy) ? params.energy : "medium";
    // High energy → priority 1 first; Low → priority 3-4 + short tasks
    const sorted = [...tasks].sort((a, b) => {
      if (energy === "high") return (a.priority || 4) - (b.priority || 4);
      if (energy === "low") return (b.priority || 4) - (a.priority || 4);
      // medium — alternate
      return ((a.priority || 4) + (b.id.length % 3)) - ((b.priority || 4) + (a.id.length % 3));
    });
    const candidate = sorted[0];
    return {
      ok: true,
      result: {
        energy,
        candidate,
        durationMin: 25,
        breakAfterMin: 5,
        nextUp: sorted.slice(1, 4).map((t) => ({ id: t.id, title: t.title, priority: t.priority })),
        rationale: energy === "high"
          ? "Highest-priority task first — your energy can carry it."
          : energy === "low"
          ? "Quick wins first — momentum > intensity right now."
          : "Mixed priority — alternate hard and easy.",
      },
    };
  });

  /**
   * dailySummary — summarise today's task throughput.
   *   params.date (default today YYYY-MM-DD)
   */
  registerLensAction("productivity", "dailySummary", (_ctx, artifact, params = {}) => {
    const date = params.date || new Date().toISOString().slice(0, 10);
    const tasks = artifact.data?.tasks || [];
    const created = tasks.filter((t) => (t.createdAt || "").startsWith(date));
    const completed = tasks.filter((t) => t.completed && (t.completedAt || "").startsWith(date));
    const stillOpen = tasks.filter((t) => !t.completed);
    const overdue = stillOpen.filter((t) => t.dueDate && t.dueDate < date);
    const byProject = {};
    for (const t of completed) {
      const p = t.project || "Inbox";
      byProject[p] = (byProject[p] || 0) + 1;
    }
    return {
      ok: true,
      result: {
        date,
        createdToday: created.length,
        completedToday: completed.length,
        openTotal: stillOpen.length,
        overdueCount: overdue.length,
        completedByProject: byProject,
        throughput: completed.length > 0 && created.length > 0
          ? Math.round((completed.length / created.length) * 100) + "%"
          : "—",
      },
    };
  });

  // ─── Todoist + TickTick 2026 parity — task manager ──────────────────
  // Tasks with priorities/labels/recurrence, projects, subtasks, smart
  // views, habits, Pomodoro focus, Eisenhower matrix, karma.

  function getProdState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.productivityLens) STATE.productivityLens = {};
    const s = STATE.productivityLens;
    for (const k of ["tasks", "projects", "labels", "habits", "focusSessions"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveProdState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const pdId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const pdNow = () => new Date().toISOString();
  const pdAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const pdListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const pdNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const pdClean = (v, max = 500) => String(v == null ? "" : v).trim().slice(0, max);
  const pdDay = (v) => pdClean(v, 10).slice(0, 10);
  const findTask = (s, userId, id) => (s.tasks.get(userId) || []).find((t) => t.id === id) || null;
  const PD_DAY = 86400000;

  const RECURRENCE_KINDS = ["daily", "weekly", "monthly", "weekday", "yearly"];
  const WD_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  function normRecurring(v) {
    const s = String(v == null ? "" : v).trim().toLowerCase().replace(/\s+/g, " ");
    if (RECURRENCE_KINDS.includes(s)) return s;
    // "monthly last tuesday" / "monthly_last_tuesday" / "monthly second monday"
    const mw = s.replace(/_/g, " ").match(/^(?:monthly|every month) (last|first|second|third|fourth) (sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/);
    if (mw) return `monthly_${mw[1]}_${mw[2]}`;
    // "every N days" custom interval
    const m = s.match(/^every[\s_](\d{1,3})[\s_]days?$/);
    if (m) { const n = Math.max(1, Math.min(365, parseInt(m[1], 10))); return `every_${n}_days`; }
    if (s === "every weekday" || s === "weekdays") return "weekday";
    if (s === "every day") return "daily";
    if (s === "every week") return "weekly";
    if (s === "every month") return "monthly";
    if (s === "every year" || s === "annually") return "yearly";
    return null;
  }
  // Civil-date recurrence: all math on calendar days (UTC noon-free),
  // so DST never shifts a due date. Monthly/yearly clamp to the last
  // real day (Jan 31 -> Feb 28) and the anchor day is preserved by the
  // caller (recurringAnchorDay) so the next step returns to Mar 31 /
  // Feb 29 in a leap year instead of drifting.
  const civil = (dateStr) => {
    const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return { y, mo, d };
  };
  const fmtCivil = (y, mo, d) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  // AUDIT-1 P2-1/P2-4: one validation basis for tickler + legacy macros.
  const validCivilDay = (v) => (civil(v) ? v : null);
  const validPriority = (v) => {
    const n = Math.round(pdNum(v, NaN));
    return [1, 2, 3, 4].includes(n) ? n : null;
  };
  const daysInMonth = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const addCivilDays = (dateStr, n) => {
    const c = civil(dateStr); if (!c) return null;
    const dt = new Date(Date.UTC(c.y, c.mo - 1, c.d + n));
    return fmtCivil(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  };
  function advanceDate(dateStr, recurring, anchorDay) {
    const c = civil(dateStr) || civil(new Date().toISOString().slice(0, 10));
    if (!c) return null;
    const anchor = Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : c.d;
    if (recurring === "daily") return addCivilDays(dateStr, 1);
    if (recurring === "weekly") return addCivilDays(dateStr, 7);
    if (recurring === "weekday") {
      let next = addCivilDays(dateStr, 1);
      while ([0, 6].includes(new Date(next + "T00:00:00Z").getUTCDay())) next = addCivilDays(next, 1);
      return next;
    }
    if (recurring === "monthly") {
      const mo = c.mo === 12 ? 1 : c.mo + 1;
      const y = c.mo === 12 ? c.y + 1 : c.y;
      return fmtCivil(y, mo, Math.min(anchor, daysInMonth(y, mo)));
    }
    if (recurring === "yearly") {
      const y = c.y + 1;
      return fmtCivil(y, c.mo, Math.min(anchor, daysInMonth(y, c.mo)));
    }
    const mw = String(recurring || "").match(/^monthly_(last|first|second|third|fourth)_(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/);
    if (mw) {
      const want = WD_NAMES.indexOf(mw[2]);
      const mo = c.mo === 12 ? 1 : c.mo + 1;
      const y = c.mo === 12 ? c.y + 1 : c.y;
      const dim = daysInMonth(y, mo);
      if (mw[1] === "last") {
        for (let d = dim; d >= dim - 6; d--) {
          if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === want) return fmtCivil(y, mo, d);
        }
      }
      const nth = { first: 1, second: 2, third: 3, fourth: 4 }[mw[1]];
      let seen = 0;
      for (let d = 1; d <= dim; d++) {
        if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === want && ++seen === nth) return fmtCivil(y, mo, d);
      }
      return null;
    }
    const m = String(recurring || "").match(/^every_(\d+)_days$/);
    if (m) return addCivilDays(dateStr, parseInt(m[1], 10));
    return null;
  }
  function dueState(dateStr) {
    if (!dateStr) return "none";
    const today = new Date().toISOString().slice(0, 10);
    if (dateStr < today) return "overdue";
    if (dateStr === today) return "today";
    return "upcoming";
  }

  // ── Tasks ───────────────────────────────────────────────────────────
  registerLensAction("productivity", "task-add", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const content = pdClean(params.content, 500);
    if (!content) return { ok: false, error: "task content required" };
    const userId = pdAid(ctx);
    // Validate-then-create (AUDIT-1 P2-1): impossible dates, bogus
    // recurrence, dangling projects and ghost assignees are refused in
    // words — never stored, never silently dropped.
    const projectId = params.projectId ? String(params.projectId) : null;
    if (projectId && !(s.projects.get(userId) || []).some((p) => p.id === projectId)) {
      return { ok: false, error: "project not found" };
    }
    let dueDate = null;
    if (params.dueDate) {
      dueDate = validCivilDay(pdDay(params.dueDate));
      if (!dueDate) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
    }
    let recurring = null;
    if (params.recurring) {
      recurring = normRecurring(params.recurring);
      if (!recurring) return { ok: false, error: "unrecognized recurrence pattern" };
    }
    let priority = 4;
    if (params.priority != null) {
      priority = validPriority(params.priority);
      if (!priority) return { ok: false, error: "priority must be 1-4" };
    }
    let assigneeId = null, assigneeName = null;
    if (params.assigneeId) {
      const person = resolvePerson(ctx, pdClean(params.assigneeId, 80));
      if (person.error) return { ok: false, error: person.error };
      assigneeId = person.userId;
      assigneeName = person.displayName || null;
    }
    const task = {
      id: pdId("tsk"), content,
      projectId,
      priority,
      dueDate,
      labels: Array.isArray(params.labels)
        ? [...new Set(params.labels.map((l) => pdClean(l, 40).toLowerCase()).filter(Boolean))].slice(0, 20) : [],
      recurring,
      recurringAnchorDay: recurring && dueDate ? Number(dueDate.slice(8, 10)) : null,
      subtasks: [],
      assigneeId, assigneeName,
      comments: [],
      done: false, completedAt: null, createdAt: pdNow(),
    };
    pdListB(s.tasks, userId).push(task);
    saveProdState();
    return { ok: true, result: { task } };
  });

  registerLensAction("productivity", "task-list", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let tasks = [...(s.tasks.get(pdAid(ctx)) || [])];
    if (!params.includeDone) tasks = tasks.filter((t) => !t.done);
    if (params.projectId) tasks = tasks.filter((t) => t.projectId === params.projectId);
    if (params.label) tasks = tasks.filter((t) => t.labels.includes(String(params.label).toLowerCase()));
    if (params.priority) tasks = tasks.filter((t) => t.priority === Math.round(pdNum(params.priority)));
    tasks.sort((a, b) => a.priority - b.priority || String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    return {
      ok: true,
      result: { tasks: tasks.map((t) => ({ ...t, dueState: dueState(t.dueDate) })), count: tasks.length },
    };
  });

  registerLensAction("productivity", "task-detail", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.id);
    if (!task) return { ok: false, error: "task not found" };
    return { ok: true, result: { task: { ...task, dueState: dueState(task.dueDate) } } };
  });

  registerLensAction("productivity", "task-update", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const task = findTask(s, userId, params.id);
    if (!task) return { ok: false, error: "task not found" };
    // Validate-then-mutate (AUDIT-1 P2-1, mirroring tickler-update):
    // compute the next state and validate every field — content,
    // priority, real-calendar dueDate, existing project, recurrence,
    // assignee — before touching the record. A refused update changes
    // nothing; it never half-applies.
    const next = { ...task };
    if (params.content != null) {
      const c = pdClean(params.content, 500);
      if (!c) return { ok: false, error: "task content required" };
      next.content = c;
    }
    if (params.notes != null) next.notes = pdClean(params.notes, 2000);
    if (params.priority != null) {
      const pr = validPriority(params.priority);
      if (!pr) return { ok: false, error: "priority must be 1-4" };
      next.priority = pr;
    }
    if (params.dueDate !== undefined) {
      if (params.dueDate === null || params.dueDate === "") next.dueDate = null;
      else {
        const d = validCivilDay(pdDay(params.dueDate));
        if (!d) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
        next.dueDate = d;
        if (next.recurring) next.recurringAnchorDay = Number(d.slice(8, 10));
      }
    }
    if (params.dueTime !== undefined) {
      if (params.dueTime === null || params.dueTime === "") next.dueTime = null;
      else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(params.dueTime))) next.dueTime = String(params.dueTime);
      else return { ok: false, error: "dueTime must be HH:MM" };
    }
    if (params.projectId !== undefined) {
      if (params.projectId && !(s.projects.get(userId) || []).some((p) => p.id === params.projectId)) {
        return { ok: false, error: "project not found" };
      }
      next.projectId = params.projectId ? String(params.projectId) : null;
    }
    if (Array.isArray(params.labels)) {
      next.labels = [...new Set(params.labels.map((l) => pdClean(l, 40).toLowerCase()).filter(Boolean))].slice(0, 20);
    }
    if (params.recurring !== undefined) {
      // "" / null clears the recurrence; anything else must normalize to a
      // supported kind or the update is rejected (never silently drop it).
      if (params.recurring === null || params.recurring === "") {
        next.recurring = null;
        next.recurringAnchorDay = null;
      } else {
        const r = normRecurring(params.recurring);
        if (!r) return { ok: false, error: "unrecognized recurrence pattern" };
        if (!next.dueDate) return { ok: false, error: "a recurring slip needs a first due date to refile from" };
        next.recurring = r;
        next.recurringAnchorDay = Number(next.dueDate.slice(8, 10));
      }
    }
    // Clearing the due date under a recurring slip (without clearing the
    // recurrence in the same update) would strand the refile — refuse.
    // A pre-existing legacy recurring-without-date record stays editable
    // for unrelated fields; only creating that state is refused.
    if (params.dueDate !== undefined && next.recurring && !next.dueDate) {
      return { ok: false, error: "a recurring slip needs a first due date to refile from" };
    }
    if (params.assigneeId !== undefined) {
      if (!params.assigneeId) { next.assigneeId = null; next.assigneeName = null; }
      else {
        const person = resolvePerson(ctx, pdClean(params.assigneeId, 80));
        if (person.error) return { ok: false, error: person.error };
        next.assigneeId = person.userId;
        next.assigneeName = person.displayName || null;
      }
    }
    Object.assign(task, next);
    saveProdState();
    return { ok: true, result: { task } };
  });

  registerLensAction("productivity", "task-complete", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const task = findTask(s, userId, params.id);
    if (!task) return { ok: false, error: "task not found" };
    const spawnedTask = () => (task.spawnedTaskId ? findTask(s, userId, task.spawnedTaskId) : null);
    if (params.reopen === true) {
      // Reopen interplay (AUDIT-1 P2-2/P3-3): reopening a completed
      // recurring slip does NOT delete the next slip it already refiled —
      // that slip is its own record and may have been edited. The result
      // names it (spawnedKept) so the surface can say so, and completing
      // again dedupes against it instead of spawning a second next slip.
      task.done = false; task.completedAt = null; task.completedLocalDate = null;
      saveProdState();
      const kept = spawnedTask();
      return { ok: true, result: { task, spawned: null, spawnedKept: kept ? { id: kept.id, dueDate: kept.dueDate } : null } };
    }
    if (task.done) {
      // Idempotent complete (AUDIT-1 P2-2): a retry/race/agent repeat on
      // an already-done slip spawns nothing and leaves completedAt as
      // first recorded.
      const existing = spawnedTask();
      return { ok: true, result: { task, spawned: existing, nextDue: existing ? existing.dueDate : null, alreadyDone: true, deduped: true } };
    }
    task.done = true;
    task.completedAt = pdNow();
    task.completedLocalDate = civil(params.today) ? params.today : task.completedAt.slice(0, 10);
    let spawned = spawnedTask();
    let deduped = false;
    if (spawned) {
      // Re-complete after a reopen: the next slip from the first
      // completion still exists, so this occurrence refiles nothing new.
      deduped = true;
    } else if (task.recurring && task.dueDate && civil(task.dueDate)) {
      const anchor = task.recurringAnchorDay || Number(task.dueDate.slice(8, 10));
      spawned = {
        id: pdId("tsk"), content: task.content, projectId: task.projectId,
        priority: task.priority, dueDate: advanceDate(task.dueDate, task.recurring, anchor),
        dueTime: task.dueTime || null, notes: task.notes || "",
        labels: [...(task.labels || [])], recurring: task.recurring, recurringAnchorDay: anchor, subtasks: [],
        assigneeId: task.assigneeId || null, assigneeName: task.assigneeName || null, comments: [],
        done: false, completedAt: null, createdAt: pdNow(),
      };
      s.tasks.get(userId).push(spawned);
      task.spawnedTaskId = spawned.id;
    }
    saveProdState();
    return { ok: true, result: { task, spawned, nextDue: spawned ? spawned.dueDate : null, ...(deduped ? { deduped: true } : {}) } };
  });

  registerLensAction("productivity", "task-delete", async (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const arr = s.tasks.get(userId) || [];
    const i = arr.findIndex((t) => t.id === params.id);
    if (i < 0) return { ok: false, error: "task not found" };
    arr.splice(i, 1);
    // Cross-lens side-effect cleanup (AUDIT-1 P2-3): a deleted slip's
    // Calendar reminder event goes with it — exactly the events this
    // slip confirmed, best-effort and honest when dispatch is absent
    // or refuses (the slip is gone either way; the result says which).
    let calendarEventRemoved = null;
    let calendarNote = null;
    const bag = globalThis._concordSTATE?.productivityLens;
    const records = bag?.calendarReminders instanceof Map ? bag.calendarReminders.get(userId) || [] : [];
    const mine = records.filter((r) => r.taskId === params.id && r.calendarConfirmed && r.eventId);
    if (mine.length) {
      const del = globalThis.__concordLensActions?.get?.("calendar.events-delete");
      if (typeof del !== "function") {
        calendarEventRemoved = false;
        calendarNote = "Calendar dispatch is not available here — its reminder event could not be removed.";
      } else {
        calendarEventRemoved = true;
        for (const r of mine) {
          try {
            const res = await del(ctx, { data: {} }, { id: r.eventId });
            if (res?.ok === false && !/not found/i.test(String(res.error || ""))) calendarEventRemoved = false;
          } catch (_e) { calendarEventRemoved = false; }
        }
        if (!calendarEventRemoved) calendarNote = "Calendar did not confirm removing the reminder event.";
      }
      if (bag.calendarReminders instanceof Map) {
        bag.calendarReminders.set(userId, records.filter((r) => r.taskId !== params.id));
      }
    }
    saveProdState();
    return { ok: true, result: { deleted: params.id, calendarEventRemoved, ...(calendarNote ? { calendarNote } : {}) } };
  });

  // ── Subtasks ────────────────────────────────────────────────────────
  registerLensAction("productivity", "subtask-add", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    const content = pdClean(params.content, 300);
    if (!content) return { ok: false, error: "subtask content required" };
    let dueDate = null;
    if (params.dueDate) {
      dueDate = validCivilDay(pdDay(params.dueDate));
      if (!dueDate) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
    }
    let priority = 4;
    if (params.priority != null) {
      priority = validPriority(params.priority);
      if (!priority) return { ok: false, error: "priority must be 1-4" };
    }
    if (!Array.isArray(task.subtasks)) task.subtasks = [];
    const subtask = { id: pdId("sub"), content, done: false, priority, dueDate };
    task.subtasks.push(subtask);
    saveProdState();
    return { ok: true, result: { subtask } };
  });

  registerLensAction("productivity", "subtask-toggle", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    const sub = task.subtasks.find((x) => x.id === params.id);
    if (!sub) return { ok: false, error: "subtask not found" };
    if (params.remove === true) {
      task.subtasks = task.subtasks.filter((x) => x.id !== params.id);
      saveProdState();
      return { ok: true, result: { deleted: params.id } };
    }
    sub.done = !sub.done;
    saveProdState();
    return { ok: true, result: { subtask: sub } };
  });

  // ── Projects ────────────────────────────────────────────────────────
  registerLensAction("productivity", "project-create", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = pdClean(params.name, 120);
    if (!name) return { ok: false, error: "project name required" };
    const project = {
      id: pdId("prj"), name,
      color: pdClean(params.color, 20).toLowerCase() || "blue",
      createdAt: pdNow(),
    };
    pdListB(s.projects, pdAid(ctx)).push(project);
    saveProdState();
    return { ok: true, result: { project } };
  });

  registerLensAction("productivity", "project-list", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const tasks = s.tasks.get(userId) || [];
    const projects = (s.projects.get(userId) || []).map((p) => ({
      ...p,
      taskCount: tasks.filter((t) => t.projectId === p.id && !t.done).length,
    }));
    return { ok: true, result: { projects, count: projects.length } };
  });

  registerLensAction("productivity", "project-detail", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const project = (s.projects.get(userId) || []).find((p) => p.id === params.id);
    if (!project) return { ok: false, error: "project not found" };
    const tasks = (s.tasks.get(userId) || [])
      .filter((t) => t.projectId === project.id)
      .map((t) => ({ ...t, dueState: dueState(t.dueDate) }));
    return {
      ok: true,
      result: { project, tasks, active: tasks.filter((t) => !t.done).length, done: tasks.filter((t) => t.done).length },
    };
  });

  registerLensAction("productivity", "project-delete", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const arr = s.projects.get(userId) || [];
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "project not found" };
    arr.splice(i, 1);
    for (const t of s.tasks.get(userId) || []) if (t.projectId === params.id) t.projectId = null;
    saveProdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Labels ──────────────────────────────────────────────────────────
  registerLensAction("productivity", "label-create", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = pdClean(params.name, 40).toLowerCase();
    if (!name) return { ok: false, error: "label name required" };
    const labels = pdListB(s.labels, pdAid(ctx));
    if (!labels.some((l) => l.name === name)) labels.push({ id: pdId("lbl"), name, createdAt: pdNow() });
    saveProdState();
    return { ok: true, result: { name } };
  });

  registerLensAction("productivity", "label-list", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const tasks = (s.tasks.get(userId) || []).filter((t) => !t.done);
    const labels = (s.labels.get(userId) || []).map((l) => ({
      ...l, taskCount: tasks.filter((t) => t.labels.includes(l.name)).length,
    }));
    return { ok: true, result: { labels, count: labels.length } };
  });

  // ── Smart views ─────────────────────────────────────────────────────
  // Due dates are calendar days in the VIEWER's timezone. The client
  // passes its local today (F1: bucketing off the server's UTC day made
  // the agenda disagree with the viewer's calendar around midnight and
  // in the strip's labels); a validated params.today wins, the UTC day
  // remains the default for directory-less callers.
  const viewerToday = (params) => {
    // Civil-valid only (AUDIT-1 P2-4): "2026-99-99" matches the shape
    // but is not a day — fall back to the UTC day, never throw on input.
    const t = params && typeof params.today === "string" ? params.today : "";
    return civil(t) ? t : new Date().toISOString().slice(0, 10);
  };
  registerLensAction("productivity", "today-view", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = viewerToday(params);
    const tasks = (s.tasks.get(pdAid(ctx)) || [])
      .filter((t) => !t.done && t.dueDate && t.dueDate <= today)
      .map((t) => ({
        ...t,
        dueState: t.dueDate < today ? "overdue" : t.dueDate === today ? "today" : "upcoming",
      }))
      .sort((a, b) => a.priority - b.priority);
    return {
      ok: true,
      result: {
        tasks,
        overdue: tasks.filter((t) => t.dueState === "overdue").length,
        dueToday: tasks.filter((t) => t.dueState === "today").length,
      },
    };
  });

  registerLensAction("productivity", "upcoming-view", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const start = viewerToday(params);
    const [sy, sm, sd] = start.split("-").map((x) => parseInt(x, 10));
    const startMs = Date.UTC(sy, sm - 1, sd);
    const tasks = (s.tasks.get(pdAid(ctx)) || []).filter((t) => !t.done && t.dueDate);
    const days = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(startMs + d * PD_DAY).toISOString().slice(0, 10);
      days.push({ date, tasks: tasks.filter((t) => t.dueDate === date).sort((a, b) => a.priority - b.priority) });
    }
    // F1: overdue tasks belong to no upcoming bucket — they ride along
    // explicitly so the strip can show an Overdue group instead of
    // silently dropping them.
    const overdue = tasks
      .filter((t) => t.dueDate < start)
      .sort((a, b) => a.priority - b.priority);
    return { ok: true, result: { days, overdue } };
  });

  registerLensAction("productivity", "eisenhower-matrix", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const tasks = (s.tasks.get(pdAid(ctx)) || []).filter((t) => !t.done);
    const soon = new Date(Date.now() + 2 * PD_DAY).toISOString().slice(0, 10);
    const quadrants = { do_first: [], schedule: [], delegate: [], eliminate: [] };
    for (const t of tasks) {
      const urgent = !!t.dueDate && t.dueDate <= soon;
      const important = t.priority <= 2;
      const q = urgent && important ? "do_first" : important ? "schedule" : urgent ? "delegate" : "eliminate";
      quadrants[q].push({ id: t.id, content: t.content, priority: t.priority, dueDate: t.dueDate });
    }
    return { ok: true, result: { quadrants } };
  });

  // ── Habits ──────────────────────────────────────────────────────────
  registerLensAction("productivity", "habit-create", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = pdClean(params.name, 120);
    if (!name) return { ok: false, error: "habit name required" };
    const habit = {
      id: pdId("hab"), name,
      cadence: ["daily", "weekly"].includes(String(params.cadence).toLowerCase())
        ? String(params.cadence).toLowerCase() : "daily",
      checkins: [], createdAt: pdNow(),
    };
    pdListB(s.habits, pdAid(ctx)).push(habit);
    saveProdState();
    return { ok: true, result: { habit } };
  });

  function habitStreak(checkins) {
    if (!checkins.length) return 0;
    const set = new Set(checkins);
    let streak = 0;
    const d = new Date();
    // allow today not yet done — start from today, walk back.
    if (!set.has(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() - 1);
    for (;;) {
      const key = d.toISOString().slice(0, 10);
      if (set.has(key)) { streak += 1; d.setUTCDate(d.getUTCDate() - 1); }
      else break;
    }
    return streak;
  }

  registerLensAction("productivity", "habit-list", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = new Date().toISOString().slice(0, 10);
    const habits = (s.habits.get(pdAid(ctx)) || []).map((h) => ({
      ...h,
      streak: habitStreak(h.checkins),
      doneToday: h.checkins.includes(today),
      totalCheckins: h.checkins.length,
    }));
    return { ok: true, result: { habits, count: habits.length } };
  });

  registerLensAction("productivity", "habit-checkin", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const habit = (s.habits.get(pdAid(ctx)) || []).find((h) => h.id === params.id);
    if (!habit) return { ok: false, error: "habit not found" };
    const date = pdDay(params.date) || new Date().toISOString().slice(0, 10);
    if (!civil(date)) return { ok: false, error: "check-in date is not a real calendar date" };
    if (date > viewerToday(params)) return { ok: false, error: "a check-in can't be recorded for a future day" };
    const i = habit.checkins.indexOf(date);
    if (i >= 0) habit.checkins.splice(i, 1);
    else habit.checkins.push(date);
    saveProdState();
    return { ok: true, result: { id: habit.id, streak: habitStreak(habit.checkins), doneToday: habit.checkins.includes(new Date().toISOString().slice(0, 10)) } };
  });

  registerLensAction("productivity", "habit-delete", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.habits.get(pdAid(ctx)) || [];
    const i = arr.findIndex((h) => h.id === params.id);
    if (i < 0) return { ok: false, error: "habit not found" };
    arr.splice(i, 1);
    saveProdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Pomodoro focus ──────────────────────────────────────────────────
  registerLensAction("productivity", "focus-log", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const durationMin = Math.max(1, Math.round(pdNum(params.durationMin, 25)));
    const taskId = params.taskId ? String(params.taskId) : null;
    if (taskId && !findTask(s, userId, taskId)) return { ok: false, error: "task not found" };
    const session = {
      id: pdId("foc"), durationMin,
      taskId,
      taskContent: taskId ? findTask(s, userId, taskId).content : null,
      date: new Date().toISOString().slice(0, 10),
      at: pdNow(),
    };
    pdListB(s.focusSessions, userId).push(session);
    saveProdState();
    return { ok: true, result: { session } };
  });

  registerLensAction("productivity", "focus-stats", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sessions = s.focusSessions.get(pdAid(ctx)) || [];
    const today = new Date().toISOString().slice(0, 10);
    const todayMin = sessions.filter((x) => x.date === today).reduce((a, x) => a + x.durationMin, 0);
    return {
      ok: true,
      result: {
        totalSessions: sessions.length,
        totalMinutes: sessions.reduce((a, x) => a + x.durationMin, 0),
        todaySessions: sessions.filter((x) => x.date === today).length,
        todayMinutes: todayMin,
      },
    };
  });

  // ── Productivity stats + karma ──────────────────────────────────────
  registerLensAction("productivity", "productivity-stats", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const tasks = s.tasks.get(pdAid(ctx)) || [];
    const done = tasks.filter((t) => t.done && t.completedAt);
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7 * PD_DAY).toISOString().slice(0, 10);
    const completedToday = done.filter((t) => String(t.completedAt).slice(0, 10) === today).length;
    const completedWeek = done.filter((t) => String(t.completedAt).slice(0, 10) >= weekAgo).length;
    // completion streak — consecutive days with >=1 completion.
    const dayset = new Set(done.map((t) => String(t.completedAt).slice(0, 10)));
    let streak = 0;
    const d = new Date();
    if (!dayset.has(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() - 1);
    while (dayset.has(d.toISOString().slice(0, 10))) { streak += 1; d.setUTCDate(d.getUTCDate() - 1); }
    return {
      ok: true,
      result: {
        completedToday, completedWeek,
        totalCompleted: done.length,
        activeTasks: tasks.filter((t) => !t.done).length,
        streak,
      },
    };
  });

  registerLensAction("productivity", "karma", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const done = (s.tasks.get(pdAid(ctx)) || []).filter((t) => t.done);
    // Todoist-style: each completion worth points weighted by priority.
    let points = 0;
    for (const t of done) points += { 1: 8, 2: 6, 3: 5, 4: 4 }[t.priority] || 4;
    const focus = (s.focusSessions.get(pdAid(ctx)) || []).reduce((a, x) => a + x.durationMin, 0);
    points += Math.round(focus / 25) * 3;
    const level = points >= 5000 ? "Grandmaster" : points >= 2500 ? "Master"
      : points >= 1000 ? "Expert" : points >= 300 ? "Pro" : points >= 50 ? "Novice" : "Beginner";
    return { ok: true, result: { karma: points, level, completions: done.length } };
  });

  registerLensAction("productivity", "productivity-dashboard", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const tasks = s.tasks.get(userId) || [];
    const today = new Date().toISOString().slice(0, 10);
    const active = tasks.filter((t) => !t.done);
    return {
      ok: true,
      result: {
        activeTasks: active.length,
        // F8: DUE TODAY means due today — overdue tasks are counted
        // separately under their own name, not folded into this tile.
        dueToday: active.filter((t) => t.dueDate && t.dueDate === today).length,
        overdue: active.filter((t) => t.dueDate && t.dueDate < today).length,
        projects: (s.projects.get(userId) || []).length,
        habits: (s.habits.get(userId) || []).length,
        completedToday: tasks.filter((t) => t.done && String(t.completedAt).slice(0, 10) === today).length,
        focusMinutesToday: (s.focusSessions.get(userId) || []).filter((x) => x.date === today).reduce((a, x) => a + x.durationMin, 0),
      },
    };
  });

  // ── Natural-language quick add ───────────────────────────────────────
  // Parses "submit report tomorrow 5pm p1 #work !daily" into a real task.
  // The first day a repeat lands on, counting today.
  function firstOccurrence(recurring, today) {
    if (recurring === "weekday") {
      return [0, 6].includes(new Date(today + "T00:00:00Z").getUTCDay()) ? advanceDate(today, recurring) : today;
    }
    if (!String(recurring).startsWith("monthly_")) return today;
    // Step from last month to get this month's day; if that has passed, next month's.
    const thisMonth = advanceDate(addCivilDays(`${today.slice(0, 8)}01`, -1), recurring);
    return thisMonth >= today ? thisMonth : advanceDate(today, recurring);
  }
  function parseQuickAdd(text, todayStr) {
    let raw = String(text == null ? "" : text).trim();
    if (!raw) return null;
    const out = { content: raw, priority: 4, dueDate: null, dueTime: null, project: null, labels: [], recurring: null, invalidDate: null };

    // priority — "p1".."p4" or "!!" style
    const pm = raw.match(/(?:^|\s)p([1-4])(?=\s|$)/i);
    if (pm) { out.priority = parseInt(pm[1], 10); raw = raw.replace(pm[0], " "); }

    // project — "#work" or "#deep work" (single token after #)
    const prj = raw.match(/(?:^|\s)#([A-Za-z0-9_-]+)/);
    if (prj) { out.project = prj[1]; raw = raw.replace(prj[0], " "); }

    // labels — "@label" (Todoist label syntax), repeatable
    const labelRe = /(?:^|\s)@([A-Za-z0-9_-]+)/g;
    let lm;
    while ((lm = labelRe.exec(raw)) !== null) out.labels.push(lm[1].toLowerCase());
    raw = raw.replace(/(?:^|\s)@[A-Za-z0-9_-]+/g, " ");

    // recurrence — "every weekday", "every day", "every 3 days", "!weekly"
    const recRe = /(?:^|\s)(?:!\s?(\w+)|(?:every\s+)?(?:monthly\s+(?:last|first|second|third|fourth)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|every\s+(?:weekday|day|week|month|year|\d{1,3}\s+days?)))/i;
    const recM = raw.match(recRe);
    if (recM) {
      const candidate = recM[1] ? recM[1] : recM[0].trim();
      const r = normRecurring(candidate);
      if (r) { out.recurring = r; raw = raw.replace(recM[0], " "); }
    }

    // time — "at 9", "at 9:30", "5pm", "5:30pm", "17:00". A bare hour
    // only counts after "at", so "buy 3 apples" never invents a time.
    const tm = raw.match(/(?:^|\s)at\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?=\s|$)/i)
      || raw.match(/(?:^|\s)(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?=\s|$)/i);
    if (tm && (tm[3] || tm[2] || /\bat\s/i.test(tm[0]))) {
      let hh = parseInt(tm[1], 10);
      const mm = tm[2] ? parseInt(tm[2], 10) : 0;
      const ap = (tm[3] || "").toLowerCase();
      if (ap === "pm" && hh < 12) hh += 12;
      if (ap === "am" && hh === 12) hh = 0;
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        out.dueTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        raw = raw.replace(tm[0], " ");
      }
    }

    // date — relative words + ISO + weekday names, resolved against the
    // VIEWER's calendar today when supplied (never silently server UTC).
    const isoToday = civil(todayStr) ? todayStr : new Date().toISOString().slice(0, 10);
    const today = new Date(isoToday + "T00:00:00Z");
    const dayMs = 86400000;
    const iso = raw.match(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/);
    if (iso) {
      // FIX-productivity-007: the ISO shape was trusted verbatim, so
      // 2026-99-99 became a due-date chip and a stored dueDate. A
      // date-shaped token that is not a real calendar date (round-trip
      // checked) is flagged on the parse instead of silently landing.
      const d = new Date(`${iso[1]}T00:00:00Z`);
      if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso[1]) {
        out.dueDate = iso[1];
      } else {
        out.invalidDate = iso[1];
      }
      raw = raw.replace(iso[0], " ");
    }
    else {
      const lc = raw.toLowerCase();
      if (/(?:^|\s)today(?=\s|$)/.test(lc)) { out.dueDate = isoToday; raw = raw.replace(/(?:^|\s)today/i, " "); }
      else if (/(?:^|\s)tomorrow(?=\s|$)/.test(lc)) {
        out.dueDate = new Date(today.getTime() + dayMs).toISOString().slice(0, 10);
        raw = raw.replace(/(?:^|\s)tomorrow/i, " ");
      } else {
        const inM = lc.match(/(?:^|\s)in\s+(\d{1,3})\s+days?(?=\s|$)/);
        if (inM) {
          out.dueDate = new Date(today.getTime() + parseInt(inM[1], 10) * dayMs).toISOString().slice(0, 10);
          raw = raw.replace(inM[0], " ");
        } else {
          const WD = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
          const wdM = lc.match(/(?:^|\s)(?:next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?=\s|$)/);
          if (wdM) {
            const want = WD.indexOf(wdM[1]);
            let delta = (want - today.getUTCDay() + 7) % 7;
            if (delta === 0) delta = 7;
            out.dueDate = new Date(today.getTime() + delta * dayMs).toISOString().slice(0, 10);
            raw = raw.replace(wdM[0], " ");
          }
        }
      }
    }

    // "every weekday 9am" names no date, but a repeat has to start somewhere.
    if (out.recurring && !out.dueDate && !out.invalidDate) out.dueDate = firstOccurrence(out.recurring, isoToday);

    out.content = raw.replace(/\s+/g, " ").trim();
    if (!out.content) out.content = String(text).trim();
    out.labels = [...new Set(out.labels)];
    return out;
  }

  registerLensAction("productivity", "task-parse", (_ctx, _a, params = {}) => {
  try {
    const parsed = parseQuickAdd(params.text, params.today);
    if (!parsed) return { ok: false, error: "text required" };
    return { ok: true, result: { parsed } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("productivity", "task-quick-add", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const parsed = parseQuickAdd(params.text, params.today);
    if (!parsed || !parsed.content) return { ok: false, error: "text required" };
    if (parsed.invalidDate) return { ok: false, error: `"${parsed.invalidDate}" is not a real calendar date` };
    const userId = pdAid(ctx);
    // resolve project name → existing project id, else keep name on task
    let projectId = null;
    if (parsed.project) {
      const proj = (s.projects.get(userId) || []).find(
        (p) => p.name.toLowerCase() === parsed.project.toLowerCase());
      if (proj) projectId = proj.id;
      else {
        const np = { id: pdId("prj"), name: parsed.project, color: "blue", createdAt: pdNow() };
        pdListB(s.projects, userId).push(np);
        projectId = np.id;
      }
    }
    const task = {
      id: pdId("tsk"), content: parsed.content, projectId,
      priority: parsed.priority,
      dueDate: parsed.dueDate || null,
      dueTime: parsed.dueTime || null,
      labels: parsed.labels.slice(0, 20),
      recurring: parsed.recurring,
      subtasks: [], assigneeId: null, comments: [],
      done: false, completedAt: null, createdAt: pdNow(),
    };
    pdListB(s.tasks, userId).push(task);
    saveProdState();
    return { ok: true, result: { task, parsed } };
  });

  // ── Reminders + notifications ────────────────────────────────────────
  function getRemMap() {
    const STATE = globalThis._concordSTATE;
    if (!STATE || !STATE.productivityLens) return null;
    const s = STATE.productivityLens;
    if (!(s.reminders instanceof Map)) s.reminders = new Map();
    return s.reminders;
  }

  // Per-user realtime emit — same shape as domains/collab.js#emitToUser and
  // domains/message.js#emitToUserRoom: push to the `user:${userId}` room every
  // authenticated socket auto-joins on connect (server.js:8535). Best-effort —
  // if the user has no connected socket (offline / tab closed), this is a
  // silent no-op. That is the correct, honest behavior of a realtime-only
  // delivery channel (see the productivity-reminder-sweep heartbeat below for
  // why this project does NOT claim OS-level push-notification delivery).
  function emitToUser(userId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`user:${userId}`).emit(name, { userId, ...payload, ts: Date.now() });
    } catch (_e) { /* best effort — client falls back to the manual due-check */ }
  }

  // Shared due-computation + fired-marking so the manual `reminders-due`
  // macro and the background sweep heartbeat use IDENTICAL semantics — one
  // implementation, two callers, never duplicated.
  // nowIso is UTC ("YYYY-MM-DDTHH:MM"). A reminder saved with the member's
  // time zone carries fireAtUtc, the same instant in UTC; an older reminder
  // without one falls back to its typed wall time, as before.
  function computeDueReminders(list, nowIso) {
    if (!Array.isArray(list)) return [];
    return list.filter((r) => {
      try {
        const at = typeof r?.fireAtUtc === "string" ? r.fireAtUtc : r?.remindAt;
        return !!r && r.fired !== true && r.kind === "time"
          && typeof at === "string" && at.slice(0, 16) <= nowIso;
      } catch (_e) { return false; }
    });
  }
  // Wall time "YYYY-MM-DDTHH:MM" (or a date, read as 00:00) in an IANA zone →
  // the same instant as UTC "YYYY-MM-DDTHH:MM". null when the zone is unknown.
  function wallTimeToUtc(wall, timeZone) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(wall);
    if (!m) return null;
    // Impossible wall times never roll over to a different day (P2-4).
    if (!civil(`${m[1]}-${m[2]}-${m[3]}`)) return null;
    if (m[4] != null && (+m[4] > 23 || +m[5] > 59)) return null;
    try {
      const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
      const fmt = new Intl.DateTimeFormat("en-US", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
      const zoneWall = (ms) => {
        const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
        return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      };
      let instant = guess - (zoneWall(guess) - guess);
      instant = guess - (zoneWall(instant) - instant); // correct once across a DST change
      return new Date(instant).toISOString().slice(0, 16);
    } catch (_e) { return null; }
  }
  function markRemindersFired(map, userId, ids) {
    const idSet = new Set(ids);
    const arr = map.get(userId) || [];
    let changed = 0;
    for (const r of arr) {
      // firedAt + seen: a reminder that fires with no tab open stays "missed"
      // until the member sees it (reminders-missed / reminders-seen).
      if (r && idSet.has(r.id) && r.fired !== true) { r.fired = true; r.firedAt = new Date().toISOString(); r.seen = false; changed += 1; }
    }
    return changed;
  }

  registerLensAction("productivity", "reminder-add", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getRemMap();
    const userId = pdAid(ctx);
    const taskId = params.taskId ? String(params.taskId) : null;
    if (taskId && !findTask(s, userId, taskId)) return { ok: false, error: "task not found" };
    const remindAt = pdClean(params.remindAt, 30);
    const rm = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(remindAt);
    if (!rm) {
      return { ok: false, error: "remindAt must be ISO date or date-time" };
    }
    // Real calendar date + real clock time (AUDIT-1 P2-4): an impossible
    // remindAt is refused in words, with or without a zone — never
    // rolled over to a different day or stored verbatim to never fire.
    if (!civil(rm[1]) || (rm[2] != null && (+rm[2] > 23 || +rm[3] > 59))) {
      return { ok: false, error: `"${remindAt}" is not a real calendar date and time — nothing was saved` };
    }
    // Nothing fires location reminders (there is no geofencing), so they are
    // refused instead of saved to sit silently forever.
    if (String(params.kind) === "location") {
      return { ok: false, error: "location_unavailable", message: "Location reminders aren't available yet; set a time instead." };
    }
    const kind = "time";
    const wall = remindAt.replace(" ", "T");
    // The typed time is the member's own clock. Without a zone the server
    // would compare it with UTC and fire a 9:00 New York reminder at 4:00.
    let timeZone = null, fireAtUtc = null;
    if (params.timeZone) {
      timeZone = pdClean(params.timeZone, 64);
      fireAtUtc = wallTimeToUtc(wall, timeZone);
      if (!fireAtUtc) return { ok: false, error: `unknown time zone: ${timeZone}` };
    }
    const reminder = {
      id: pdId("rem"), taskId, kind,
      remindAt: wall,
      ...(timeZone ? { timeZone, fireAtUtc } : {}),
      location: null,
      note: pdClean(params.note, 300),
      fired: false, createdAt: pdNow(),
    };
    pdListB(map, userId).push(reminder);
    saveProdState();
    return { ok: true, result: { reminder } };
  });
  registerLensAction("productivity", "reminder-list", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getRemMap();
    const userId = pdAid(ctx);
    const reminders = [...(map.get(userId) || [])]
      .map((r) => ({ ...r, task: r.taskId ? (findTask(s, userId, r.taskId)?.content || null) : null }))
      .sort((a, b) => String(a.fireAtUtc || a.remindAt).localeCompare(String(b.fireAtUtc || b.remindAt)));
    return { ok: true, result: { reminders, count: reminders.length } };
  });
  registerLensAction("productivity", "reminders-due", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getRemMap();
    const userId = pdAid(ctx);
    const nowIso = (params.now ? String(params.now) : new Date().toISOString()).slice(0, 16);
    const due = computeDueReminders(map.get(userId) || [], nowIso)
      .map((r) => ({ ...r, task: r.taskId ? (findTask(s, userId, r.taskId)?.content || null) : null }));
    if (params.markFired === true) {
      markRemindersFired(map, userId, due.map((d) => d.id));
      saveProdState();
    }
    return { ok: true, result: { due, count: due.length } };
  });
  // Reminders that fired while no tab was open. The sweep marks a reminder
  // fired the moment it comes due; before this, one that came due with the
  // tab closed was gone from "Check what is due now" (it only lists unfired).
  registerLensAction("productivity", "reminders-missed", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const missed = (getRemMap().get(userId) || [])
      .filter((r) => r && r.fired === true && r.seen === false)
      .map((r) => ({ ...r, task: r.taskId ? (findTask(s, userId, r.taskId)?.content || null) : null }));
    return { ok: true, result: { missed, count: missed.length } };
  });
  registerLensAction("productivity", "reminders-seen", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ids = new Set((Array.isArray(params.ids) ? params.ids : []).map(String));
    if (!ids.size) return { ok: false, error: "ids required" };
    let marked = 0;
    for (const r of getRemMap().get(pdAid(ctx)) || []) {
      if (r && ids.has(r.id) && r.fired === true && r.seen === false) { r.seen = true; marked += 1; }
    }
    if (marked) saveProdState();
    return { ok: true, result: { marked } };
  });
  registerLensAction("productivity", "reminder-delete", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getRemMap();
    const arr = map.get(pdAid(ctx)) || [];
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "reminder not found" };
    arr.splice(i, 1);
    saveProdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Reminder live-delivery sweep (Wave 4) ────────────────────────────
  // Honest scope: this project has no service-worker Web Push pipeline (no
  // VAPID keys, no push-subscription store), so genuinely delivering an
  // OS-level desktop/push notification to a browser tab that isn't open
  // cannot be done without fabricating a capability this codebase doesn't
  // have — see CLAUDE.md's "honest by construction" invariant. What CAN be
  // delivered honestly, right now, is REAL-TIME delivery to a client that IS
  // currently connected via the existing socket bus: the moment a reminder
  // becomes due, every socket the user currently has open receives it
  // instantly, instead of requiring a manual "Check what's due now" click.
  // A user with no connected socket still gets their reminder correctly
  // marked fired (identical semantics to reminders-due's existing markFired
  // path, via the shared computeDueReminders/markRemindersFired helpers
  // above) — there's just honestly no live push for them. That is correct
  // behavior for a realtime-only channel, not a bug to work around.
  //
  // Cadence: frequency 2 on the 15s governor tick (server.js) = ~30s.
  // Reminders are minute-granularity (remindAt truncates to "YYYY-MM-
  // DDTHH:MM"), so 30s keeps delivery well inside that granularity while
  // staying a cheap in-memory Map scan — no DB, no per-tick allocation
  // beyond the (normally empty) due subset. Kill-switch:
  // CONCORD_PRODUCTIVITY_REMINDER_SWEEP=0.
  registerHeartbeat("productivity-reminder-sweep", {
    frequency: 2,
    scope: "global",
    handler: () => {
      try {
        if (process.env.CONCORD_PRODUCTIVITY_REMINDER_SWEEP === "0") return { ok: true, skipped: "disabled" };
        const map = getRemMap();
        if (!(map instanceof Map)) return { ok: true, skipped: "no_reminders" };
        const s = getProdState();
        if (!s) return { ok: true, skipped: "no_state" };
        const nowIso = new Date().toISOString().slice(0, 16);
        let fired = 0;
        let delivered = 0;
        for (const [userId, list] of map) {
          try {
            const due = computeDueReminders(list, nowIso);
            if (!due.length) continue;
            const changed = markRemindersFired(map, userId, due.map((d) => d.id));
            if (changed === 0) continue;
            fired += changed;
            for (const r of due) {
              try {
                emitToUser(userId, "productivity:reminder-fired", {
                  reminder: {
                    id: r.id,
                    taskId: r.taskId || null,
                    task: r.taskId ? (findTask(s, userId, r.taskId)?.content || null) : null,
                    remindAt: r.remindAt,
                    note: r.note || "",
                    kind: r.kind,
                  },
                });
                delivered += 1;
              } catch (_e) { /* one reminder's emit failing must not block the rest */ }
            }
          } catch (_e) { /* one user's malformed reminder list must not abort the sweep */ }
        }
        if (fired > 0) saveProdState();
        return { ok: true, fired, delivered };
      } catch (err) {
        return { ok: false, reason: "sweep_failed", error: String(err?.message || err) };
      }
    },
  });

  // ── Saved smart filters ─────────────────────────────────────────────
  function getFilterMap() {
    const STATE = globalThis._concordSTATE;
    if (!STATE || !STATE.productivityLens) return null;
    const s = STATE.productivityLens;
    if (!(s.filters instanceof Map)) s.filters = new Map();
    return s.filters;
  }
  function applyFilterQuery(tasks, q) {
    let out = tasks.filter((t) => !t.done || q.includeDone === true);
    if (q.projectId) out = out.filter((t) => t.projectId === q.projectId);
    if (q.label) out = out.filter((t) => (t.labels || []).includes(String(q.label).toLowerCase()));
    if (q.priority) out = out.filter((t) => t.priority === Math.round(pdNum(q.priority)));
    if (q.priorityMax) out = out.filter((t) => t.priority <= Math.round(pdNum(q.priorityMax)));
    if (q.assigneeId) out = out.filter((t) => t.assigneeId === String(q.assigneeId));
    if (q.due === "overdue") out = out.filter((t) => dueState(t.dueDate) === "overdue");
    else if (q.due === "today") out = out.filter((t) => dueState(t.dueDate) === "today");
    else if (q.due === "upcoming") out = out.filter((t) => dueState(t.dueDate) === "upcoming");
    else if (q.due === "none") out = out.filter((t) => !t.dueDate);
    if (q.search) {
      const needle = String(q.search).toLowerCase();
      out = out.filter((t) => t.content.toLowerCase().includes(needle));
    }
    return out;
  }
  registerLensAction("productivity", "filter-save", (ctx, _a, params = {}) => {
  try {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getFilterMap();
    const name = pdClean(params.name, 80);
    if (!name) return { ok: false, error: "filter name required" };
    const query = (params.query && typeof params.query === "object") ? params.query : {};
    const filter = {
      id: pdId("flt"), name,
      query: {
        projectId: query.projectId ? String(query.projectId) : null,
        label: query.label ? String(query.label).toLowerCase() : null,
        priority: query.priority ? Math.round(pdNum(query.priority)) : null,
        priorityMax: query.priorityMax ? Math.round(pdNum(query.priorityMax)) : null,
        due: ["overdue", "today", "upcoming", "none"].includes(String(query.due)) ? String(query.due) : null,
        assigneeId: query.assigneeId ? String(query.assigneeId) : null,
        search: query.search ? pdClean(query.search, 120) : null,
        includeDone: query.includeDone === true,
      },
      createdAt: pdNow(),
    };
    pdListB(map, pdAid(ctx)).push(filter);
    saveProdState();
    return { ok: true, result: { filter } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("productivity", "filter-list", (ctx, _a, _params = {}) => {
  try {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const map = getFilterMap();
    const userId = pdAid(ctx);
    const tasks = s.tasks.get(userId) || [];
    const filters = (map.get(userId) || []).map((f) => ({
      ...f, matchCount: applyFilterQuery(tasks, f.query).length,
    }));
    return { ok: true, result: { filters, count: filters.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("productivity", "filter-run", (ctx, _a, params = {}) => {
  try {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    let query;
    if (params.id) {
      const f = (getFilterMap().get(userId) || []).find((x) => x.id === params.id);
      if (!f) return { ok: false, error: "filter not found" };
      query = f.query;
    } else if (params.query && typeof params.query === "object") {
      query = params.query;
    } else {
      return { ok: false, error: "filter id or query required" };
    }
    const tasks = applyFilterQuery(s.tasks.get(userId) || [], query)
      .map((t) => ({ ...t, dueState: dueState(t.dueDate) }))
      .sort((a, b) => a.priority - b.priority ||
        String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    return { ok: true, result: { tasks, count: tasks.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("productivity", "filter-delete", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = getFilterMap().get(pdAid(ctx)) || [];
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0) return { ok: false, error: "filter not found" };
    arr.splice(i, 1);
    saveProdState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Calendar sync + view ────────────────────────────────────────────
  registerLensAction("productivity", "calendar-view", (ctx, _a, params = {}) => {
  try {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const anchor = pdDay(params.month) || new Date().toISOString().slice(0, 10);
    const [yr, mo] = anchor.split("-").map((x) => parseInt(x, 10));
    const first = new Date(Date.UTC(yr, mo - 1, 1));
    const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const tasks = (s.tasks.get(userId) || []).filter((t) => t.dueDate);
    const remList = (getRemMap().get(userId) || []);
    const grid = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      grid.push({
        date,
        tasks: tasks.filter((t) => t.dueDate === date)
          .map((t) => ({ id: t.id, content: t.content, priority: t.priority, dueTime: t.dueTime || null, done: !!t.done })),
        reminders: remList.filter((r) => String(r.remindAt).slice(0, 10) === date)
          .map((r) => ({ id: r.id, remindAt: r.remindAt, note: r.note, kind: r.kind })),
      });
    }
    return {
      ok: true,
      result: {
        month: `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`,
        firstWeekday: first.getUTCDay(),
        daysInMonth, days: grid,
        // F3: the month's scheduled count covers OPEN tasks — a completed
        // task still renders in its day cell (grayed) but no longer keeps
        // the month "scheduled" forever; completed ones are reported
        // separately so the count's basis is visible.
        totalScheduled: tasks.filter((t) => !t.done && t.dueDate.startsWith(`${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`)).length,
        completedScheduled: tasks.filter((t) => t.done && t.dueDate.startsWith(`${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`)).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  function icsEscape(v) { return String(v == null ? "" : v).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n"); }
  // F5: Concord priorities (P1 highest … P4 lowest) and RFC 5545
  // PRIORITY (1 highest … 9 lowest) are different scales — writing the
  // internal number verbatim made a lowest-priority P4 read as HIGH in
  // every external calendar. The maps spread the internal scale across
  // the RFC scale monotonically, so export→import round-trips exactly:
  // P1→1→P1, P2→3→P2, P3→6→P3, P4→9→P4.
  const ICS_PRIORITY_OUT = { 1: 1, 2: 3, 3: 6, 4: 9 };
  const icsPriorityIn = (rfc) => {
    const n = parseInt(rfc, 10);
    if (!Number.isFinite(n) || n <= 0) return 4;
    return n <= 1 ? 1 : n <= 4 ? 2 : n <= 7 ? 3 : 4;
  };
  registerLensAction("productivity", "calendar-export-ics", (ctx, _a, _params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const dated = (s.tasks.get(userId) || []).filter((t) => t.dueDate && !t.done);
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Productivity//EN", "CALSCALE:GREGORIAN"];
    for (const t of dated) {
      const ymd = t.dueDate.replace(/-/g, "");
      const hasTime = !!t.dueTime;
      const dt = hasTime ? `${ymd}T${t.dueTime.replace(":", "")}00` : ymd;
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${t.id}@concord-os.org`);
      lines.push(`DTSTAMP:${stamp}`);
      lines.push(hasTime ? `DTSTART:${dt}` : `DTSTART;VALUE=DATE:${dt}`);
      lines.push(`SUMMARY:${icsEscape(t.content)}`);
      lines.push(`DESCRIPTION:${icsEscape("Concord task P" + t.priority + (t.labels.length ? " @" + t.labels.join(" @") : ""))}`);
      lines.push(`PRIORITY:${ICS_PRIORITY_OUT[t.priority] || 9}`);
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return { ok: true, result: { ics: lines.join("\r\n"), eventCount: dated.length } };
  });

  function parseIcs(text) {
    // Unfold RFC5545 continuation lines, then walk VEVENTs.
    const unfolded = String(text || "").replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
    const rows = unfolded.split(/\r?\n/);
    const events = [];
    let cur = null;
    for (const row of rows) {
      const line = row.trim();
      if (line === "BEGIN:VEVENT") { cur = {}; continue; }
      if (line === "END:VEVENT") { if (cur && cur.summary) events.push(cur); cur = null; continue; }
      if (!cur) continue;
      const ci = line.indexOf(":");
      if (ci < 0) continue;
      const keyPart = line.slice(0, ci);
      const val = line.slice(ci + 1).replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/gi, " ").replace(/\\\\/g, "\\");
      const key = keyPart.split(";")[0].toUpperCase();
      if (key === "SUMMARY") cur.summary = val;
      else if (key === "DTSTART") {
        const m = val.match(/(\d{4})(\d{2})(\d{2})/);
        if (m) cur.date = `${m[1]}-${m[2]}-${m[3]}`;
        const tm = val.match(/T(\d{2})(\d{2})/);
        if (tm) cur.time = `${tm[1]}:${tm[2]}`;
        // F5: a trailing Z (or a TZID parameter) makes the time ZONED —
        // it names an instant, not a wall clock. Keep that fact; the
        // importer converts zoned instants into the viewer's timezone
        // instead of storing UTC as local wall time.
        if (/Z$/i.test(val.trim())) cur.utc = true;
        const tz = keyPart.match(/TZID=([^;:]+)/i);
        if (tz) cur.tzid = tz[1].replace(/^"|"$/g, "");
      } else if (key === "UID") cur.uid = val;
      else if (key === "PRIORITY") cur.priority = parseInt(val, 10);
    }
    return events;
  }

  // Convert a zoned ICS instant into the viewer's local { date, time }.
  // `utcOffsetMinutes` is the viewer's offset EAST of UTC (EST = -300),
  // supplied by the client; TZID values resolve through Intl. Returns
  // null when the zone cannot be resolved (caller keeps the wall time).
  function icsZonedToViewer(ev, utcOffsetMinutes) {
    if (!ev.time) return null;
    const [y, mo, d] = ev.date.split("-").map((x) => parseInt(x, 10));
    const [hh, mi] = ev.time.split(":").map((x) => parseInt(x, 10));
    const pad = (n) => String(n).padStart(2, "0");
    const parts = (ms) => {
      const dt = new Date(ms);
      return {
        date: `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`,
        time: `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`,
      };
    };
    if (ev.utc) {
      const off = Number.isFinite(utcOffsetMinutes) ? utcOffsetMinutes : 0;
      return parts(Date.UTC(y, mo - 1, d, hh, mi) + off * 60000);
    }
    if (ev.tzid) {
      try {
        // Wall time in ev.tzid → instant: read the zone's offset at a
        // first-guess instant via Intl, then correct once.
        const guess = Date.UTC(y, mo - 1, d, hh, mi);
        const fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: ev.tzid, year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23",
        });
        const zoneWallMs = (ms) => {
          const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
          return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
        };
        const instant = guess - (zoneWallMs(guess) - guess);
        const off = Number.isFinite(utcOffsetMinutes) ? utcOffsetMinutes : 0;
        return parts(instant + off * 60000);
      } catch {
        return null;
      }
    }
    return null;
  }
  registerLensAction("productivity", "calendar-import-ics", async (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    let icsText = typeof params.ics === "string" ? params.ics : null;
    if (!icsText && params.url) {
      const url = String(params.url);
      if (!/^https?:\/\//.test(url)) return { ok: false, error: "url must be http(s)" };
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        // SSRF fix (2026-07-27): `url` is caller-supplied and this used a bare
        // fetch() behind only the scheme test above. Worse than the cooking
        // case, this one is REFLECTED — the fetched body is parsed by parseIcs
        // and the resulting events are returned to the caller, so an attacker
        // could read internal endpoints (cloud metadata, 127.0.0.1 brains,
        // RFC1918) rather than just probe them blind. Routed through the
        // SSRF-guarded keyless fetch (public-fetch.js): scheme allowlist +
        // private-IP block + connection pinned to the validated IP.
        const r = await fetchPublicUrl(url, { signal: ctrl.signal });
        clearTimeout(t);
        if (!r.ok) return { ok: false, error: `feed fetch failed: HTTP ${r.status}` };
        icsText = await r.text();
      } catch (e) {
        if (e?.code === "SSRF_BLOCKED") return { ok: false, error: "url not allowed" };
        return { ok: false, error: `feed unreachable: ${String(e?.message || e)}` };
      }
    }
    if (!icsText) return { ok: false, error: "ics text or url required" };
    const events = parseIcs(icsText);
    const projectId = params.projectId ? String(params.projectId) : null;
    const utcOffsetMinutes = Number.isFinite(Number(params.utcOffsetMinutes)) && params.utcOffsetMinutes != null
      ? Number(params.utcOffsetMinutes) : null;
    const existing = s.tasks.get(userId) || [];
    const imported = [];
    for (const ev of events) {
      if (!ev.date) continue;
      // dedupe by uid (stored on task as importUid)
      if (ev.uid && existing.some((t) => t.importUid === ev.uid)) continue;
      // F5: zoned times are instants — convert into the viewer's local
      // date/time; floating times keep their wall clock as before.
      let dueDate = ev.date;
      let dueTime = ev.time || null;
      if (ev.utc || ev.tzid) {
        const local = icsZonedToViewer(ev, utcOffsetMinutes);
        if (local) { dueDate = local.date; dueTime = local.time; }
      }
      const task = {
        id: pdId("tsk"), content: pdClean(ev.summary, 500) || "(untitled event)",
        projectId, priority: icsPriorityIn(ev.priority),
        dueDate, dueTime,
        labels: ["calendar"], recurring: null, subtasks: [], assigneeId: null, comments: [],
        importUid: ev.uid || null,
        done: false, completedAt: null, createdAt: pdNow(),
      };
      existing.push(task);
      imported.push(task);
    }
    if (!s.tasks.has(userId)) s.tasks.set(userId, existing);
    saveProdState();
    return { ok: true, result: { imported, importedCount: imported.length, parsedEvents: events.length } };
  });

  // ── Task collaboration ──────────────────────────────────────────────
  function getShareMap() {
    const STATE = globalThis._concordSTATE;
    if (!STATE || !STATE.productivityLens) return null;
    const s = STATE.productivityLens;
    if (!(s.projectShares instanceof Map)) s.projectShares = new Map();
    return s.projectShares;
  }
  // F6: a collaborator/assignee reference must name a real account.
  // When the call carries a users directory (ctx.db — every production
  // UI call does), the reference is resolved through the shared
  // resolver (id / @username / display name) and the canonical id +
  // display name are what get stored. Directory-less macro contexts
  // keep the previous accept-as-id behavior: there is nothing to
  // validate against, and inventing a rejection there would break
  // callers that legitimately pass ids.
  function resolvePerson(ctx, reference) {
    const db = ctx?.db || null;
    if (!db || typeof db.prepare !== "function") {
      return { userId: String(reference), username: null, displayName: null, validated: false };
    }
    const hit = resolveUserByHandle(db, reference);
    if (hit.error) return { error: hit.error };
    return { userId: hit.userId, username: hit.username, displayName: hit.displayName, validated: true };
  }
  registerLensAction("productivity", "project-share", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const project = (s.projects.get(userId) || []).find((p) => p.id === params.projectId);
    if (!project) return { ok: false, error: "project not found" };
    const reference = pdClean(params.collaboratorId, 80);
    if (!reference) return { ok: false, error: "collaboratorId required" };
    const person = resolvePerson(ctx, reference);
    if (person.error) return { ok: false, error: person.error };
    const collaboratorId = person.userId;
    if (collaboratorId === userId) return { ok: false, error: "cannot share with yourself" };
    const role = ["editor", "viewer"].includes(String(params.role)) ? String(params.role) : "editor";
    const map = getShareMap();
    const shares = pdListB(map, params.projectId);
    let share = shares.find((x) => x.collaboratorId === collaboratorId);
    if (share) { share.role = role; if (person.displayName) share.collaboratorName = person.displayName; }
    else {
      share = {
        id: pdId("shr"), collaboratorId,
        collaboratorName: person.displayName || null,
        collaboratorUsername: person.username || null,
        role, ownerId: userId, sharedAt: pdNow(),
      };
      shares.push(share);
    }
    saveProdState();
    return { ok: true, result: { share, project: { id: project.id, name: project.name } } };
  });
  registerLensAction("productivity", "project-collaborators", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const project = (s.projects.get(userId) || []).find((p) => p.id === params.projectId);
    if (!project) return { ok: false, error: "project not found" };
    const db = ctx?.db || null;
    const collaborators = [...(getShareMap().get(params.projectId) || [])].map((c) => {
      if (c.collaboratorName) return c;
      const idn = lookupUserIdentity(db, c.collaboratorId);
      return idn.displayName ? { ...c, collaboratorName: idn.displayName, collaboratorUsername: idn.username } : c;
    });
    return { ok: true, result: { collaborators, count: collaborators.length } };
  });
  registerLensAction("productivity", "project-unshare", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const project = (s.projects.get(userId) || []).find((p) => p.id === params.projectId);
    if (!project) return { ok: false, error: "project not found" };
    const arr = getShareMap().get(params.projectId) || [];
    const i = arr.findIndex((x) => x.collaboratorId === String(params.collaboratorId));
    if (i < 0) return { ok: false, error: "collaborator not found" };
    arr.splice(i, 1);
    saveProdState();
    return { ok: true, result: { removed: String(params.collaboratorId) } };
  });
  registerLensAction("productivity", "task-assign", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    if (!params.assigneeId) {
      task.assigneeId = null;
      task.assigneeName = null;
    } else {
      // F6: same validation as project-share — an assignee must be a
      // real account when a directory is attached to the call.
      const person = resolvePerson(ctx, pdClean(params.assigneeId, 80));
      if (person.error) return { ok: false, error: person.error };
      task.assigneeId = person.userId;
      task.assigneeName = person.displayName || null;
    }
    saveProdState();
    return {
      ok: true,
      result: {
        task: {
          id: task.id, content: task.content,
          assigneeId: task.assigneeId, assigneeName: task.assigneeName || null,
        },
      },
    };
  });
  registerLensAction("productivity", "task-comment-add", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    const body = pdClean(params.body, 800);
    if (!body) return { ok: false, error: "comment body required" };
    if (!Array.isArray(task.comments)) task.comments = [];
    const authorId = pdAid(ctx);
    // F6: comments carry the author's display name (resolved from the
    // users table) so no surface has to render a raw user id.
    const idn = lookupUserIdentity(ctx?.db || null, authorId);
    const comment = {
      id: pdId("cmt"), body, authorId,
      authorName: idn.displayName || null,
      authorUsername: idn.username || null,
      createdAt: pdNow(),
    };
    task.comments.push(comment);
    saveProdState();
    return { ok: true, result: { comment, commentCount: task.comments.length } };
  });
  registerLensAction("productivity", "task-comments", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    const db = ctx?.db || null;
    const comments = (Array.isArray(task.comments) ? [...task.comments] : []).map((c) => {
      if (c.authorName) return c;
      const idn = lookupUserIdentity(db, c.authorId);
      return idn.displayName ? { ...c, authorName: idn.displayName, authorUsername: idn.username } : c;
    });
    return { ok: true, result: { comments, count: comments.length } };
  });

  // ── Sub-task due dates + priorities (full hierarchy parity) ──────────
  registerLensAction("productivity", "subtask-update", (ctx, _a, params = {}) => {
    const s = getProdState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = findTask(s, pdAid(ctx), params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    const sub = (task.subtasks || []).find((x) => x.id === params.id);
    if (!sub) return { ok: false, error: "subtask not found" };
    // Validate-then-mutate (AUDIT-1 P2-1): a refused subtask update
    // changes nothing, impossible due dates included.
    const next = { ...sub };
    if (params.content != null) {
      const c = pdClean(params.content, 300);
      if (!c) return { ok: false, error: "subtask content required" };
      next.content = c;
    }
    if (params.priority != null) {
      const pr = validPriority(params.priority);
      if (!pr) return { ok: false, error: "priority must be 1-4" };
      next.priority = pr;
    }
    if (params.dueDate !== undefined) {
      if (params.dueDate === null || params.dueDate === "") next.dueDate = null;
      else {
        const d = validCivilDay(pdDay(params.dueDate));
        if (!d) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
        next.dueDate = d;
      }
    }
    if (params.done != null) {
      if (typeof params.done !== "boolean") return { ok: false, error: "done must be true or false" };
      next.done = params.done;
    }
    Object.assign(sub, next);
    saveProdState();
    return { ok: true, result: { subtask: sub } };
  });

  // ── Tickler File layer (redesign) ────────────────────────────────────
  // Honest surface over the same task/project/habit/focus records:
  // counts reconcile on stated bases, recurrence is civil-date math,
  // quick-add is preview-then-confirm, habits carry no streak, goals
  // progress only from recorded milestones/linked tasks, focus logs
  // actual elapsed seconds. Karma/streak macros stay registered for
  // their own tests but are not surfaced here.
  const ticklerState = () => {
    const s = getProdState(); if (!s) return null;
    if (!(s.goals instanceof Map)) s.goals = new Map();
    if (!(s.calendarReminders instanceof Map)) s.calendarReminders = new Map();
    return s;
  };
  const validDay = (v) => (civil(v) ? v : null);
  const enrichTask = (s, userId, t, today) => ({
    ...t,
    labels: t.labels || [], subtasks: t.subtasks || [], notes: t.notes || "",
    projectName: t.projectId ? ((s.projects.get(userId) || []).find((p) => p.id === t.projectId)?.name || null) : null,
    dueState: !t.dueDate ? "none" : t.done ? "done" : t.dueDate < today ? "carried" : t.dueDate === today ? "today" : "upcoming",
    nextDue: t.recurring && t.dueDate && !t.done
      ? advanceDate(t.dueDate, t.recurring, t.recurringAnchorDay || Number(t.dueDate.slice(8, 10))) : null,
  });

  registerLensAction("productivity", "tickler-parse", (_ctx, _a, params = {}) => {
    const parsed = parseQuickAdd(params.text, params.today);
    if (!parsed) return { ok: false, error: "text required" };
    return {
      ok: true,
      result: {
        created: false,
        parsed: {
          content: parsed.content, dueDate: parsed.dueDate, dueTime: parsed.dueTime,
          priority: parsed.priority, projectName: parsed.project, labels: parsed.labels,
          recurring: parsed.recurring, invalidDate: parsed.invalidDate,
          assigneeId: null,
          note: "Preview only — nothing is filed until you confirm. @words are labels, never a person assigned.",
        },
      },
    };
  });

  registerLensAction("productivity", "tickler-add", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const content = pdClean(params.content, 500);
    if (!content) return { ok: false, error: "task content required" };
    let dueDate = null;
    if (params.dueDate) {
      dueDate = validDay(pdDay(params.dueDate));
      if (!dueDate) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
    }
    let recurring = null;
    if (params.recurring) {
      recurring = normRecurring(params.recurring);
      if (!recurring) return { ok: false, error: "unrecognized recurrence pattern" };
      if (!dueDate) return { ok: false, error: "a recurring slip needs a first due date to refile from" };
    }
    let priority = 4;
    if (params.priority != null) {
      priority = Math.round(pdNum(params.priority, NaN));
      if (![1, 2, 3, 4].includes(priority)) return { ok: false, error: "priority must be 1-4" };
    }
    let dueTime = null;
    if (params.dueTime) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(params.dueTime))) return { ok: false, error: "dueTime must be HH:MM" };
      dueTime = String(params.dueTime);
    }
    let projectId = params.projectId ? String(params.projectId) : null;
    if (projectId && !(s.projects.get(userId) || []).some((p) => p.id === projectId)) {
      return { ok: false, error: "project not found" };
    }
    const projectName = pdClean(params.projectName, 120);
    if (!projectId && projectName) {
      const existing = (s.projects.get(userId) || []).find((p) => p.name.toLowerCase() === projectName.toLowerCase());
      if (existing) projectId = existing.id;
      else if (params.createProject === true) {
        const np = { id: pdId("prj"), name: projectName, color: "blue", createdAt: pdNow() };
        pdListB(s.projects, userId).push(np);
        projectId = np.id;
      }
      // else: name was a preview suggestion the user did not confirm
      // creating — file without a project rather than inventing one.
    }
    const task = {
      id: pdId("tsk"), content, projectId, priority, dueDate, dueTime,
      notes: pdClean(params.notes, 2000),
      labels: Array.isArray(params.labels)
        ? [...new Set(params.labels.map((l) => pdClean(l, 40).toLowerCase()).filter(Boolean))].slice(0, 20) : [],
      recurring,
      recurringAnchorDay: recurring && dueDate ? Number(dueDate.slice(8, 10)) : null,
      subtasks: [], assigneeId: null, comments: [],
      done: false, completedAt: null, createdAt: pdNow(), updatedAt: pdNow(),
    };
    pdListB(s.tasks, userId).push(task);
    saveProdState();
    return { ok: true, result: { task: enrichTask(s, userId, task, viewerToday(params)) } };
  });

  registerLensAction("productivity", "tickler-update", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const task = findTask(s, userId, params.id);
    if (!task) return { ok: false, error: "task not found" };
    // Validate-then-mutate (standing check): compute the next state and
    // validate every field before touching the record, so a refused
    // update changes nothing.
    const next = { ...task };
    if (params.content != null) { const c = pdClean(params.content, 500); if (!c) return { ok: false, error: "task content required" }; next.content = c; }
    if (params.notes != null) next.notes = pdClean(params.notes, 2000);
    if (params.priority != null) {
      const p = Math.round(pdNum(params.priority, NaN));
      if (![1, 2, 3, 4].includes(p)) return { ok: false, error: "priority must be 1-4" };
      next.priority = p;
    }
    if (params.dueDate !== undefined) {
      if (params.dueDate === null || params.dueDate === "") next.dueDate = null;
      else {
        const d = validDay(pdDay(params.dueDate));
        if (!d) return { ok: false, error: `"${params.dueDate}" is not a real calendar date` };
        next.dueDate = d;
        if (next.recurring) next.recurringAnchorDay = Number(d.slice(8, 10));
      }
    }
    if (params.dueTime !== undefined) {
      if (params.dueTime === null || params.dueTime === "") next.dueTime = null;
      else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(params.dueTime))) next.dueTime = String(params.dueTime);
      else return { ok: false, error: "dueTime must be HH:MM" };
    }
    if (params.projectId !== undefined) {
      if (params.projectId && !(s.projects.get(userId) || []).some((p) => p.id === params.projectId)) {
        return { ok: false, error: "project not found" };
      }
      next.projectId = params.projectId ? String(params.projectId) : null;
    }
    if (Array.isArray(params.labels)) {
      next.labels = [...new Set(params.labels.map((l) => pdClean(l, 40).toLowerCase()).filter(Boolean))].slice(0, 20);
    }
    if (params.recurring !== undefined) {
      if (params.recurring === null || params.recurring === "") { next.recurring = null; next.recurringAnchorDay = null; }
      else {
        const r = normRecurring(params.recurring);
        if (!r) return { ok: false, error: "unrecognized recurrence pattern" };
        if (!next.dueDate) return { ok: false, error: "a recurring slip needs a first due date to refile from" };
        next.recurring = r;
        next.recurringAnchorDay = Number(next.dueDate.slice(8, 10));
      }
    }
    if (next.recurring && !next.dueDate) {
      return { ok: false, error: "a recurring slip needs a first due date to refile from" };
    }
    next.updatedAt = pdNow();
    Object.assign(task, next);
    saveProdState();
    return { ok: true, result: { task: enrichTask(s, userId, task, viewerToday(params)) } };
  });

  registerLensAction("productivity", "tickler-board", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const today = viewerToday(params);
    const tc = civil(today);
    const all = s.tasks.get(userId) || [];
    const open = all.filter((t) => !t.done);
    const enriched = (t) => enrichTask(s, userId, t, today);
    const sortSlips = (arr) => arr.sort((a, b) =>
      String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999"))
      || String(a.dueTime || "99:99").localeCompare(String(b.dueTime || "99:99"))
      || a.priority - b.priority);
    const dueToday = sortSlips(open.filter((t) => t.dueDate === today).map(enriched));
    const carried = sortSlips(open.filter((t) => t.dueDate && t.dueDate < today).map(enriched));
    const doneToday = all.filter((t) => t.done && (t.completedLocalDate || String(t.completedAt || "").slice(0, 10)) === today);
    const doneSlips = sortSlips(doneToday.map(enriched));
    const dayTabs = Array.from({ length: 31 }, (_, i) => {
      const day = i + 1;
      const date = day <= daysInMonth(tc.y, tc.mo) ? fmtCivil(tc.y, tc.mo, day) : null;
      return {
        day, date, isToday: date === today,
        count: date ? open.filter((t) => t.dueDate === date).length : 0,
        basis: "open slips due that day this month",
      };
    });
    const monthTabs = Array.from({ length: 12 }, (_, i) => {
      const mo = i + 1;
      const prefix = `${tc.y}-${String(mo).padStart(2, "0")}`;
      return {
        month: mo, year: tc.y, isCurrent: mo === tc.mo,
        count: open.filter((t) => String(t.dueDate || "").startsWith(prefix)).length,
      };
    });
    const upcoming = sortSlips(open.filter((t) => t.dueDate && t.dueDate > today).map(enriched));
    const noDate = sortSlips(open.filter((t) => !t.dueDate).map(enriched));
    const projects = (s.projects.get(userId) || []).map((p) => {
      const pts = all.filter((t) => t.projectId === p.id);
      return { ...p, open: pts.filter((t) => !t.done).length, done: pts.filter((t) => t.done).length, total: pts.length };
    });
    return {
      ok: true,
      result: {
        today: {
          date: today, timezone: pdClean(params.timezone, 60) || null,
          slips: [...carried, ...dueToday],
          // Done-today slips stay listed in today's folder (P3-3) so an
          // accidental complete can be reopened in-lens; counted apart
          // from open slips, never folded into the open total.
          doneSlips,
          dueToday: dueToday.length, carriedOver: carried.length,
          openSlips: dueToday.length + carried.length, doneToday: doneToday.length,
          basis: "open slips = due today + carried over from earlier days; done today listed and counted separately",
        },
        dayTabs, monthTabs, upcoming, noDate, projects,
        counts: {
          open: open.length, done: all.filter((t) => t.done).length,
          noDate: noDate.length, upcoming: upcoming.length,
          basis: "open = carried + due today + upcoming + no date",
        },
        savedAt: pdNow(),
      },
    };
  });

  registerLensAction("productivity", "tickler-habits", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = viewerToday(params);
    const habits = (s.habits.get(pdAid(ctx)) || []).map((h) => {
      const set = new Set(h.checkins || []);
      const last14 = Array.from({ length: 14 }, (_, i) => {
        const date = addCivilDays(today, i - 13);
        return { date, done: set.has(date), isToday: date === today };
      });
      return {
        id: h.id, name: h.name, cadence: h.cadence, createdAt: h.createdAt,
        checkins: [...set].sort(), last14,
        doneToday: set.has(today), totalCheckins: set.size,
        note: "Dots are recorded check-ins. Missed a day? Nothing is broken.",
      };
    });
    return { ok: true, result: { habits, count: habits.length } };
  });

  // Future check-ins would fabricate a record; refuse against viewer today.
  registerLensAction("productivity", "tickler-habit-checkin", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const habit = (s.habits.get(pdAid(ctx)) || []).find((h) => h.id === params.id);
    if (!habit) return { ok: false, error: "habit not found" };
    const today = viewerToday(params);
    const date = validDay(pdDay(params.date)) || today;
    if (date > today) return { ok: false, error: "a check-in can't be recorded for a future day" };
    const i = habit.checkins.indexOf(date);
    if (i >= 0) habit.checkins.splice(i, 1); else habit.checkins.push(date);
    saveProdState();
    return { ok: true, result: { id: habit.id, date, done: i < 0, totalCheckins: habit.checkins.length } };
  });

  const goalView = (s, userId, g) => {
    const linked = (g.linkedTaskIds || []).map((id) => findTask(s, userId, id)).filter(Boolean);
    const msDone = (g.milestones || []).filter((m) => m.done).length;
    const linkedDone = linked.filter((t) => t.done).length;
    const total = (g.milestones || []).length + linked.length;
    const done = msDone + linkedDone;
    return {
      ...g,
      linkedTasks: linked.map((t) => ({ id: t.id, content: t.content, done: !!t.done, dueDate: t.dueDate || null })),
      progress: {
        done, total,
        percent: total ? Math.round((done / total) * 100) : null,
        basis: `${msDone} of ${(g.milestones || []).length} milestones recorded done + ${linkedDone} of ${linked.length} linked slips done`,
      },
    };
  };
  registerLensAction("productivity", "goal-create", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const title = pdClean(params.title, 160);
    if (!title) return { ok: false, error: "goal title required" };
    const linkedTaskIds = Array.isArray(params.linkedTaskIds)
      ? params.linkedTaskIds.map(String).filter((id) => findTask(s, userId, id)).slice(0, 50) : [];
    const goal = {
      id: pdId("goal"), title, note: pdClean(params.note, 1000),
      milestones: (Array.isArray(params.milestones) ? params.milestones : [])
        .map((m) => pdClean(typeof m === "string" ? m : m?.title, 160)).filter(Boolean).slice(0, 30)
        .map((t) => ({ id: pdId("ms"), title: t, done: false, doneAt: null })),
      linkedTaskIds, createdAt: pdNow(), updatedAt: pdNow(),
    };
    pdListB(s.goals, userId).push(goal);
    saveProdState();
    return { ok: true, result: { goal: goalView(s, userId, goal) } };
  });
  registerLensAction("productivity", "goal-list", (ctx, _a, _params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const goals = (s.goals.get(userId) || []).map((g) => goalView(s, userId, g));
    return { ok: true, result: { goals, count: goals.length } };
  });
  registerLensAction("productivity", "goal-milestone-toggle", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const goal = (s.goals.get(userId) || []).find((g) => g.id === params.id);
    if (!goal) return { ok: false, error: "goal not found" };
    const ms = (goal.milestones || []).find((m) => m.id === params.milestoneId);
    if (!ms) return { ok: false, error: "milestone not found" };
    ms.done = !ms.done;
    ms.doneAt = ms.done ? pdNow() : null;
    goal.updatedAt = pdNow();
    saveProdState();
    return { ok: true, result: { goal: goalView(s, userId, goal) } };
  });
  registerLensAction("productivity", "goal-update", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const goal = (s.goals.get(userId) || []).find((g) => g.id === params.id);
    if (!goal) return { ok: false, error: "goal not found" };
    if (params.title != null) { const t = pdClean(params.title, 160); if (!t) return { ok: false, error: "goal title required" }; goal.title = t; }
    if (params.note != null) goal.note = pdClean(params.note, 1000);
    if (params.addMilestone) {
      const t = pdClean(params.addMilestone, 160);
      if (t) goal.milestones.push({ id: pdId("ms"), title: t, done: false, doneAt: null });
    }
    if (Array.isArray(params.linkedTaskIds)) {
      goal.linkedTaskIds = params.linkedTaskIds.map(String).filter((id) => findTask(s, userId, id)).slice(0, 50);
    }
    goal.updatedAt = pdNow();
    saveProdState();
    return { ok: true, result: { goal: goalView(s, userId, goal) } };
  });
  registerLensAction("productivity", "goal-delete", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.goals.get(pdAid(ctx)) || [];
    const i = arr.findIndex((g) => g.id === params.id);
    if (i < 0) return { ok: false, error: "goal not found" };
    arr.splice(i, 1);
    saveProdState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("productivity", "focus-log-elapsed", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const seconds = Math.round(pdNum(params.seconds, NaN));
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 12 * 3600) {
      return { ok: false, error: "elapsed seconds must be between 1 and 43200 — log the time that actually passed" };
    }
    const taskId = params.taskId ? String(params.taskId) : null;
    if (taskId && !findTask(s, userId, taskId)) return { ok: false, error: "task not found" };
    const session = {
      id: pdId("foc"), durationSec: seconds, durationMin: Math.round(seconds / 60),
      taskId, taskContent: taskId ? findTask(s, userId, taskId).content : null,
      date: viewerToday(params), at: pdNow(), basis: "actual elapsed time from the focus timer",
    };
    pdListB(s.focusSessions, userId).push(session);
    saveProdState();
    return { ok: true, result: { session } };
  });
  registerLensAction("productivity", "tickler-focus-stats", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = viewerToday(params);
    const sessions = (s.focusSessions.get(pdAid(ctx)) || []).map((x) => ({
      ...x, durationSec: x.durationSec || (x.durationMin || 0) * 60,
    }));
    const todays = sessions.filter((x) => x.date === today);
    return {
      ok: true,
      result: {
        todaySeconds: todays.reduce((a, x) => a + x.durationSec, 0),
        todaySessions: todays.length,
        totalSeconds: sessions.reduce((a, x) => a + x.durationSec, 0),
        totalSessions: sessions.length,
        recent: [...sessions].slice(-10).reverse(),
        basis: "recorded focus sessions only",
      },
    };
  });

  registerLensAction("productivity", "tickler-export", (ctx, _a, _params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const projects = s.projects.get(userId) || [];
    const tasks = (s.tasks.get(userId) || []).map((t) => ({
      content: t.content, dueDate: t.dueDate || null, dueTime: t.dueTime || null,
      priority: t.priority, labels: t.labels || [], recurring: t.recurring || null,
      notes: t.notes || "", done: !!t.done, completedAt: t.completedAt || null,
      projectName: t.projectId ? (projects.find((p) => p.id === t.projectId)?.name || null) : null,
      subtasks: (t.subtasks || []).map((x) => ({ content: x.content, done: !!x.done, dueDate: x.dueDate || null })),
      createdAt: t.createdAt,
    }));
    return {
      ok: true,
      result: {
        exportedAt: pdNow(), tasks,
        projects: projects.map((p) => ({ name: p.name, color: p.color })),
        habits: (s.habits.get(userId) || []).map((h) => ({ name: h.name, cadence: h.cadence, checkins: h.checkins })),
        goals: (s.goals.get(userId) || []).map((g) => goalView(s, userId, g)),
        provenance: "Your recorded slips, projects, habits and goals from the Tickler File. Re-import dedupes on content + due date.",
      },
    };
  });
  registerLensAction("productivity", "tickler-import", (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const rows = Array.isArray(params.tasks) ? params.tasks.slice(0, 500) : null;
    if (!rows) return { ok: false, error: "tasks array required" };
    const existing = new Set((s.tasks.get(userId) || []).map((t) => `${t.content.toLowerCase()}|${t.dueDate || ""}`));
    let added = 0, duplicates = 0;
    const rejected = [];
    rows.forEach((row, index) => {
      const content = pdClean(row?.content, 500);
      if (!content) { rejected.push({ index, reason: "empty content" }); return; }
      let dueDate = null;
      if (row.dueDate) {
        dueDate = validDay(pdDay(row.dueDate));
        if (!dueDate) { rejected.push({ index, reason: `"${row.dueDate}" is not a real calendar date` }); return; }
      }
      const key = `${content.toLowerCase()}|${dueDate || ""}`;
      if (existing.has(key)) { duplicates += 1; return; }
      let recurring = null;
      if (row.recurring) {
        recurring = normRecurring(row.recurring);
        if (!recurring || !dueDate) { rejected.push({ index, reason: "recurring slip needs a recognised pattern and a due date" }); return; }
      }
      let projectId = null;
      const projectName = pdClean(row.projectName, 120);
      if (projectName) {
        let proj = (s.projects.get(userId) || []).find((p) => p.name.toLowerCase() === projectName.toLowerCase());
        if (!proj) { proj = { id: pdId("prj"), name: projectName, color: "blue", createdAt: pdNow() }; pdListB(s.projects, userId).push(proj); }
        projectId = proj.id;
      }
      pdListB(s.tasks, userId).push({
        id: pdId("tsk"), content, projectId,
        priority: [1, 2, 3, 4].includes(Math.round(pdNum(row.priority, 4))) ? Math.round(pdNum(row.priority, 4)) : 4,
        dueDate, dueTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(row.dueTime || "")) ? String(row.dueTime) : null,
        notes: pdClean(row.notes, 2000),
        labels: Array.isArray(row.labels) ? [...new Set(row.labels.map((l) => pdClean(l, 40).toLowerCase()).filter(Boolean))].slice(0, 20) : [],
        recurring, recurringAnchorDay: recurring ? Number(dueDate.slice(8, 10)) : null,
        subtasks: [], assigneeId: null, comments: [],
        done: row.done === true, completedAt: row.done === true ? (row.completedAt || pdNow()) : null,
        createdAt: pdNow(), updatedAt: pdNow(), importedAt: pdNow(),
      });
      existing.add(key);
      added += 1;
    });
    saveProdState();
    return { ok: true, result: { added, duplicates, rejected } };
  });

  // Generic shell Export truth (standing check): provider rows are the
  // caller's OWN records across every productivity bucket; excludeStateLeg
  // keeps the raw productivityLens leg out (it would duplicate rows and
  // carry raw assignee/comment/collaborator ids). Other people's ids are
  // masked — names/roles only. Shares ride only where the caller is the
  // owner (the raw leg could never reach them: keyed by projectId).
  function productivityExportRows(ctx) {
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId) return [];
    const bag = globalThis._concordSTATE?.productivityLens;
    if (!bag) return [];
    const peek = (m) => (m instanceof Map ? m.get(userId) || [] : []);
    const rows = [];
    const push = (type, rec, title, data) => rows.push({
      id: rec.id, title: title || type, type,
      createdAt: rec.createdAt || null, updatedAt: rec.updatedAt || rec.createdAt || null, data,
    });
    for (const t of peek(bag.tasks)) {
      const { assigneeId, comments, ...rest } = t;
      push("task", t, t.content, {
        ...rest,
        assigneeName: t.assigneeName || null,
        comments: (Array.isArray(comments) ? comments : []).map((c) => ({
          body: c.body, authorName: c.authorName || null, createdAt: c.createdAt,
        })),
      });
    }
    for (const p of peek(bag.projects)) push("project", p, p.name, { ...p });
    for (const l of peek(bag.labels)) push("label", l, l.name || "label", { ...l });
    for (const h of peek(bag.habits)) push("habit", h, h.name, { ...h });
    for (const f of peek(bag.focusSessions)) push("focus-session", f, f.taskContent || "Focus session", { ...f });
    for (const g of peek(bag.goals)) push("goal", g, g.title, { ...g });
    for (const r of peek(bag.reminders)) push("reminder", r, r.note || "Reminder", { ...r });
    for (const f of peek(bag.filters)) push("saved-filter", f, f.name || "Saved filter", { ...f });
    for (const c of peek(bag.calendarReminders)) {
      rows.push({ id: `calrem:${c.key}`, title: "Calendar reminder record", type: "calendar-reminder",
        createdAt: c.at || null, updatedAt: c.at || null, data: { ...c } });
    }
    if (bag.projectShares instanceof Map) {
      for (const [projectId, shares] of bag.projectShares) {
        for (const sh of Array.isArray(shares) ? shares : []) {
          if (sh.ownerId !== userId) continue;
          rows.push({ id: sh.id, title: sh.collaboratorName || "Project share", type: "project-share",
            createdAt: sh.sharedAt || null, updatedAt: sh.sharedAt || null,
            data: { projectId, collaboratorName: sh.collaboratorName || null,
              collaboratorUsername: sh.collaboratorUsername || null, role: sh.role, sharedAt: sh.sharedAt } });
        }
      }
    }
    return rows;
  }
  registerLensExportProvider("productivity", productivityExportRows, { excludeStateLeg: true });

  // Calendar due reminder via existing dispatch only. Exactly one
  // Calendar event per slip (AUDIT-1 P2-3): the dedupe basis is
  // slip + dueDate + dueTime + timezone; a date/time/timezone change
  // MOVES the existing event (events-update, else delete+create) so no
  // stale event survives, and slip delete removes it (task-delete).
  // If dispatch is absent or fails, say so — a record here is not a
  // delivered reminder, and a second event is never created to paper
  // over a failed move.
  registerLensAction("productivity", "tickler-calendar-reminder", async (ctx, _a, params = {}) => {
    const s = ticklerState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pdAid(ctx);
    const task = findTask(s, userId, params.taskId);
    if (!task) return { ok: false, error: "task not found" };
    if (!task.dueDate) return { ok: false, error: "this slip has no due date to remind on" };
    if (!civil(task.dueDate)) return { ok: false, error: `"${task.dueDate}" is not a real calendar date` };
    const timezone = params.timezone ? pdClean(params.timezone, 60) : null;
    if (timezone) {
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); }
      catch (_e) { return { ok: false, error: `unknown time zone: ${timezone}` }; }
    }
    const key = `${task.id}|${task.dueDate}|${task.dueTime || ""}|${timezone || ""}`;
    const sent = pdListB(s.calendarReminders, userId);
    const mine = sent.filter((r) => r.taskId === task.id && r.calendarConfirmed && r.eventId);
    const prior = mine[0] || null;
    if (prior && prior.key === key && mine.length === 1) {
      return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId: prior.eventId, note: "Already in Calendar for this slip, date and timezone — not sent twice." } };
    }
    const actions = globalThis.__concordLensActions;
    const callCal = async (name, calParams) => {
      const fn = actions?.get?.(`calendar.${name}`);
      if (typeof fn !== "function") return null;
      try { return await fn(ctx, { data: {} }, calParams); }
      catch (e) { return { ok: false, error: String(e?.message || e) }; }
    };
    const start = task.dueTime ? `${task.dueDate}T${task.dueTime}:00` : task.dueDate;
    const end = task.dueTime
      ? new Date(new Date(start).getTime() + 3600000).toISOString().slice(0, 19)
      : addCivilDays(task.dueDate, 1);
    const eventParams = {
      title: `Tickler: ${task.content}`,
      description: `Filed in Productivity Tickler File${timezone ? ` (${timezone})` : ""}. Open /lenses/productivity`,
      start, end, allDay: !task.dueTime,
      tz: timezone || undefined,
    };
    const recordOnly = (note) => ({ ok: true, result: { calendarConfirmed: false, deduped: false, note } });
    if (typeof actions?.get?.("calendar.events-create") !== "function"
        && typeof actions?.get?.("calendar.events-update") !== "function") {
      return recordOnly(prior
        ? "Calendar dispatch is not available here — the existing Calendar event was not moved and no new reminder was sent."
        : "Calendar dispatch is not available here — this is a record only, no reminder was sent.");
    }
    let eventId = null;
    let moved = false;
    if (prior && prior.key !== key) {
      // Filing changed: move the one existing event. Legacy duplicate
      // records (pre-fix) collapse: extras are deleted best-effort.
      const upd = await callCal("events-update", { id: prior.eventId, ...eventParams });
      if (upd?.ok) {
        eventId = prior.eventId;
        moved = true;
      } else if (upd && /not found/i.test(String(upd.error || ""))) {
        // The event is gone from Calendar (deleted there) — creating
        // one fresh event restores exactly-one, it does not duplicate.
        const created = await callCal("events-create", eventParams);
        if (created?.ok) { eventId = created.result?.event?.id || created.result?.id || null; moved = true; }
      } else {
        const del = await callCal("events-delete", { id: prior.eventId });
        if (del?.ok) {
          const created = await callCal("events-create", eventParams);
          if (created?.ok) { eventId = created.result?.event?.id || created.result?.id || null; moved = true; }
        }
      }
      if (!eventId) {
        return recordOnly("Calendar did not confirm moving the existing reminder event — no second event was created and the filing record is unchanged.");
      }
      for (const extra of mine.slice(1)) {
        await callCal("events-delete", { id: extra.eventId });
      }
    } else if (prior) {
      // Same key but legacy duplicates exist: keep one, remove extras.
      eventId = prior.eventId;
      for (const extra of mine.slice(1)) {
        await callCal("events-delete", { id: extra.eventId });
      }
      const keptSame = sent.filter((r) => r.taskId !== task.id);
      keptSame.push({ ...prior });
      s.calendarReminders.set(userId, keptSame);
      saveProdState();
      return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId, note: "Already in Calendar for this slip, date and timezone — duplicate reminder events were removed, not sent twice." } };
    } else {
      const created = await callCal("events-create", eventParams);
      if (!created?.ok) {
        return recordOnly(`Calendar did not confirm (${String(created?.error || "dispatch unavailable").slice(0, 120)}) — no reminder was sent.`);
      }
      eventId = created.result?.event?.id || created.result?.id || null;
      if (!eventId) return recordOnly("Calendar did not return an event — no reminder was confirmed.");
    }
    // One record per slip, at the current filing.
    const kept = sent.filter((r) => r.taskId !== task.id);
    kept.push({ key, taskId: task.id, eventId, dueDate: task.dueDate, dueTime: task.dueTime || null, timezone, calendarConfirmed: true, at: pdNow() });
    s.calendarReminders.set(userId, kept);
    saveProdState();
    return {
      ok: true,
      result: {
        calendarConfirmed: true, deduped: false, moved, eventId,
        note: moved
          ? "Calendar reminder moved to the slip's current date and timezone — still exactly one event. In-app reminder only — no push notification is claimed."
          : "In Calendar for the due date. In-app reminder only — no push notification is claimed.",
      },
    };
  });
}

// server/domains/education.js
// Domain actions for education: grading, attendance, progress tracking, schedule conflicts.

import { getCourse as rrGetCourse, completeLesson as rrComplete, issueCertificate as rrIssue, verifyCertificate as rrVerify, isEnrolled as rrIsEnrolled } from "../lib/reading-room.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerEducationActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // FAIL-CLOSED numeric coercion: any NaN/Infinity/garbage → a finite fallback,
  // so a poisoned score/maxScore/unit can never leak Infinity/NaN into a
  // computed grade %, completion %, or GPA. The calculator never lies.
  function eduFinite(v, fallback = 0) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * gradeCalculation
   * Compute weighted grades from assignment categories and scores.
   * artifact.data.students: [{ studentId, name, grades: [{ category, name, score, maxScore }] }]
   * artifact.data.weightScheme: [{ category, weight }] — weights should sum to 100
   * params.studentId — optional single student filter
   */
  registerLensAction("education", "gradeCalculation", (ctx, artifact, params) => {
  try {
    const students = requireList(artifact.data.students, "students");
    if (!Array.isArray(students)) return students;
    const weightScheme = requireList(artifact.data.weightScheme || params.weightScheme, "weightScheme");
    if (!Array.isArray(weightScheme)) return weightScheme;
    const targetId = params.studentId || null;
    const gradeScale = params.gradeScale || [
      { min: 93, letter: "A" }, { min: 90, letter: "A-" },
      { min: 87, letter: "B+" }, { min: 83, letter: "B" }, { min: 80, letter: "B-" },
      { min: 77, letter: "C+" }, { min: 73, letter: "C" }, { min: 70, letter: "C-" },
      { min: 67, letter: "D+" }, { min: 63, letter: "D" }, { min: 60, letter: "D-" },
      { min: 0, letter: "F" },
    ];

    const subset = targetId
      ? students.filter((s) => s.studentId === targetId)
      : students;

    // Build weight map, defaulting to equal weights if not provided
    const weightMap = {};
    if (weightScheme.length > 0) {
      for (const w of weightScheme) weightMap[w.category] = Math.max(0, eduFinite(w.weight, 0));
    } else {
      const categories = [...new Set(subset.flatMap((s) => (s.grades || []).map((g) => g.category)))];
      const equalWeight = categories.length > 0 ? 100 / categories.length : 100;
      for (const cat of categories) weightMap[cat] = equalWeight;
    }

    function toLetter(pct) {
      for (const g of gradeScale) {
        if (pct >= g.min) return g.letter;
      }
      return "F";
    }

    const results = subset.map((student) => {
      const grades = student.grades || [];
      const byCategory = {};

      for (const grade of grades) {
        const cat = grade.category || "uncategorized";
        if (!byCategory[cat]) byCategory[cat] = { scores: [], maxScores: [] };
        byCategory[cat].scores.push(Math.max(0, eduFinite(grade.score, 0)));
        byCategory[cat].maxScores.push(Math.max(0, eduFinite(grade.maxScore, 100)));
      }

      let weightedTotal = 0;
      let totalWeight = 0;
      const categoryBreakdown = [];

      for (const [cat, data] of Object.entries(byCategory)) {
        const totalScore = data.scores.reduce((s, v) => s + v, 0);
        const totalMax = data.maxScores.reduce((s, v) => s + v, 0);
        const pct = totalMax > 0 ? (totalScore / totalMax) * 100 : 0;
        const weight = weightMap[cat] || 0;

        weightedTotal += pct * (weight / 100);
        totalWeight += weight;

        categoryBreakdown.push({
          category: cat,
          assignmentCount: data.scores.length,
          earnedPoints: Math.round(totalScore * 100) / 100,
          possiblePoints: Math.round(totalMax * 100) / 100,
          categoryPct: Math.round(pct * 100) / 100,
          weight,
        });
      }

      // Normalize if weights don't sum to 100
      const finalPct = totalWeight > 0 ? (weightedTotal / totalWeight) * 100 : weightedTotal;
      const roundedPct = Math.round(finalPct * 100) / 100;

      return {
        studentId: student.studentId,
        name: student.name,
        weightedPct: roundedPct,
        letterGrade: toLetter(roundedPct),
        totalAssignments: grades.length,
        categoryBreakdown,
      };
    });

    // Class statistics
    const pcts = results.map((r) => r.weightedPct);
    const classAvg = pcts.length > 0 ? Math.round((pcts.reduce((s, v) => s + v, 0) / pcts.length) * 100) / 100 : 0;
    const classMedian = pcts.length > 0
      ? (() => {
          const sorted = pcts.slice().sort((a, b) => a - b);
          const mid = Math.floor(sorted.length / 2);
          return sorted.length % 2 !== 0 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
        })()
      : 0;
    const classHigh = pcts.length > 0 ? Math.max(...pcts) : 0;
    const classLow = pcts.length > 0 ? Math.min(...pcts) : 0;

    const report = {
      generatedAt: new Date().toISOString(),
      studentsGraded: results.length,
      weightScheme: Object.entries(weightMap).map(([cat, w]) => ({ category: cat, weight: w })),
      classStats: { average: classAvg, median: classMedian, high: classHigh, low: classLow },
      students: results.sort((a, b) => b.weightedPct - a.weightedPct),
    };

    artifact.data.gradeReport = report;
    rememberBench(ctx, { grade: report });

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * attendanceReport
   * Generate an attendance summary.
   * artifact.data.attendance: [{ studentId, name, records: [{ date, status }] }]
   * status: "present", "absent", "tardy", "excused"
   * params.startDate, params.endDate — optional period filter
   */
  registerLensAction("education", "attendanceReport", (_ctx, artifact, params) => {
  try {
    const attendance = requireList(artifact.data.attendance, "attendance");
    if (!Array.isArray(attendance)) return attendance;
    const startDate = params.startDate ? new Date(params.startDate) : null;
    const endDate = params.endDate ? new Date(params.endDate) : null;

    const studentSummaries = attendance.map((student) => {
      let records = student.records || [];
      if (startDate || endDate) {
        records = records.filter((r) => {
          const d = new Date(r.date);
          if (startDate && d < startDate) return false;
          if (endDate && d > endDate) return false;
          return true;
        });
      }

      const counts = { present: 0, absent: 0, tardy: 0, excused: 0 };
      for (const r of records) {
        const s = (r.status || "present").toLowerCase();
        if (counts[s] !== undefined) counts[s]++;
        else counts.present++;
      }

      const totalDays = records.length;
      const attendancePct = totalDays > 0
        ? Math.round(((counts.present + counts.tardy) / totalDays) * 10000) / 100
        : 100;

      // Consecutive absences
      let maxConsecutiveAbsent = 0;
      let currentStreak = 0;
      const sorted = records.slice().sort((a, b) => new Date(a.date) - new Date(b.date));
      for (const r of sorted) {
        if (r.status === "absent") {
          currentStreak++;
          maxConsecutiveAbsent = Math.max(maxConsecutiveAbsent, currentStreak);
        } else {
          currentStreak = 0;
        }
      }

      return {
        studentId: student.studentId,
        name: student.name,
        totalDays,
        ...counts,
        attendancePct,
        maxConsecutiveAbsent,
        atRisk: attendancePct < 90 || maxConsecutiveAbsent >= 3,
      };
    });

    const totalStudents = studentSummaries.length;
    const atRiskStudents = studentSummaries.filter((s) => s.atRisk);
    const overallRate = totalStudents > 0
      ? Math.round((studentSummaries.reduce((s, st) => s + st.attendancePct, 0) / totalStudents) * 100) / 100
      : 100;

    const report = {
      generatedAt: new Date().toISOString(),
      period: {
        start: startDate ? startDate.toISOString().split("T")[0] : "all-time",
        end: endDate ? endDate.toISOString().split("T")[0] : "current",
      },
      totalStudents,
      overallAttendanceRate: overallRate,
      atRiskCount: atRiskStudents.length,
      students: studentSummaries.sort((a, b) => a.attendancePct - b.attendancePct),
      atRiskStudents: atRiskStudents.map((s) => ({ studentId: s.studentId, name: s.name, attendancePct: s.attendancePct })),
    };

    artifact.data.attendanceReport = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * progressTrack
   * Calculate percentage completion toward a certification or program goal.
   * artifact.data.requirements: [{ requirementId, name, type, requiredUnits }]
   * artifact.data.completions: [{ requirementId, completedUnits, completedDate }]
   */
  registerLensAction("education", "progressTrack", (ctx, artifact, params) => {
  try {
    const requirements = requireList(artifact.data.requirements, "requirements");
    if (!Array.isArray(requirements)) return requirements;
    const completions = requireList(artifact.data.completions, "completions");
    if (!Array.isArray(completions)) return completions;

    // Build completions map
    const completionMap = {};
    for (const c of completions) {
      if (!completionMap[c.requirementId]) completionMap[c.requirementId] = 0;
      completionMap[c.requirementId] += Math.max(0, eduFinite(c.completedUnits, 0));
    }

    let totalRequired = 0;
    let totalCompleted = 0;

    const details = requirements.map((req) => {
      const required = Math.max(0.0001, eduFinite(req.requiredUnits, 1) || 1);
      const completed = Math.max(0, Math.min(completionMap[req.requirementId] || 0, required));
      const pct = Math.round((completed / required) * 10000) / 100;

      totalRequired += required;
      totalCompleted += completed;

      return {
        requirementId: req.requirementId,
        name: req.name,
        type: req.type || "general",
        requiredUnits: required,
        completedUnits: Math.round(completed * 100) / 100,
        remainingUnits: Math.round((required - completed) * 100) / 100,
        completionPct: pct,
        complete: pct >= 100,
      };
    });

    const overallPct = totalRequired > 0 ? Math.round((totalCompleted / totalRequired) * 10000) / 100 : 0;
    const completedReqs = details.filter((d) => d.complete).length;
    const incompleteReqs = details.filter((d) => !d.complete);

    // Estimated completion: if we know a start date and current progress
    let estimatedCompletionDate = null;
    if (params.startDate && overallPct > 0 && overallPct < 100) {
      const start = new Date(params.startDate);
      const elapsed = Date.now() - start.getTime();
      const totalEstimated = elapsed / (overallPct / 100);
      estimatedCompletionDate = new Date(start.getTime() + totalEstimated).toISOString().split("T")[0];
    }

    const result = {
      generatedAt: new Date().toISOString(),
      overallCompletionPct: overallPct,
      totalRequirements: requirements.length,
      completedRequirements: completedReqs,
      remainingRequirements: incompleteReqs.length,
      estimatedCompletionDate,
      details: details.sort((a, b) => a.completionPct - b.completionPct),
    };

    artifact.data.progressReport = result;
    rememberBench(ctx, { prog: result });

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * generateReportCard
   * Aggregate grades by subject, compute GPA, and determine honor roll status.
   * artifact.data.grades: [{ subject, assignment, score, maxScore, credits }]
   * artifact.data.studentName — student name
   * params.honorRollThreshold (default 3.5), params.highHonorsThreshold (default 3.8)
   */
  registerLensAction("education", "generateReportCard", (_ctx, artifact, params) => {
  try {
    const rawGrades = artifact.data.grades;
    if (rawGrades != null && !Array.isArray(rawGrades)) {
      return { ok: false, error: "invalid_grades", message: "grades must be an array" };
    }
    const grades = Array.isArray(rawGrades) ? rawGrades : [];
    const honorRollThreshold = params.honorRollThreshold || 3.5;
    const highHonorsThreshold = params.highHonorsThreshold || 3.8;

    const gradeScale = [
      { min: 93, letter: "A", gpa: 4.0 }, { min: 90, letter: "A-", gpa: 3.7 },
      { min: 87, letter: "B+", gpa: 3.3 }, { min: 83, letter: "B", gpa: 3.0 }, { min: 80, letter: "B-", gpa: 2.7 },
      { min: 77, letter: "C+", gpa: 2.3 }, { min: 73, letter: "C", gpa: 2.0 }, { min: 70, letter: "C-", gpa: 1.7 },
      { min: 67, letter: "D+", gpa: 1.3 }, { min: 63, letter: "D", gpa: 1.0 }, { min: 60, letter: "D-", gpa: 0.7 },
      { min: 0, letter: "F", gpa: 0.0 },
    ];

    function toLetterAndGpa(pct) {
      for (const g of gradeScale) {
        if (pct >= g.min) return { letter: g.letter, gpa: g.gpa };
      }
      return { letter: "F", gpa: 0.0 };
    }

    // Aggregate by subject
    const bySubject = {};
    for (const g of grades) {
      const subj = g.subject || "General";
      if (!bySubject[subj]) bySubject[subj] = { earned: 0, possible: 0, credits: g.credits || 1, count: 0 };
      bySubject[subj].earned += Math.max(0, eduFinite(g.score, 0));
      bySubject[subj].possible += Math.max(0, eduFinite(g.maxScore, 100));
      bySubject[subj].count++;
      if (g.credits != null) bySubject[subj].credits = Math.max(0, eduFinite(g.credits, 1)) || 1;
    }

    let totalGpaPoints = 0;
    let totalCredits = 0;
    const subjects = [];

    for (const [name, data] of Object.entries(bySubject)) {
      const pct = data.possible > 0 ? (data.earned / data.possible) * 100 : 0;
      const roundedPct = Math.round(pct * 100) / 100;
      const { letter, gpa } = toLetterAndGpa(roundedPct);
      const credits = data.credits;
      totalGpaPoints += gpa * credits;
      totalCredits += credits;

      subjects.push({
        subject: name,
        assignments: data.count,
        earnedPoints: Math.round(data.earned * 100) / 100,
        possiblePoints: Math.round(data.possible * 100) / 100,
        percentage: roundedPct,
        letterGrade: letter,
        gpa,
        credits,
      });
    }

    const cumulativeGpa = totalCredits > 0 ? Math.round((totalGpaPoints / totalCredits) * 100) / 100 : 0;
    let honorRoll = "none";
    if (cumulativeGpa >= highHonorsThreshold) honorRoll = "high-honors";
    else if (cumulativeGpa >= honorRollThreshold) honorRoll = "honor-roll";

    const result = {
      generatedAt: new Date().toISOString(),
      studentName: artifact.data.studentName || artifact.title,
      totalSubjects: subjects.length,
      totalAssignments: grades.length,
      cumulativeGpa,
      honorRoll,
      subjects: subjects.sort((a, b) => b.gpa - a.gpa),
    };

    artifact.data.reportCard = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * scheduleConflict
   * Detect overlapping schedule entries.
   * artifact.data.schedules: [{ id, title, day, startTime, endTime, room, instructor }]
   * startTime/endTime in "HH:MM" 24-hour format
   */
  registerLensAction("education", "scheduleConflict", (_ctx, artifact, _params) => {
  try {
    const schedules = requireList(artifact.data.schedules, "schedules");
    if (!Array.isArray(schedules)) return schedules;

    function timeToMinutes(t) {
      const [h, m] = (t || "0:00").split(":").map(Number);
      return h * 60 + (m || 0);
    }

    function overlaps(a, b) {
      return a.startMin < b.endMin && b.startMin < a.endMin;
    }

    // Prepare entries
    const entries = schedules.map((s) => ({
      ...s,
      startMin: timeToMinutes(s.startTime),
      endMin: timeToMinutes(s.endTime),
    }));

    const conflicts = [];
    const seen = new Set();

    // Group by day, then check each pair
    const byDay = {};
    for (const entry of entries) {
      const day = entry.day || "unknown";
      if (!byDay[day]) byDay[day] = [];
      byDay[day].push(entry);
    }

    for (const [day, dayEntries] of Object.entries(byDay)) {
      for (let i = 0; i < dayEntries.length; i++) {
        for (let j = i + 1; j < dayEntries.length; j++) {
          const a = dayEntries[i];
          const b = dayEntries[j];

          if (!overlaps(a, b)) continue;

          // Determine conflict type
          const conflictTypes = [];
          if (a.room && b.room && a.room === b.room) conflictTypes.push("room");
          if (a.instructor && b.instructor && a.instructor === b.instructor) conflictTypes.push("instructor");
          if (conflictTypes.length === 0) conflictTypes.push("time-overlap");

          const key = [a.id, b.id].sort().join("-");
          if (seen.has(key)) continue;
          seen.add(key);

          conflicts.push({
            day,
            conflictType: conflictTypes,
            entryA: { id: a.id, title: a.title, startTime: a.startTime, endTime: a.endTime, room: a.room, instructor: a.instructor },
            entryB: { id: b.id, title: b.title, startTime: b.startTime, endTime: b.endTime, room: b.room, instructor: b.instructor },
            overlapMinutes: Math.min(a.endMin, b.endMin) - Math.max(a.startMin, b.startMin),
          });
        }
      }
    }

    const result = {
      checkedAt: new Date().toISOString(),
      totalEntries: schedules.length,
      conflictsFound: conflicts.length,
      conflicts: conflicts.sort((a, b) => b.overlapMinutes - a.overlapMinutes),
      conflictFree: conflicts.length === 0,
    };

    artifact.data.scheduleConflicts = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Parity-sprint macros: Anki SM-2 / Khanmigo Socratic / Quizlet Magic Notes ───

  function getEduState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.educationLens) STATE.educationLens = {};
    const s = STATE.educationLens;
    // decks/cards (flashcards) are genuinely personal — stay userId → item[].
    if (!(s.decks instanceof Map)) s.decks = new Map();   // userId → deck[]
    if (!(s.cards instanceof Map)) s.cards = new Map();   // userId → card[]
    // courses/discussions/cohorts are the shared multi-tenant catalog
    // (migration 363) — in-memory fallback keeps them GLOBAL (id → item),
    // never per-user, so cross-user visibility holds even without ctx.db.
    // Defensively re-initialized per-key (not just "if no educationLens at
    // all") because several test files pre-seed a partial
    // `educationLens: { decks, cards }` object directly.
    if (!(s.courses instanceof Map)) s.courses = new Map();
    if (!(s.discussions instanceof Map)) s.discussions = new Map();
    if (!(s.cohorts instanceof Map)) s.cohorts = new Map();
    if (!(s.bench instanceof Map)) s.bench = new Map();
    return s;
  }

  // Last grade report, progress report, and class-DTU id for this account.
  // The bench panel reads this on mount so a leave-and-return keeps the output.
  function rememberBench(ctx, patch) {
    const s = getEduState();
    if (!s) return;
    const userId = eduActor(ctx);
    const prev = s.bench.get(userId) || {};
    s.bench.set(userId, { ...prev, ...patch });
    saveStateIfAvailable();
  }

  // ─── Shared multi-tenant catalog store (migration 363) ────────────
  // Courses/discussions/cohorts are the ONE shared surface in this domain —
  // a real cross-user catalog with ownership-gated mutation. Assignments
  // and their submissions are course-scoped too (keyed by courseId, not
  // the caller) so an enrolled learner can submit work the author can
  // see. Everything else (decks, skills, enrollments, notes, exercises)
  // stays a personal per-user bucket via ensureEduBucket below.
  //
  // Same db-or-memory facade pattern as domains/tournaments.js (mig 360):
  // when ctx.db is reachable and the edu_courses table exists, every
  // read/write goes through real SQL (durable across restarts); otherwise
  // a process-global (not per-user) in-memory Map backs the same
  // interface, so cross-user visibility holds in both modes — only
  // restart-durability differs.
  function getEduDb(ctx) {
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    if (!db) return null;
    try { db.prepare("SELECT 1 FROM edu_courses LIMIT 1").get(); }
    catch { return null; }
    return db;
  }
  function safeParseArrayEdu(json) {
    try { const v = JSON.parse(json); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }

  // ── courses ─────────────────────────────────────────────────────
  function rowToCourse(r) {
    return {
      id: r.id, authorId: r.author_id, title: r.title,
      description: r.description || "", category: r.category || "general",
      level: r.level || "beginner", durationHours: r.duration_hours || 0,
      instructor: r.instructor || "", institution: r.institution || "",
      kind: r.kind || "course", status: r.status || "published",
      lessons: safeParseArrayEdu(r.lessons_json),
      enrollmentCount: r.enrollment_count || 0, rating: r.rating || 0,
      createdAt: r.created_at,
      extra: (() => { try { const x = JSON.parse(r.extra_json || "{}"); return x && typeof x === "object" ? x : {}; } catch { return {}; } })(),
    };
  }
  function courseToParams(c) {
    return {
      id: c.id, author_id: c.authorId, title: c.title,
      description: c.description || "", category: c.category || "general",
      level: c.level || "beginner", duration_hours: Number(c.durationHours) || 0,
      instructor: c.instructor || "", institution: c.institution || "",
      kind: c.kind || "course", status: c.status || "published",
      enrollment_count: Number(c.enrollmentCount) || 0, rating: Number(c.rating) || 0,
      lessons_json: JSON.stringify(Array.isArray(c.lessons) ? c.lessons : []),
      created_at: c.createdAt,
      extra_json: JSON.stringify(c.extra && typeof c.extra === "object" ? c.extra : {}),
    };
  }
  const UPSERT_COURSE_SQL = `
    INSERT INTO edu_courses
      (id, author_id, title, description, category, level, duration_hours,
       instructor, institution, kind, status, enrollment_count, rating,
       lessons_json, created_at, extra_json)
    VALUES
      (@id, @author_id, @title, @description, @category, @level, @duration_hours,
       @instructor, @institution, @kind, @status, @enrollment_count, @rating,
       @lessons_json, @created_at, @extra_json)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title, description = excluded.description,
      category = excluded.category, level = excluded.level,
      duration_hours = excluded.duration_hours, instructor = excluded.instructor,
      institution = excluded.institution, kind = excluded.kind, status = excluded.status,
      enrollment_count = excluded.enrollment_count, rating = excluded.rating,
      lessons_json = excluded.lessons_json, extra_json = excluded.extra_json
  `;
  function dbCourseStore(db) {
    return {
      listAll() { return db.prepare("SELECT id, author_id, title, description, category, level, duration_hours, instructor, institution, kind, status, enrollment_count, rating, lessons_json, created_at, extra_json FROM edu_courses ORDER BY rowid ASC").all().map(rowToCourse); },
      get(id) { const r = db.prepare("SELECT * FROM edu_courses WHERE id = ?").get(id); return r ? rowToCourse(r) : null; },
      put(c) { db.prepare(UPSERT_COURSE_SQL).run(courseToParams(c)); },
      delete(id) { db.prepare("DELETE FROM edu_courses WHERE id = ?").run(id); },
    };
  }
  function memCourseStore(s) {
    return {
      listAll() { return [...s.courses.values()]; },
      get(id) { return s.courses.get(id) || null; },
      put(c) { s.courses.set(c.id, c); },
      delete(id) { s.courses.delete(id); },
    };
  }
  function courseStore(ctx, s) {
    const db = getEduDb(ctx);
    return db ? dbCourseStore(db) : memCourseStore(s);
  }
  // A caller may always see their OWN courses (draft or published); anyone
  // else only sees `status === 'published'`. Keeps a draft genuinely
  // private to its author until they publish it.
  function courseVisibleTo(course, userId) {
    return !!course && (course.status === "published" || course.authorId === userId);
  }

  // Course-scoped records (cohorts, discussion posts) follow their course:
  // a draft/private course's records are seen only by the course author and
  // learners enrolled in it. Records with no course stay listed. Records
  // whose course id doesn't resolve (deleted, or never existed) are kept to
  // their own author, so deleting a draft course never publishes its
  // cohorts or posts. A record's own author always sees it.
  function courseRecordsVisibleTo(ctx, s, courseId, userId) {
    if (!courseId) return true;
    const course = courseStore(ctx, s).get(String(courseId));
    if (!course) return false;
    if (courseVisibleTo(course, userId)) return true;
    if (!userId || userId === "anon") return false;
    const mine = s.enrollments instanceof Map ? s.enrollments.get(userId) : null;
    return Array.isArray(mine) && mine.some(e => e && e.courseId === course.id);
  }
  function courseVisibilityFilter(ctx, s, userId) {
    const memo = new Map();
    return (courseId) => {
      const key = courseId ? String(courseId) : "";
      if (!memo.has(key)) memo.set(key, courseRecordsVisibleTo(ctx, s, key, userId));
      return memo.get(key);
    };
  }

  // Public stand-in for a user id. Raw ids stay on the stored row.
  // displayName comes from the users table when it is a real name;
  // otherwise a role label. Neither value is the id itself.
  function actorIdentity(ctx, viewerId, rawId, label) {
    const id = rawId == null ? "" : String(rawId);
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    let displayName = null;
    try {
      const ident = lookupUserIdentity(db, id);
      const display = typeof ident?.displayName === "string" ? ident.displayName.trim() : "";
      if (display && display !== id) displayName = display;
    } catch { /* name lookup is best-effort; the label still hides the id */ }
    const view = { isMine: id !== "" && id === String(viewerId) };
    if (displayName) view.displayName = displayName;
    else view.label = label;
    return view;
  }
  function viewCourse(ctx, viewerId, course) {
    if (!course) return course;
    const { authorId, extra, ...rest } = course;
    const isAuthor = viewerId && viewerId === authorId;
    // A lesson's check answers never leave the server, whoever asks; a
    // reading's text goes only to the author (the Reading Room's lesson
    // view serves it to learners who are entitled to it).
    const lessons = (rest.lessons || []).map((l) => {
      const { check, body, ...lr } = l || {};
      return { ...lr, hasBody: !!body, checkQuestions: Array.isArray(check?.questions) ? check.questions.length : 0, ...(isAuthor && body ? { body } : {}) };
    });
    return { ...rest, lessons, priceCC: Number(extra?.priceCC) || 0, author: actorIdentity(ctx, viewerId, authorId, "Instructor") };
  }
  function viewDiscussion(ctx, viewerId, post) {
    if (!post) return post;
    const { author, voters, ...rest } = post;
    let upvotedByMe = Array.isArray(voters) && voters.includes(viewerId);
    if (!upvotedByMe && viewerId) {
      const db = getEduDb(ctx);
      if (db) { try { upvotedByMe = !!db.prepare("SELECT 1 FROM edu_discussion_votes WHERE post_id = ? AND user_id = ?").get(post.id, viewerId); } catch { /* pre-517 DB */ } }
    }
    return { ...rest, author: actorIdentity(ctx, viewerId, author, "Learner"), mine: author === viewerId, upvotedByMe };
  }
  function viewCohort(ctx, viewerId, cohort) {
    if (!cohort) return cohort;
    const { authorId, roster, ...rest } = cohort;
    return {
      ...rest,
      author: actorIdentity(ctx, viewerId, authorId, "Instructor"),
      rosterCount: Array.isArray(roster) ? roster.length : 0,
    };
  }

  // ── discussions (course-scoped forum posts; open-post, no author gate
  //    beyond what already existed) ───────────────────────────────
  function rowToDiscussion(r) {
    return {
      id: r.id, courseId: r.course_id, text: r.text, replyTo: r.reply_to || null, author: r.author_id,
      upvotes: r.upvotes || 0, createdAt: r.created_at,
      lessonId: r.lesson_id || null, timestampSec: r.timestamp_sec ?? null, acceptedId: r.accepted_id || null,
    };
  }
  // Pre-517 databases have no lesson/timestamp/accepted columns; write what
  // the table holds.
  const _discCols = new WeakMap();
  function discussionHasLessonCols(db) {
    if (!_discCols.has(db)) {
      let ok = false;
      try { ok = db.prepare("PRAGMA table_info(edu_discussions)").all().some((c) => c.name === "lesson_id"); } catch { ok = false; }
      _discCols.set(db, ok);
    }
    return _discCols.get(db);
  }
  function dbDiscussionStore(db) {
    const rich = discussionHasLessonCols(db);
    const sql = rich
      ? `INSERT INTO edu_discussions (id, course_id, author_id, text, reply_to, upvotes, created_at, lesson_id, timestamp_sec, accepted_id)
         VALUES (@id, @course_id, @author_id, @text, @reply_to, @upvotes, @created_at, @lesson_id, @timestamp_sec, @accepted_id)
         ON CONFLICT(id) DO UPDATE SET upvotes = excluded.upvotes, accepted_id = excluded.accepted_id`
      : `INSERT INTO edu_discussions (id, course_id, author_id, text, reply_to, upvotes, created_at)
         VALUES (@id, @course_id, @author_id, @text, @reply_to, @upvotes, @created_at)
         ON CONFLICT(id) DO UPDATE SET upvotes = excluded.upvotes`;
    const params = (d) => {
      const base = { id: d.id, course_id: d.courseId, author_id: d.author, text: d.text, reply_to: d.replyTo || null, upvotes: Number(d.upvotes) || 0, created_at: d.createdAt };
      return rich ? { ...base, lesson_id: d.lessonId || null, timestamp_sec: d.timestampSec ?? null, accepted_id: d.acceptedId || null } : base;
    };
    return {
      listByCourse(courseId) { return db.prepare("SELECT * FROM edu_discussions WHERE course_id = ? ORDER BY rowid ASC").all(courseId).map(rowToDiscussion); },
      listAll() { return db.prepare("SELECT * FROM edu_discussions ORDER BY rowid ASC").all().map(rowToDiscussion); },
      get(id) { const r = db.prepare("SELECT * FROM edu_discussions WHERE id = ?").get(id); return r ? rowToDiscussion(r) : null; },
      put(d) { db.prepare(sql).run(params(d)); },
    };
  }
  function memDiscussionStore(s) {
    return {
      listByCourse(courseId) { return [...s.discussions.values()].filter(d => d.courseId === courseId); },
      listAll() { return [...s.discussions.values()]; },
      get(id) { return s.discussions.get(id) || null; },
      put(d) { s.discussions.set(d.id, d); },
    };
  }
  function discussionStore(ctx, s) {
    const db = getEduDb(ctx);
    return db ? dbDiscussionStore(db) : memDiscussionStore(s);
  }

  // ── cohorts (course-scoped live classroom sessions; open-join, but
  //    status transitions gated to the scheduling author) ────────────
  function rowToCohort(r) {
    return {
      id: r.id, courseId: r.course_id || null, authorId: r.author_id,
      title: r.title, instructor: r.instructor, scheduledAt: r.scheduled_at,
      durationMin: r.duration_min || 60, capacity: r.capacity || 30,
      status: r.status || "scheduled", roster: safeParseArrayEdu(r.roster_json),
      agenda: r.agenda || "", startedAt: r.started_at || null, endedAt: r.ended_at || null,
      createdAt: r.created_at,
    };
  }
  function cohortToParams(c) {
    return {
      id: c.id, course_id: c.courseId || null, author_id: c.authorId,
      title: c.title, instructor: c.instructor, scheduled_at: c.scheduledAt,
      duration_min: Number(c.durationMin) || 60, capacity: Number(c.capacity) || 30,
      status: c.status || "scheduled", roster_json: JSON.stringify(Array.isArray(c.roster) ? c.roster : []),
      agenda: c.agenda || "", started_at: c.startedAt || null, ended_at: c.endedAt || null,
      created_at: c.createdAt,
    };
  }
  const UPSERT_COHORT_SQL = `
    INSERT INTO edu_cohorts
      (id, course_id, author_id, title, instructor, scheduled_at, duration_min,
       capacity, status, roster_json, agenda, started_at, ended_at, created_at)
    VALUES
      (@id, @course_id, @author_id, @title, @instructor, @scheduled_at, @duration_min,
       @capacity, @status, @roster_json, @agenda, @started_at, @ended_at, @created_at)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status, roster_json = excluded.roster_json,
      started_at = excluded.started_at, ended_at = excluded.ended_at
  `;
  function dbCohortStore(db) {
    return {
      listByCourse(courseId) { return db.prepare("SELECT * FROM edu_cohorts WHERE course_id = ? ORDER BY rowid ASC").all(courseId).map(rowToCohort); },
      listAll() { return db.prepare("SELECT id, course_id, author_id, title, instructor, scheduled_at, duration_min, capacity, status, roster_json, agenda, started_at, ended_at, created_at FROM edu_cohorts ORDER BY rowid ASC").all().map(rowToCohort); },
      get(id) { const r = db.prepare("SELECT * FROM edu_cohorts WHERE id = ?").get(id); return r ? rowToCohort(r) : null; },
      put(c) { db.prepare(UPSERT_COHORT_SQL).run(cohortToParams(c)); },
    };
  }
  function memCohortStore(s) {
    return {
      listByCourse(courseId) { return [...s.cohorts.values()].filter(c => c.courseId === courseId); },
      listAll() { return [...s.cohorts.values()]; },
      get(id) { return s.cohorts.get(id) || null; },
      put(c) { s.cohorts.set(c.id, c); },
    };
  }
  function cohortStore(ctx, s) {
    const db = getEduDb(ctx);
    return db ? dbCohortStore(db) : memCohortStore(s);
  }

  /**
   * flashcards-decks — list user's decks with per-deck count + due-today count.
   */
  registerLensAction("education", "flashcards-decks", (ctx, _artifact, _params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const decks = state.decks.get(userId) || [];
    const cards = state.cards.get(userId) || [];
    const now = Date.now();
    const enriched = decks.map(d => {
      const dCards = cards.filter(c => c.deckId === d.id);
      return {
        id: d.id, title: d.title, createdAt: d.createdAt,
        count: dCards.length,
        due: dCards.filter(c => new Date(c.dueAt).getTime() <= now).length,
      };
    });
    return { ok: true, result: { decks: enriched } };
  });

  registerLensAction("education", "flashcards-deck-create", (ctx, _artifact, params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "title required" };
    if (!state.decks.has(userId)) state.decks.set(userId, []);
    const deck = {
      id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title, createdAt: new Date().toISOString(),
    };
    state.decks.get(userId).push(deck);
    saveStateIfAvailable();
    return { ok: true, result: { deck } };
  });

  registerLensAction("education", "flashcards-deck-delete", (ctx, _artifact, params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.deckId || params.id || "");
    const decks = state.decks.get(userId) || [];
    const next = decks.filter((d) => d.id !== id);
    if (next.length === decks.length) return { ok: false, error: "deck not found" };
    state.decks.set(userId, next);
    const cards = state.cards.get(userId) || [];
    state.cards.set(userId, cards.filter((c) => c.deckId !== id));
    saveStateIfAvailable();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("education", "flashcards-card-create", (ctx, _artifact, params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const deckId = String(params.deckId || "");
    const front = String(params.front || "").trim();
    const back = String(params.back || "").trim();
    if (!deckId || !front || !back) return { ok: false, error: "deckId, front, back required" };
    const decks = state.decks.get(userId) || [];
    if (!decks.some((d) => d.id === deckId)) return { ok: false, error: "deck not found" };
    if (!state.cards.has(userId)) state.cards.set(userId, []);
    const card = {
      id: `card_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      deckId, front, back,
      ease: 2.5, interval: 0, repetitions: 0,
      dueAt: new Date().toISOString(),
      scheduler: "sm2",
      createdAt: new Date().toISOString(),
    };
    state.cards.get(userId).push(card);
    saveStateIfAvailable();
    return { ok: true, result: { card } };
  });

  /**
   * flashcards-due — return cards due now, sorted by due time, capped at limit.
   */
  registerLensAction("education", "flashcards-due", (ctx, _artifact, params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const deckId = params.deckId ? String(params.deckId) : null;
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const now = Date.now();
    const all = state.cards.get(userId) || [];
    const due = all
      .filter(c => (!deckId || c.deckId === deckId) && new Date(c.dueAt).getTime() <= now)
      .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
      .slice(0, limit);
    return { ok: true, result: { cards: due, total: all.length } };
  });

  /**
   * flashcards-review — SM-2 algorithm. Quality 0-5 maps to Again/Hard/Good/Easy.
   *   EF' = EF + (0.1 − (5−q)·(0.08 + (5−q)·0.02))
   *   Interval: n=1 → 1d, n=2 → 6d, n>2 → prev × EF
   *   Quality < 3 → reset (repetitions=0, interval=0).
   */
  registerLensAction("education", "flashcards-review", (ctx, _artifact, params = {}) => {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const cardId = String(params.cardId || "");
    const quality = Math.max(0, Math.min(5, Number(params.quality)));
    if (!cardId || !isFinite(quality)) return { ok: false, error: "cardId + numeric quality required" };
    const all = state.cards.get(userId) || [];
    const card = all.find(c => c.id === cardId);
    if (!card) return { ok: false, error: "card not found" };

    // SM-2
    if (quality < 3) {
      card.repetitions = 0;
      card.interval = 0;
    } else {
      card.repetitions += 1;
      if (card.repetitions === 1) card.interval = 1;
      else if (card.repetitions === 2) card.interval = 6;
      else card.interval = Math.round(card.interval * card.ease);
    }
    const eaNew = card.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
    card.ease = Math.max(1.3, Math.round(eaNew * 100) / 100);
    card.dueAt = new Date(Date.now() + Math.max(1, card.interval) * (quality < 3 ? 60_000 : 86_400_000)).toISOString();
    card.lastReviewedAt = new Date().toISOString();
    card.lastQuality = quality;
    saveStateIfAvailable();
    return { ok: true, result: { card } };
  });

  /**
   * tutor-ask — Khanmigo-style Socratic. LLM constrained NEVER to give
   * the answer; outputs scaffolded questions, prerequisite checks,
   * 3-tier hint escalation, and identifies misconceptions.
   */
  registerLensAction("education", "tutor-ask", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat || ctx.llm.enabled === false) return { ok: false, error: "the tutor isn't available right now (no language model is running)" };
    const subject = String(params.subject || "general");
    const level = String(params.level || "high school");
    const context = String(params.context || "");
    const hintLevel = Math.max(1, Math.min(3, Number(params.hintLevel) || 1));
    const history = Array.isArray(params.history) ? params.history.slice(-12) : [];

    const hintPolicy = hintLevel === 1
      ? "Ask ONE Socratic question that nudges them to discover the next step. Do not reveal anything."
      : hintLevel === 2
      ? "Offer a small concrete nudge — name the rule or concept that applies, but do NOT solve."
      : "Walk them through the next single step explicitly. Stop after that step; ask them to take the next one.";

    const sys = `You are a Socratic tutor for ${subject} (${level}). NEVER give the final answer directly. ${hintPolicy}
Identify prerequisite gaps when relevant. If the student shows a misconception, name it gently and ask a question that surfaces it.
Be encouraging, short, and concrete. 3 sentences max.${context ? `\n\nLesson context:\n${context}` : ""}`;

    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          ...history.map(h => ({ role: h.role === "student" ? "user" : "assistant", content: String(h.content || "") })),
        ],
        temperature: 0.4,
        maxTokens: 256,
        slot: "conscious",
      });
      const text = String(llmRes?.text || llmRes?.content || llmRes?.message?.content || "").trim();
      if (!text) return { ok: false, error: "the tutor didn't answer; try again" };
      return { ok: true, result: { text, hintLevel, model: "conscious" } };
    } catch (e) {
      return { ok: false, error: `the tutor isn't available right now (${String(e?.message || "unknown").slice(0, 80)})` };
    }
  });

  /**
   * quiz-from-text — Quizlet Magic Notes parity. LLM generates N study
   * cards from source text. Routes to utility brain (fast, cheap).
   */
  registerLensAction("education", "quiz-from-text", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat || ctx.llm.enabled === false) return { ok: false, error: "llm unavailable" };
    const source = String(params.source || "").trim();
    const sourceDtuId = params.sourceDtuId ? String(params.sourceDtuId) : null;
    const count = Math.max(1, Math.min(30, Number(params.count) || 10));
    const difficulty = ["easy", "medium", "hard", "mixed"].includes(params.difficulty) ? params.difficulty : "mixed";

    let body = source;
    if (!body && sourceDtuId) {
      const STATE = globalThis._concordSTATE;
      const dtu = STATE?.dtus?.get?.(sourceDtuId);
      if (dtu) body = [dtu.title, dtu.human?.summary, ...(dtu.core?.definitions || []), ...(dtu.core?.claims || [])].filter(Boolean).join("\n\n");
    }
    if (!body || body.trim().length < 10) return { ok: false, error: "source text too short" };

    const sys = `You are a quiz card generator. Output ONLY a JSON object — no prose, no fences.
{
  "cards": [
    { "front": "question text", "back": "answer text", "difficulty": "easy|medium|hard" }
  ]
}
Constraints:
- Exactly ${count} cards
- Difficulty: ${difficulty === "mixed" ? "mix easy/medium/hard" : difficulty}
- Front is a question; back is the concise answer
- Pull facts ONLY from the source — do not invent`;

    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Source:\n${body.slice(0, 6000)}\n\nGenerate ${count} cards.` },
        ],
        temperature: 0.2,
        maxTokens: 2048,
        slot: "utility",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonForQuiz(raw);
      if (!parsed || !Array.isArray(parsed.cards)) return { ok: false, error: "parse failed", raw: raw.slice(0, 200) };
      const cards = parsed.cards.slice(0, count).map(c => ({
        front: String(c.front || c.question || "").trim(),
        back: String(c.back || c.answer || "").trim(),
        difficulty: ["easy", "medium", "hard"].includes(c.difficulty) ? c.difficulty : "medium",
      })).filter(c => c.front && c.back);
      return { ok: true, result: { cards, count: cards.length, source: sourceDtuId ? `dtu:${sourceDtuId}` : "user-text" } };
    } catch (e) {
      return { ok: false, error: e?.message || "generation failed" };
    }
  });

  /**
   * quiz-mint-deck — Persist accepted quiz cards as a flashcard deck.
   */
  registerLensAction("education", "quiz-mint-deck", (ctx, _artifact, params = {}) => {
  try {
    const state = getEduState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const title = String(params.title || "Generated quiz").trim();
    const cardsIn = Array.isArray(params.cards) ? params.cards : [];
    if (cardsIn.length === 0) return { ok: false, error: "no cards" };
    if (!state.decks.has(userId)) state.decks.set(userId, []);
    if (!state.cards.has(userId)) state.cards.set(userId, []);
    const deck = {
      id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title, createdAt: new Date().toISOString(),
    };
    let added = 0;
    const fresh = [];
    for (const c of cardsIn.slice(0, 200)) {
      const front = String(c?.front || "").trim().slice(0, 1000);
      const back = String(c?.back || "").trim().slice(0, 2000);
      if (!front || !back) continue;
      added++;
      fresh.push({ front, back });
    }
    if (!added) return { ok: false, error: "no usable cards (each needs a front and a back)" };
    state.decks.get(userId).push(deck);
    for (const { front, back } of fresh) {
      state.cards.get(userId).push({
        id: `card_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        deckId: deck.id, front, back,
        ease: 2.5, interval: 0, repetitions: 0,
        dueAt: new Date().toISOString(),
        scheduler: "sm2",
        createdAt: new Date().toISOString(),
      });
    }
    saveStateIfAvailable();
    return { ok: true, result: { deck, added } };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * lesson-plan-generate — Khan/Chalkie-style lesson plan via conscious brain.
   * Returns a structured plan: objectives, materials, warm-up, main, practice,
   * closure, differentiation (struggling/grade/advanced), assessment.
   */
  registerLensAction("education", "lesson-plan-generate", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat) return { ok: false, error: "llm unavailable" };
    const subject = String(params.subject || "general");
    const grade = String(params.grade || "high school");
    const duration = String(params.duration || "45 min");
    const topic = String(params.topic || "").trim();
    const standard = params.standard ? String(params.standard) : null;
    if (!topic) return { ok: false, error: "topic required" };

    const sys = `You are an experienced teacher building lesson plans. Output ONLY JSON, no prose, no fences.
{
  "plan": {
    "title": "string",
    "subject": "${subject}",
    "grade": "${grade}",
    "duration": "${duration}",
    "standards": ["${standard || ""}"],
    "objectives": ["3-5 measurable student learning objectives"],
    "materials": ["list of materials and tools"],
    "warmUp": "5-min activity to activate prior knowledge",
    "mainActivity": "guided instruction block (be specific)",
    "practice": "guided + independent practice",
    "closure": "exit ticket / summary",
    "differentiation": {
      "struggling": "scaffolding for struggling learners",
      "grade_level": "core experience for on-grade learners",
      "advanced": "extension for advanced learners"
    },
    "assessment": "how learning will be assessed"
  }
}`;

    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Topic: ${topic}\nDuration: ${duration}\nGrade: ${grade}\nSubject: ${subject}${standard ? `\nStandard: ${standard}` : ""}\n\nGenerate the lesson plan.` },
        ],
        temperature: 0.4,
        maxTokens: 2048,
        slot: "conscious",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonForQuiz(raw);
      if (!parsed?.plan) return { ok: false, error: "parse failed", raw: raw.slice(0, 200) };
      return { ok: true, result: { plan: parsed.plan } };
    } catch (e) {
      return { ok: false, error: e?.message || "generation failed" };
    }
  });

  // ─── Full-app parity: Khan Academy + Coursera 2026 ─────────────────

  function uidEdu(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function eduActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  // Figma-refine standing guard: non-string / over-long refuse by name.
  const eduStrict = (v, max, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const eduFirstErr = (...rs) => rs.find((r) => r.error)?.error || null;
  // Audit 11-14 pass2: real numbers only, enums refuse bogus.
  const eduStrictNum = (v, field, { min = 0, max = Infinity, integer = false } = {}) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
      {return { error: `${field} must be a${integer ? " whole" : ""} number${Number.isFinite(max) ? ` between ${min} and ${max}` : ` of at least ${min}`} — nothing was changed.` };}
    return { value: v };
  };
  const eduEnum = (v, allowed, field) => {
    if (v === undefined || v === null) return { value: undefined };
    const t = eduStrict(v, 40, field);
    if (t.error) return t;
    if (!allowed.includes(t.value)) return { error: `${field} must be one of ${allowed.join(", ")} — nothing was changed.` };
    return { value: t.value };
  };
  const eduValidTime = (v) => {
    if (v === undefined || v === null || v === "") return { value: "09:00" };
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()))
      {return { error: "Give a real time (HH:MM, 00:00-23:59) — nothing was changed." };}
    return { value: v.trim() };
  };
  const eduRubric = (v) => {
    if (v === undefined || v === null) return { value: [] };
    if (!Array.isArray(v)) return { error: "Rubric must be a list of criteria — nothing was changed." };
    const out = [];
    for (const row of v) {
      if (!row || typeof row !== "object" || Array.isArray(row))
        {return { error: "Each rubric criterion must be a record — nothing was changed." };}
      const nameS = eduStrict(row.criterion ?? row.name, 120, "Rubric criterion");
      if (nameS.error) return nameS;
      const name = nameS.value || "";
      if (!name) return { error: "Each rubric criterion needs a name — nothing was changed." };
      const maxRaw = row.max ?? row.points;
      const maxS = eduStrictNum(maxRaw, `${name} max`, { min: 0.0001 });
      if (maxS.error) return maxS;
      if (typeof maxRaw !== "number") return { error: `${name} max must be a number — nothing was changed.` };
      if (out.some((c) => c.criterion === name))
        {return { error: `Rubric criterion listed twice: ${name} — nothing was changed.` };}
      out.push({ criterion: name, max: maxRaw });
    }
    return { value: out };
  };
  const eduCivilDay = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim().slice(0, 10))) return null;
    const d = v.trim().slice(0, 10); const parsed = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  };
  function ensureEduBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }
  function readEduBucket(state, key, id) {
    const map = state?.[key];
    if (!(map instanceof Map)) return [];
    const list = map.get(id);
    return Array.isArray(list) ? list : [];
  }
  function hashEdu(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return h;
  }

  // ── Courses: shared multi-tenant catalog + ownership-gated mutation ──
  // courses-list / courses-search return every PUBLISHED course from every
  // author, plus the caller's own drafts (never someone else's draft).
  // Pass `mine: true` to see only courses the caller authored (any status)
  // — the "My Courses" view an instructor needs regardless of publish
  // state. Mutating an existing course (courses-update, courses-delete) is
  // gated to `course.authorId === caller`.

  registerLensAction("education", "courses-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const category = params.category ? String(params.category) : null;
    const mineOnly = params.mine === true;
    let list = mineOnly
      ? store.listAll().filter(c => c.authorId === userId)
      : store.listAll().filter(c => courseVisibleTo(c, userId));
    if (category) list = list.filter(c => c.category === category);
    return { ok: true, result: { courses: list.map(c => viewCourse(ctx, userId, c)), total: list.length } };
  });

  registerLensAction("education", "courses-create", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const err = eduFirstErr(eduStrict(params.title, 200, "Course title"),
      eduStrict(params.description, 4000, "Description"), eduStrict(params.category, 80, "Category"),
      eduEnum(params.level, ["beginner", "intermediate", "advanced"], "Level"),
      eduStrictNum(params.durationHours, "Duration hours"),
      eduStrict(params.instructor, 120, "Instructor"), eduStrict(params.institution, 160, "Institution"),
      eduEnum(params.kind, ["course", "specialization", "certificate", "guided_project"], "Course kind"),
      eduEnum(params.status, ["draft", "published"], "Status"));
    if (err) return { ok: false, error: err };
    const title = typeof params.title === "string" ? params.title.trim() : "";
    if (!title) return { ok: false, error: "title required" };
    const course = {
      id: uidEdu("course"), authorId: userId, title,
      description: typeof params.description === "string" ? params.description.trim() : "",
      category: typeof params.category === "string" && params.category.trim() ? params.category.trim() : "general",
      level: params.level || "beginner",
      durationHours: params.durationHours ?? 0,
      instructor: typeof params.instructor === "string" ? params.instructor.trim() : "",
      institution: typeof params.institution === "string" ? params.institution.trim() : "",
      kind: params.kind || "course",
      status: params.status || "published",
      lessons: [],
      enrollmentCount: 0,
      rating: 0,
      createdAt: new Date().toISOString(),
    };
    courseStore(ctx, s).put(course);
    saveStateIfAvailable();
    return { ok: true, result: { course } };
  });

  registerLensAction("education", "courses-update", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const id = String(params.id || "");
    const course = store.get(id);
    if (!course) return { ok: false, error: "course not found" };
    if (course.authorId !== userId) return { ok: false, error: "not authorized: only the course author can update this course" };
    const err = eduFirstErr(eduStrict(params.title, 200, "Course title"),
      eduStrict(params.description, 4000, "Description"), eduStrict(params.category, 80, "Category"),
      eduEnum(params.level, ["beginner", "intermediate", "advanced"], "Level"),
      eduStrictNum(params.durationHours, "Duration hours"),
      eduStrict(params.instructor, 120, "Instructor"), eduStrict(params.institution, 160, "Institution"),
      eduEnum(params.kind, ["course", "specialization", "certificate", "guided_project"], "Course kind"),
      eduEnum(params.status, ["draft", "published"], "Status"));
    if (err) return { ok: false, error: err };
    if (params.title != null && !params.title.trim()) return { ok: false, error: "title cannot be empty" };
    if (params.title != null) course.title = params.title.trim();
    if (params.description != null) course.description = params.description.trim();
    if (params.category != null) course.category = params.category.trim() || course.category;
    if (params.level != null) course.level = params.level;
    if (params.durationHours != null) course.durationHours = params.durationHours;
    if (params.instructor != null) course.instructor = params.instructor.trim();
    if (params.institution != null) course.institution = params.institution.trim();
    if (params.kind != null) course.kind = params.kind;
    if (params.status != null) course.status = params.status;
    store.put(course);
    saveStateIfAvailable();
    return { ok: true, result: { course } };
  });

  registerLensAction("education", "courses-get", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const course = courseStore(ctx, s).get(id);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    return { ok: true, result: { course: viewCourse(ctx, userId, course) } };
  });

  registerLensAction("education", "courses-delete", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const id = String(params.id || "");
    const course = store.get(id);
    if (!course) return { ok: false, error: "course not found" };
    if (course.authorId !== userId) return { ok: false, error: "not authorized: only the course author can delete this course" };
    store.delete(id);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("education", "courses-search", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const query = String(params.query || "").trim().toLowerCase();
    if (!query) return { ok: false, error: "query required" };
    const all = courseStore(ctx, s).listAll().filter(c => courseVisibleTo(c, userId));
    const matches = all.filter(c =>
      c.title.toLowerCase().includes(query) ||
      c.description.toLowerCase().includes(query) ||
      c.category.toLowerCase().includes(query) ||
      c.instructor.toLowerCase().includes(query) ||
      c.institution.toLowerCase().includes(query)
    );
    return { ok: true, result: { matches: matches.map(c => viewCourse(ctx, userId, c)), total: matches.length, query } };
    } catch (e) { return handlerFailure(e); }
});

  // ── Lessons within a course ───────────────────────────────────

  registerLensAction("education", "lessons-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const courseId = String(params.courseId || "");
    const course = courseStore(ctx, s).get(courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    const progress = ensureEduBucket(s, "lessonProgress", userId);
    const completedLessonIds = progress.filter(p => p.courseId === courseId).map(p => p.lessonId);
    return { ok: true, result: { lessons: course.lessons || [], completedLessonIds } };
  });

  registerLensAction("education", "lessons-create", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const asgnErr = eduFirstErr(eduStrict(params.title, 200, "Lesson title"),
      eduStrict(params.description, 2000, "Lesson description"),
      eduStrict(params.videoUrl, 1000, "Video link"),
      eduStrictNum(params.durationMin, "Duration minutes"),
      eduEnum(params.kind, ["video", "reading", "quiz", "assignment", "discussion"], "Lesson kind"),
      eduRubric(params.rubric));
    if (asgnErr) return { ok: false, error: asgnErr };
    if (params.dueAt !== undefined && params.dueAt !== null && params.dueAt !== "" && !eduCivilDay(params.dueAt))
      {return { ok: false, error: "Give a real due date (YYYY-MM-DD) — nothing was changed." };}
    const courseId = String(params.courseId || "");
    const title = String(params.title || "").trim();
    if (!courseId || !title) return { ok: false, error: "courseId and title required" };
    const course = store.get(courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    if (course.authorId !== userId) return { ok: false, error: "not authorized: only the course author can add lessons" };
    const lesson = {
      id: uidEdu("less"), title,
      videoUrl: typeof params.videoUrl === "string" ? params.videoUrl.trim() : "",
      durationMin: params.durationMin ?? 0,
      kind: params.kind || "video",
      order: course.lessons.length + 1,
      createdAt: new Date().toISOString(),
    };
    course.lessons.push(lesson);
    store.put(course);
    saveStateIfAvailable();
    return { ok: true, result: { lesson } };
    } catch (e) { return handlerFailure(e); }
});

  // Author-only lesson maintenance: edit in place, delete (renumbering), reorder.
  function authoredCourse(ctx, params) {
    const s = getEduState(); if (!s) return { error: { ok: false, error: "STATE unavailable" } };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const course = store.get(String(params.courseId || ""));
    if (!course || !courseVisibleTo(course, userId)) return { error: { ok: false, error: "course not found" } };
    if (course.authorId !== userId) return { error: { ok: false, error: "not authorized: only the course author can change lessons" } };
    return { course, store };
  }
  const renumberLessons = (course) => { course.lessons.forEach((l, i) => { l.order = i + 1; }); };

  registerLensAction("education", "lessons-update", (ctx, _a, params = {}) => {
    try {
      const a = authoredCourse(ctx, params); if (a.error) return a.error;
      const lesson = a.course.lessons.find((l) => l.id === params.lessonId);
      if (!lesson) return { ok: false, error: "lesson not found" };
      const err = eduFirstErr(eduStrict(params.title, 200, "Lesson title"),
        eduStrict(params.videoUrl, 1000, "Video link"),
        eduStrictNum(params.durationMin, "Duration minutes"),
        eduEnum(params.kind, ["video", "reading", "quiz", "assignment", "discussion"], "Lesson kind"));
      if (err) return { ok: false, error: err };
      if (params.title != null && !params.title.trim()) return { ok: false, error: "title required" };
      if (params.title != null) lesson.title = params.title.trim();
      if (params.videoUrl != null) lesson.videoUrl = params.videoUrl.trim();
      if (params.durationMin != null) lesson.durationMin = params.durationMin;
      if (params.kind != null) lesson.kind = params.kind;
      lesson.updatedAt = new Date().toISOString();
      a.store.put(a.course);
      saveStateIfAvailable();
      return { ok: true, result: { lesson } };
    } catch (e) { return handlerFailure(e); }
  });

  registerLensAction("education", "lessons-delete", (ctx, _a, params = {}) => {
    try {
      const a = authoredCourse(ctx, params); if (a.error) return a.error;
      const i = a.course.lessons.findIndex((l) => l.id === params.lessonId);
      if (i < 0) return { ok: false, error: "lesson not found" };
      a.course.lessons.splice(i, 1);
      renumberLessons(a.course);
      a.store.put(a.course);
      saveStateIfAvailable();
      return { ok: true, result: { deleted: params.lessonId, lessons: a.course.lessons } };
    } catch (e) { return handlerFailure(e); }
  });

  registerLensAction("education", "lessons-move", (ctx, _a, params = {}) => {
    try {
      const a = authoredCourse(ctx, params); if (a.error) return a.error;
      const i = a.course.lessons.findIndex((l) => l.id === params.lessonId);
      if (i < 0) return { ok: false, error: "lesson not found" };
      const j = params.direction === "up" ? i - 1 : params.direction === "down" ? i + 1 : -1;
      if (j < 0 || j >= a.course.lessons.length) return { ok: false, error: "cannot move in that direction" };
      const [l] = a.course.lessons.splice(i, 1);
      a.course.lessons.splice(j, 0, l);
      renumberLessons(a.course);
      a.store.put(a.course);
      saveStateIfAvailable();
      return { ok: true, result: { lessons: a.course.lessons } };
    } catch (e) { return handlerFailure(e); }
  });

  // Completion is earned (the Reading Room's rule, lib/reading-room.js):
  // enrolled, the lesson really is in the course, its check passed (or, with
  // no check, the lesson was opened). It used to accept any lesson id.
  registerLensAction("education", "lessons-complete", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const courseId = String(params.courseId || "");
    const lessonId = String(params.lessonId || "");
    if (!courseId || !lessonId) return { ok: false, error: "courseId and lessonId required" };
    const db = getEduDb(ctx);
    const course = db ? rrGetCourse(db, courseId) : null;
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    const r = rrComplete(db, course, lessonId, userId);
    if (!r.ok) return r;
    const progressMap = ensureEduBucket(s, "lessonProgress", userId);
    if (!progressMap.find(p => p.courseId === courseId && p.lessonId === lessonId)) progressMap.push({ courseId, lessonId, completedAt: new Date().toISOString() });
    const pointsAwarded = r.alreadyCompleted ? 0 : 50;
    if (pointsAwarded > 0) ensureEduBucket(s, "energyPoints", userId).push({ amount: pointsAwarded, source: "lesson_complete", lessonId, timestamp: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { completedAt: new Date().toISOString(), pointsAwarded, alreadyCompleted: !!r.alreadyCompleted } };
  });

  registerLensAction("education", "enrollments-list", (ctx, _a, _p = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const enrollments = ensureEduBucket(s, "enrollments", userId);
    const store = courseStore(ctx, s);
    const progress = ensureEduBucket(s, "lessonProgress", userId);
    const enriched = enrollments.map(e => {
      const course = store.get(e.courseId);
      const total = course?.lessons?.length || 0;
      const completed = progress.filter(p => p.courseId === e.courseId).length;
      return {
        ...e, course: viewCourse(ctx, userId, course),
        totalLessons: total,
        completedLessons: completed,
        progressPct: total > 0 ? Math.round((completed / total) * 100) : 0,
      };
    });
    return { ok: true, result: { enrollments: enriched } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "enrollments-enroll", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const courseId = String(params.courseId || "");
    if (!courseId) return { ok: false, error: "courseId required" };
    const course = store.get(courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    const enrollments = ensureEduBucket(s, "enrollments", userId);
    if (enrollments.find(e => e.courseId === courseId)) return { ok: false, error: "already enrolled" };
    // A paid course is bought, not enrolled into (education.rr-enroll goes through the marketplace).
    if (Number(course.extra?.priceCC) > 0) return { ok: false, error: `this course costs ${course.extra.priceCC} CC: buy it from its course page` };
    // The Reading Room's rules read the durable enrollment table.
    try { const db = getEduDb(ctx); if (db && userId && userId !== "anon") db.prepare("INSERT OR IGNORE INTO edu_enrollments (course_id, user_id) VALUES (?, ?)").run(courseId, userId); } catch { /* pre-517 DB */ }
    const enrollment = {
      id: uidEdu("enr"), courseId,
      enrolledAt: new Date().toISOString(),
      status: "in_progress",
    };
    enrollments.push(enrollment);
    course.enrollmentCount = (course.enrollmentCount || 0) + 1;
    store.put(course);
    saveStateIfAvailable();
    return { ok: true, result: { enrollment } };
  });

  registerLensAction("education", "enrollments-unenroll", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const enrollments = ensureEduBucket(s, "enrollments", userId);
    const idx = enrollments.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "enrollment not found" };
    const [gone] = enrollments.splice(idx, 1);
    // Leaving a free course leaves it; a bought course stays bought.
    try { const db = getEduDb(ctx); if (db && gone?.courseId) db.prepare("DELETE FROM edu_enrollments WHERE course_id = ? AND user_id = ? AND paid_cc = 0").run(gone.courseId, userId); } catch { /* pre-517 DB */ }
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Skill tree + mastery levels (Khan-style) ──────────────────

  const MASTERY_LEVELS = ["not_started", "attempted", "familiar", "proficient", "mastered"];

  registerLensAction("education", "skills-tree", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const subject = String(params.subject || "");
    const skills = ensureEduBucket(s, "skills", userId);
    const filtered = subject ? skills.filter(k => k.subject === subject) : skills;
    const counts = MASTERY_LEVELS.reduce((acc, lvl) => { acc[lvl] = filtered.filter(k => k.mastery === lvl).length; return acc; }, {});
    return { ok: true, result: { skills: filtered, counts, subject } };
  });

  registerLensAction("education", "skills-create", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const skill = {
      id: uidEdu("skill"), name,
      subject: String(params.subject || "general"),
      mastery: "not_started",
      prerequisites: Array.isArray(params.prerequisites) ? params.prerequisites : [],
      attempts: 0,
      lastPracticedAt: null,
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "skills", userId).push(skill);
    saveStateIfAvailable();
    return { ok: true, result: { skill } };
  });

  registerLensAction("education", "skills-practice", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const success = params.success !== false;
    const skills = ensureEduBucket(s, "skills", userId);
    const skill = skills.find(k => k.id === id);
    if (!skill) return { ok: false, error: "skill not found" };
    skill.attempts++;
    skill.lastPracticedAt = new Date().toISOString();
    if (success) {
      const idx = MASTERY_LEVELS.indexOf(skill.mastery);
      if (idx < MASTERY_LEVELS.length - 1) skill.mastery = MASTERY_LEVELS[idx + 1];
    } else {
      const idx = MASTERY_LEVELS.indexOf(skill.mastery);
      if (idx > 1) skill.mastery = MASTERY_LEVELS[idx - 1];
    }
    // Award points for mastery progress
    if (success) {
      const pts = skill.mastery === "mastered" ? 200 : skill.mastery === "proficient" ? 100 : 25;
      ensureEduBucket(s, "energyPoints", userId).push({ amount: pts, source: `skill_${skill.mastery}`, skillId: id, timestamp: new Date().toISOString() });
    }
    saveStateIfAvailable();
    return { ok: true, result: { skill, pointsAwarded: success ? (skill.mastery === "mastered" ? 200 : skill.mastery === "proficient" ? 100 : 25) : 0 } };
  });

  // ── Streaks + energy points + course level ─────────────────────

  registerLensAction("education", "gamification-status", (ctx, _a, _p = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const points = ensureEduBucket(s, "energyPoints", userId);
    const totalPoints = points.reduce((sum, p) => sum + p.amount, 0);
    // Streak: count consecutive days with at least one activity.
    // Anchored to UTC midnight (not local .setHours(0,0,0,0)) so this
    // matches the UTC-based date bucketing used everywhere else this
    // function compares dates (activity timestamps are sliced via
    // .toISOString().slice(0,10), which is always UTC). Mixing a
    // local-midnight anchor with UTC date-string comparisons silently
    // undercounts every streak for any user in a negative-UTC-offset
    // timezone during the hours where the local calendar day still
    // lags one day behind the UTC calendar day.
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    const day = 86400000;
    const datesWithActivity = new Set(points.map(p => new Date(p.timestamp).toISOString().slice(0, 10)));
    let streak = 0;
    for (let d = 0; d < 365; d++) {
      const check = new Date(today.getTime() - d * day).toISOString().slice(0, 10);
      if (datesWithActivity.has(check)) streak++;
      else if (d > 0) break;
    }
    // Course level = number of skills at proficient+
    const skills = ensureEduBucket(s, "skills", userId);
    const proficientCount = skills.filter(k => k.mastery === "proficient" || k.mastery === "mastered").length;
    const level = Math.floor(proficientCount / 5) + 1;
    return {
      ok: true,
      result: {
        totalPoints,
        streak,
        level,
        skillPoints: proficientCount,
        nextLevelAt: level * 5,
        recentPoints: points.slice(-10).reverse(),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "points-award", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const amount = Math.max(0, Math.min(10000, Number(params.amount) || 0));
    const source = String(params.source || "manual");
    if (amount <= 0) return { ok: false, error: "amount must be > 0" };
    ensureEduBucket(s, "energyPoints", userId).push({ amount, source, timestamp: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { amount, source } };
  });

  // ── Certificates ──────────────────────────────────────────────

  registerLensAction("education", "certificates-list", (ctx, _a, _p = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const certs = ensureEduBucket(s, "certificates", userId);
    return { ok: true, result: { certificates: certs } };
  });

  // A certificate is earned (every lesson done) and verifiable by anyone
  // from its code (lib/reading-room.js). It used to count completions of
  // any lesson id and carry a Math.random code nothing could check.
  registerLensAction("education", "certificates-issue", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const courseId = String(params.courseId || "");
    if (!courseId) return { ok: false, error: "courseId required" };
    const db = getEduDb(ctx);
    const course = db ? rrGetCourse(db, courseId) : null;
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    const r = rrIssue(db, course, userId);
    if (!r.ok) return r;
    const v = rrVerify(db, r.code, (id) => { try { return db.prepare("SELECT username FROM users WHERE id = ?").get(id)?.username || null; } catch { return null; } });
    const cert = { id: r.code, courseId, courseTitle: course.title, issuedAt: v.certificate?.issuedAt, verificationCode: r.code };
    const list = ensureEduBucket(s, "certificates", userId);
    if (!list.some((x) => x.verificationCode === r.code)) list.push(cert);
    saveStateIfAvailable();
    return { ok: true, result: { certificate: cert } };
    } catch (e) { return handlerFailure(e); }
  });

  // ── Assignments + peer review (Coursera-style) ─────────────────
  // Assignments and submissions are keyed by courseId (shared with every
  // enrolled learner and the author). learnerId / reviewerId stay on the
  // stored row; client views replace them with actorIdentity.

  function findCourseRecord(state, key, pred) {
    const map = state?.[key];
    if (!(map instanceof Map)) return null;
    for (const list of map.values()) {
      if (!Array.isArray(list)) continue;
      const hit = list.find(pred);
      if (hit) return hit;
    }
    return null;
  }
  function isEnrolledIn(state, userId, courseId, ctx) {
    if (readEduBucket(state, "enrollments", userId).some(e => e.courseId === courseId)) return true;
    // The Reading Room's rr-enroll writes the durable table only; a learner
    // enrolled from the course page must still be able to hand work in.
    try {
      const db = getEduDb(ctx);
      if (db && userId && userId !== "anon") {
        return !!db.prepare("SELECT 1 FROM edu_enrollments WHERE course_id = ? AND user_id = ?").get(courseId, userId);
      }
    } catch { /* pre-517 DB */ }
    return false;
  }
  function viewSubmission(ctx, viewerId, submission, course) {
    const isAuthor = !!course && course.authorId === viewerId;
    const isSubmitter = submission.learnerId === viewerId;
    const hideReviewer = isSubmitter || !isAuthor;
    const peerReviews = (submission.peerReviews || []).map((r) => {
      const { reviewerId, ...rest } = r;
      if (hideReviewer) return { ...rest, reviewer: { label: "Classmate" } };
      return { ...rest, reviewer: actorIdentity(ctx, viewerId, reviewerId, "Learner") };
    });
    return {
      id: submission.id,
      assignmentId: submission.assignmentId,
      courseId: submission.courseId,
      text: submission.text,
      submittedAt: submission.submittedAt,
      grade: submission.grade,
      status: submission.status,
      learner: actorIdentity(ctx, viewerId, submission.learnerId, "Learner"),
      peerReviews,
    };
  }

  registerLensAction("education", "assignments-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const courseId = params.courseId ? String(params.courseId) : null;
    if (courseId) {
      const course = store.get(courseId);
      if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
      return { ok: true, result: { assignments: readEduBucket(s, "assignments", courseId).slice() } };
    }
    const assignments = [];
    for (const course of store.listAll()) {
      if (!courseVisibleTo(course, userId)) continue;
      assignments.push(...readEduBucket(s, "assignments", course.id));
    }
    return { ok: true, result: { assignments } };
  });

  registerLensAction("education", "assignments-create", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const courseId = String(params.courseId || "");
    const title = String(params.title || "").trim();
    if (!courseId || !title) return { ok: false, error: "courseId and title required" };
    const course = store.get(courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "course not found" };
    const rubricS = eduRubric(params.rubric);
    const asgnErr = eduFirstErr(eduStrict(params.title, 200, "Assignment title"),
      eduStrict(params.description, 2000, "Assignment description"),
      eduStrictNum(params.maxPoints, "Max points", { min: 0.0001 }),
      eduStrictNum(params.peerReviewCount, "Peer review count", { integer: true, max: 20 }),
      rubricS);
    if (asgnErr) return { ok: false, error: asgnErr };
    if (params.dueAt !== undefined && params.dueAt !== null && params.dueAt !== "" && !eduCivilDay(params.dueAt))
      {return { ok: false, error: "Give a real due date (YYYY-MM-DD) — nothing was changed." };}
    if (course.authorId !== userId) return { ok: false, error: "not authorized: only the course author can create assignments" };
    const assignment = {
      id: uidEdu("asgn"), courseId, title,
      description: typeof params.description === "string" ? params.description.trim() : "",
      dueAt: params.dueAt || null,
      peerReviewCount: params.peerReviewCount ?? 0,
      rubric: rubricS.value,
      maxPoints: params.maxPoints ?? 100,
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "assignments", courseId).push(assignment);
    saveStateIfAvailable();
    return { ok: true, result: { assignment } };
  });

  registerLensAction("education", "assignments-submit", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const textS = eduStrict(params.text, 20000, "Hand-in text");
    if (textS.error) return { ok: false, error: textS.error };
    const assignmentId = String(params.assignmentId || "");
    const text = textS.value || "";
    if (!assignmentId || !text) return { ok: false, error: "assignmentId and text required" };
    const assignment = findCourseRecord(s, "assignments", a => a.id === assignmentId);
    if (!assignment) return { ok: false, error: "assignment not found" };
    const course = store.get(assignment.courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "assignment not found" };
    if (!isEnrolledIn(s, userId, assignment.courseId, ctx)) return { ok: false, error: "not enrolled" };
    // Resubmit semantics (named, audit 11-14): identical text to your
    // latest hand-in dedupes to that record (returned or not); changed
    // text after a return is a new hand-in back in the marking queue.
    const mine = readEduBucket(s, "submissions", assignment.courseId)
      .filter((sb) => sb.assignmentId === assignmentId && sb.learnerId === userId)
      .sort((x, y) => String(x.submittedAt).localeCompare(String(y.submittedAt)));
    const latest = mine.at(-1) || null;
    if (latest && latest.text === text) {
      return { ok: true, result: { submission: viewSubmission(ctx, userId, latest, course), deduped: true,
        note: "Identical to your latest hand-in — no duplicate was made. Change the text to hand in again." } };
    }
    const submission = {
      id: uidEdu("sub"), assignmentId, courseId: assignment.courseId, learnerId: userId, text,
      submittedAt: new Date().toISOString(),
      grade: null,
      peerReviews: [],
      status: assignment.peerReviewCount > 0 ? "awaiting_peer_review" : "submitted",
    };
    ensureEduBucket(s, "submissions", assignment.courseId).push(submission);
    saveStateIfAvailable();
    return { ok: true, result: { submission: viewSubmission(ctx, userId, submission, course), deduped: false,
      note: latest?.grade ? "New hand-in after your returned work — it is back in the marking queue." : "Handed in." } };
  });

  registerLensAction("education", "assignments-submissions", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const assignmentId = String(params.assignmentId || "");
    if (!assignmentId) return { ok: false, error: "assignmentId required" };
    const assignment = findCourseRecord(s, "assignments", a => a.id === assignmentId);
    if (!assignment) return { ok: false, error: "assignment not found" };
    const course = store.get(assignment.courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "assignment not found" };
    const isAuthor = course.authorId === userId;
    const all = readEduBucket(s, "submissions", assignment.courseId).filter(sb => sb.assignmentId === assignmentId);
    const visible = isAuthor ? all : all.filter(sb => sb.learnerId === userId);
    const submissions = visible.map(sb => viewSubmission(ctx, userId, sb, course));
    return { ok: true, result: { submissions, total: submissions.length } };
  });

  registerLensAction("education", "assignments-peer-review", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = courseStore(ctx, s);
    const submissionId = String(params.submissionId || "");
    const prErr = eduFirstErr(eduStrictNum(params.score, "Peer review score"),
      eduStrict(params.feedback, 2000, "Peer feedback"));
    if (prErr) return { ok: false, error: prErr };
    const score = params.score;
    const feedback = typeof params.feedback === "string" ? params.feedback.trim() : "";
    if (!submissionId || !feedback || typeof score !== "number")
      {return { ok: false, error: "submissionId, score and feedback required" };}
    const submission = findCourseRecord(s, "submissions", sb => sb.id === submissionId);
    if (!submission) return { ok: false, error: "submission not found" };
    const assignment = findCourseRecord(s, "assignments", a => a.id === submission.assignmentId);
    if (!assignment) return { ok: false, error: "assignment not found" };
    const course = store.get(assignment.courseId);
    if (!course || !courseVisibleTo(course, userId)) return { ok: false, error: "submission not found" };
    if (!isEnrolledIn(s, userId, assignment.courseId, ctx)) return { ok: false, error: "not enrolled" };
    if (submission.learnerId === userId) return { ok: false, error: "cannot review your own submission" };
    if (!(assignment.peerReviewCount > 0)) return { ok: false, error: "peer review is not enabled for this assignment" };
    if (score > assignment.maxPoints)
      {return { ok: false, error: `Peer review score must be between 0 and ${assignment.maxPoints} — nothing was changed.` };}
    if (!Array.isArray(submission.peerReviews)) submission.peerReviews = [];
    if (submission.peerReviews.some(r => r.reviewerId === userId)) return { ok: false, error: "already reviewed" };
    if (submission.peerReviews.length >= assignment.peerReviewCount) return { ok: false, error: "peer review limit reached" };
    submission.peerReviews.push({ reviewerId: userId, score, feedback, reviewedAt: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { submission: viewSubmission(ctx, userId, submission, course) } };
  });

  // ── Lesson notes ──────────────────────────────────────────────

  registerLensAction("education", "notes-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = params.lessonId ? String(params.lessonId) : null;
    const all = ensureEduBucket(s, "lessonNotes", userId);
    const notes = lessonId ? all.filter(n => n.lessonId === lessonId) : all;
    return { ok: true, result: { notes } };
  });

  registerLensAction("education", "notes-save", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    const noteErr = eduFirstErr(eduStrict(params.text, 10000, "Note text"),
      eduStrictNum(params.timestampSec, "Timestamp seconds"));
    if (noteErr) return { ok: false, error: noteErr };
    const text = typeof params.text === "string" ? params.text.trim() : "";
    const timestampSec = params.timestampSec ?? null;
    if (!lessonId || !text) return { ok: false, error: "lessonId and text required" };
    const note = {
      id: uidEdu("note"), lessonId, text,
      videoTimestampSec: timestampSec,
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "lessonNotes", userId).push(note);
    saveStateIfAvailable();
    return { ok: true, result: { note } };
  });

  registerLensAction("education", "notes-delete", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const notes = ensureEduBucket(s, "lessonNotes", userId);
    const idx = notes.findIndex(n => n.id === id);
    if (idx < 0) return { ok: false, error: "note not found" };
    notes.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Course discussions — shared per-course forum, cross-user by design.
  //    Open-post/open-upvote (a genuine forum, no per-post ownership gate
  //    beyond what the domain already had); the multi-tenant fix here is
  //    visibility — a discussion thread now shows every user's posts, not
  //    just the reader's own. ─────────────────────────────────────────

  // A course's discussion belongs to the people taking it: its creator and
  // its enrolled learners. Being able to see the catalogue page is not
  // enough (a paid course's forum is part of what the learner bought).
  function inCourseRoom(ctx, s, courseId, userId) {
    if (!courseId || !userId || userId === "anon") return false;
    const course = courseStore(ctx, s).get(String(courseId));
    if (!course) return false;
    if (course.authorId === userId) return true;
    const db = ctx?.db || globalThis._concordSTATE?.db || null;
    if (db) { try { if (rrIsEnrolled(db, course.id, userId)) return true; } catch { /* table optional */ } }
    const mine = s.enrollments instanceof Map ? s.enrollments.get(userId) : null;
    return Array.isArray(mine) && mine.some(e => e && e.courseId === course.id);
  }

  registerLensAction("education", "discussions-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = discussionStore(ctx, s);
    const courseId = params.courseId ? String(params.courseId) : null;
    const memo = new Map();
    const inRoom = (cid) => { if (!memo.has(cid)) memo.set(cid, inCourseRoom(ctx, s, cid, userId)); return memo.get(cid); };
    const lessonId = params.lessonId ? String(params.lessonId) : null;
    // A lesson's Q&A: its questions plus every reply under them.
    let all = (courseId ? store.listByCourse(courseId) : store.listAll()).filter(d => inRoom(d.courseId));
    if (lessonId) {
      const roots = new Set(all.filter(d => !d.replyTo && d.lessonId === lessonId).map(d => d.id));
      all = all.filter(d => roots.has(d.id) || (d.replyTo && roots.has(d.replyTo)));
    }
    return { ok: true, result: { discussions: all.slice().reverse().map(d => viewDiscussion(ctx, userId, d)) } };
  });

  registerLensAction("education", "discussions-post", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const courseId = String(params.courseId || "");
    const text = String(params.text || "").trim();
    const replyTo = params.replyTo ? String(params.replyTo) : null;
    if (!courseId || !text) return { ok: false, error: "courseId and text required" };
    if (!courseStore(ctx, s).get(courseId)) return { ok: false, error: "course not found" };
    if (!inCourseRoom(ctx, s, courseId, userId)) return { ok: false, error: "enroll in the course to join its discussion" };
    if (text.length > 4000) return { ok: false, error: "keep a post under 4,000 characters" };
    if (replyTo) {
      const parent = discussionStore(ctx, s).get(replyTo);
      if (!parent || parent.courseId !== courseId) return { ok: false, error: "reply target not found" };
    }
    let lessonId = null, timestampSec = null;
    if (!replyTo && params.lessonId) {
      const course = courseStore(ctx, s).get(courseId);
      lessonId = String(params.lessonId);
      if (!(course.lessons || []).some(l => l.id === lessonId)) return { ok: false, error: "lesson not found" };
      if (params.timestampSec != null && params.timestampSec !== "") {
        const t = Number(params.timestampSec);
        if (!Number.isFinite(t) || t < 0) return { ok: false, error: "timestampSec must be a time in the video" };
        timestampSec = Math.round(t * 10) / 10;
      }
    }
    const post = {
      id: uidEdu("disc"), courseId, text, replyTo, lessonId, timestampSec, acceptedId: null,
      author: userId,
      upvotes: 0,
      createdAt: new Date().toISOString(),
    };
    discussionStore(ctx, s).put(post);
    saveStateIfAvailable();
    return { ok: true, result: { post: viewDiscussion(ctx, userId, post) } };
  });

  registerLensAction("education", "discussions-upvote", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const store = discussionStore(ctx, s);
    const id = String(params.id || "");
    const post = store.get(id);
    const voter = eduActor(ctx);
    if (!post || !inCourseRoom(ctx, s, post.courseId, voter)) return { ok: false, error: "post not found" };
    if (post.author === voter) return { ok: false, error: "you can't upvote your own post" };
    // One vote per person: the vote table is the record when there is a DB,
    // the in-memory voter list otherwise.
    const vdb = getEduDb(ctx);
    let recorded = null;
    if (vdb) {
      try { recorded = vdb.prepare("INSERT OR IGNORE INTO edu_discussion_votes (post_id, user_id) VALUES (?, ?)").run(post.id, voter).changes === 1; }
      catch { recorded = null; /* pre-517 DB */ }
    }
    if (recorded === null) {
      post.voters = Array.isArray(post.voters) ? post.voters : [];
      recorded = !post.voters.includes(voter);
      if (recorded) post.voters.push(voter);
    }
    if (!recorded) return { ok: false, error: "already upvoted" };
    post.upvotes++;
    store.put(post);
    saveStateIfAvailable();
    return { ok: true, result: { upvotes: post.upvotes } };
  });

  // The asker marks one reply as the answer to their question (or clears it).
  registerLensAction("education", "discussions-accept", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = discussionStore(ctx, s);
    const question = store.get(String(params.id || ""));
    if (!question || !inCourseRoom(ctx, s, question.courseId, userId)) return { ok: false, error: "post not found" };
    if (question.replyTo) return { ok: false, error: "only a question can have an accepted answer" };
    if (question.author !== userId) return { ok: false, error: "only the person who asked can accept an answer" };
    const answerId = params.answerId ? String(params.answerId) : null;
    if (answerId) {
      const answer = store.get(answerId);
      if (!answer || answer.replyTo !== question.id) return { ok: false, error: "that reply isn't an answer to this question" };
    }
    question.acceptedId = answerId;
    store.put(question);
    saveStateIfAvailable();
    return { ok: true, result: { post: viewDiscussion(ctx, userId, question) } };
  });

  // ── Dashboard summary ─────────────

  registerLensAction("education", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    // "My courses" = courses this user authored (courses are now a shared
    // catalog; a per-user dashboard stat means "mine", not "everyone's").
    const myCourseCount = courseStore(ctx, s).listAll().filter(c => c.authorId === userId).length;
    const enrollments = ensureEduBucket(s, "enrollments", userId);
    const progress = ensureEduBucket(s, "lessonProgress", userId);
    const skills = ensureEduBucket(s, "skills", userId);
    const certificates = ensureEduBucket(s, "certificates", userId);
    const points = ensureEduBucket(s, "energyPoints", userId);
    const today = new Date().toISOString().slice(0, 10);
    const pointsToday = points.filter(p => p.timestamp.startsWith(today)).reduce((sum, p) => sum + p.amount, 0);
    const datesWithActivity = new Set(points.map(p => new Date(p.timestamp).toISOString().slice(0, 10)));
    // UTC-anchored (see the matching comment in the gamification-status
    // handler above) — must agree with `today` a few lines up, which is
    // already UTC-based via .toISOString().slice(0,10).
    const todayDate = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    let streak = 0;
    for (let d = 0; d < 365; d++) {
      const check = new Date(todayDate.getTime() - d * 86400000).toISOString().slice(0, 10);
      if (datesWithActivity.has(check)) streak++;
      else if (d > 0) break;
    }
    const proficientSkills = skills.filter(k => k.mastery === "proficient" || k.mastery === "mastered").length;
    const masteredSkills = skills.filter(k => k.mastery === "mastered").length;
    return {
      ok: true,
      result: {
        totalCourses: myCourseCount,
        enrolledCount: enrollments.length,
        completedLessons: progress.length,
        totalSkills: skills.length,
        proficientSkills,
        masteredSkills,
        certificates: certificates.length,
        totalPoints: points.reduce((sum, p) => sum + p.amount, 0),
        pointsToday,
        streak,
        level: Math.floor(proficientSkills / 5) + 1,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ════════════════════════════════════════════════════════════════
  //  Parity backlog — video lessons, interactive exercises, learning
  //  paths, live cohorts, mastery dashboard, timestamped Q&A.
  // ════════════════════════════════════════════════════════════════

  // ── 1. Video lessons: progress scrubbing + transcript ──────────────
  // A video lesson is a lesson row whose kind === "video". We track a
  // per-user playback record (position, watched ranges, completion) and
  // an authored transcript (array of {sec,text} cues).

  registerLensAction("education", "video-progress-save", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    const positionSec = Math.max(0, Number(params.positionSec) || 0);
    const durationSec = Math.max(0, Number(params.durationSec) || 0);
    if (!lessonId) return { ok: false, error: "lessonId required" };
    const records = ensureEduBucket(s, "videoProgress", userId);
    let rec = records.find(r => r.lessonId === lessonId);
    if (!rec) {
      rec = { lessonId, positionSec: 0, durationSec, watchedSec: 0, completed: false, updatedAt: null };
      records.push(rec);
    }
    // Watched-seconds accrues monotonically by the forward delta only —
    // scrubbing backward does not inflate watch time.
    if (positionSec > rec.positionSec && positionSec - rec.positionSec <= 30) {
      rec.watchedSec += positionSec - rec.positionSec;
    }
    rec.positionSec = positionSec;
    if (durationSec > 0) rec.durationSec = durationSec;
    rec.completed = rec.durationSec > 0 && rec.watchedSec >= rec.durationSec * 0.9;
    rec.updatedAt = new Date().toISOString();
    saveStateIfAvailable();
    return {
      ok: true,
      result: {
        lessonId, positionSec: rec.positionSec, watchedSec: Math.round(rec.watchedSec),
        durationSec: rec.durationSec, completed: rec.completed,
        watchedPct: rec.durationSec > 0 ? Math.round((rec.watchedSec / rec.durationSec) * 100) : 0,
      },
    };
  });

  registerLensAction("education", "video-progress-get", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    if (!lessonId) return { ok: false, error: "lessonId required" };
    const rec = ensureEduBucket(s, "videoProgress", userId).find(r => r.lessonId === lessonId);
    if (!rec) return { ok: true, result: { lessonId, positionSec: 0, watchedSec: 0, durationSec: 0, completed: false, watchedPct: 0 } };
    return {
      ok: true,
      result: {
        lessonId, positionSec: rec.positionSec, watchedSec: Math.round(rec.watchedSec),
        durationSec: rec.durationSec, completed: rec.completed,
        watchedPct: rec.durationSec > 0 ? Math.round((rec.watchedSec / rec.durationSec) * 100) : 0,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "video-transcript-save", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    const cuesIn = Array.isArray(params.cues) ? params.cues : [];
    if (!lessonId) return { ok: false, error: "lessonId required" };
    const cues = cuesIn
      .map(c => ({ sec: Math.max(0, Number(c.sec) || 0), text: String(c.text || "").trim() }))
      .filter(c => c.text)
      .sort((a, b) => a.sec - b.sec);
    if (cues.length === 0) return { ok: false, error: "at least one transcript cue required" };
    const transcripts = ensureEduBucket(s, "videoTranscripts", userId);
    const existing = transcripts.find(t => t.lessonId === lessonId);
    if (existing) { existing.cues = cues; existing.updatedAt = new Date().toISOString(); }
    else transcripts.push({ lessonId, cues, updatedAt: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { lessonId, cueCount: cues.length } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "video-transcript-get", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    if (!lessonId) return { ok: false, error: "lessonId required" };
    const t = ensureEduBucket(s, "videoTranscripts", userId).find(x => x.lessonId === lessonId);
    return { ok: true, result: { lessonId, cues: t?.cues || [] } };
  });

  // ── 2. Interactive exercises: auto-grading + 3-tier hints ──────────
  // An exercise has steps with a typed answer key; submissions are
  // auto-graded (exact/numeric tolerance/multiple-choice), and hints
  // escalate. Khan's mastery loop: streak of correct → mastery bump.

  function gradeAnswer(step, raw) {
    const answer = String(raw == null ? "" : raw).trim();
    if (step.type === "numeric") {
      const got = parseFloat(answer);
      const want = parseFloat(step.answer);
      if (!isFinite(got) || !isFinite(want)) return false;
      const tol = Math.abs(Number(step.tolerance) || 0);
      return Math.abs(got - want) <= tol;
    }
    if (step.type === "multiple_choice") {
      return answer === String(step.answer).trim();
    }
    // text — case-insensitive exact, accepting any of pipe-delimited keys
    const keys = String(step.answer).split("|").map(k => k.trim().toLowerCase());
    return keys.includes(answer.toLowerCase());
  }

  registerLensAction("education", "exercises-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const skillId = params.skillId ? String(params.skillId) : null;
    const all = ensureEduBucket(s, "exercises", userId);
    const filtered = skillId ? all.filter(e => e.skillId === skillId) : all;
    // Strip answer keys from the listing — never leak the answer.
    const safe = filtered.map(e => ({
      id: e.id, title: e.title, skillId: e.skillId,
      stepCount: e.steps.length, createdAt: e.createdAt,
    }));
    return { ok: true, result: { exercises: safe } };
  });

  registerLensAction("education", "exercises-create", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const title = String(params.title || "").trim();
    const stepsIn = Array.isArray(params.steps) ? params.steps : [];
    if (!title) return { ok: false, error: "title required" };
    const steps = stepsIn.map((st, i) => ({
      id: `step_${i + 1}`,
      prompt: String(st.prompt || "").trim(),
      type: ["text", "numeric", "multiple_choice"].includes(st.type) ? st.type : "text",
      answer: String(st.answer == null ? "" : st.answer).trim(),
      tolerance: Number(st.tolerance) || 0,
      options: Array.isArray(st.options) ? st.options.map(o => String(o)) : [],
      hints: Array.isArray(st.hints) ? st.hints.map(h => String(h).trim()).filter(Boolean).slice(0, 3) : [],
    })).filter(st => st.prompt && st.answer);
    if (steps.length === 0) return { ok: false, error: "at least one valid step required" };
    const exercise = {
      id: uidEdu("exr"), title,
      skillId: params.skillId ? String(params.skillId) : null,
      steps,
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "exercises", userId).push(exercise);
    saveStateIfAvailable();
    return { ok: true, result: { exercise: { id: exercise.id, title, skillId: exercise.skillId, stepCount: steps.length } } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "exercises-delete", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.exerciseId || params.id || "");
    const all = ensureEduBucket(s, "exercises", userId);
    const idx = all.findIndex((e) => e.id === id);
    if (idx < 0) return { ok: false, error: "exercise not found" };
    all.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: id } };
  });

  // exercises-hint — return the next hint for a step (1-indexed escalation),
  // never the answer.
  registerLensAction("education", "exercises-hint", (ctx, _a, params = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const exerciseId = String(params.exerciseId || "");
    const stepId = String(params.stepId || "");
    const hintIndex = Math.max(0, Number(params.hintIndex) || 0);
    const exercise = ensureEduBucket(s, "exercises", userId).find(e => e.id === exerciseId);
    if (!exercise) return { ok: false, error: "exercise not found" };
    const step = exercise.steps.find(st => st.id === stepId);
    if (!step) return { ok: false, error: "step not found" };
    const hint = step.hints[hintIndex] || null;
    return {
      ok: true,
      result: {
        hint,
        hintsRemaining: Math.max(0, step.hints.length - hintIndex - 1),
        totalHints: step.hints.length,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // exercises-submit — auto-grade a step answer. Maintains a per-user
  // mastery streak; 3 correct in a row on an exercise → skill mastery
  // bump (Khan-style mastery loop).
  registerLensAction("education", "exercises-submit", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const exerciseId = String(params.exerciseId || "");
    const stepId = String(params.stepId || "");
    const exercise = ensureEduBucket(s, "exercises", userId).find(e => e.id === exerciseId);
    if (!exercise) return { ok: false, error: "exercise not found" };
    const step = exercise.steps.find(st => st.id === stepId);
    if (!step) return { ok: false, error: "step not found" };
    const correct = gradeAnswer(step, params.answer);
    const attempts = ensureEduBucket(s, "exerciseAttempts", userId);
    attempts.push({
      exerciseId, stepId, correct,
      answer: String(params.answer == null ? "" : params.answer),
      at: new Date().toISOString(),
    });
    // Mastery streak for this exercise.
    const streaks = ensureEduBucket(s, "exerciseStreaks", userId);
    let streak = streaks.find(x => x.exerciseId === exerciseId);
    if (!streak) { streak = { exerciseId, current: 0, best: 0, masteryBumped: false }; streaks.push(streak); }
    if (correct) {
      streak.current += 1;
      streak.best = Math.max(streak.best, streak.current);
    } else {
      streak.current = 0;
    }
    let pointsAwarded = 0;
    let masteryBumped = false;
    if (correct) {
      pointsAwarded = 20;
      ensureEduBucket(s, "energyPoints", userId).push({ amount: 20, source: "exercise_correct", exerciseId, timestamp: new Date().toISOString() });
      // 3-in-a-row → mastery bump on the linked skill (once).
      if (streak.current >= 3 && exercise.skillId && !streak.masteryBumped) {
        const skill = ensureEduBucket(s, "skills", userId).find(k => k.id === exercise.skillId);
        if (skill) {
          const idx = MASTERY_LEVELS.indexOf(skill.mastery);
          if (idx < MASTERY_LEVELS.length - 1) skill.mastery = MASTERY_LEVELS[idx + 1];
          skill.attempts = (skill.attempts || 0) + 1;
          skill.lastPracticedAt = new Date().toISOString();
          masteryBumped = true;
          streak.masteryBumped = true;
        }
      }
    }
    saveStateIfAvailable();
    return {
      ok: true,
      result: {
        correct, pointsAwarded, masteryBumped,
        streak: streak.current, bestStreak: streak.best,
        explanation: correct ? null : (step.hints[0] || "Not quite — review the prompt and try again."),
      },
    };
  });

  // ── 3. Learning paths: prerequisite sequencing across courses ──────
  // A path is an ordered list of course IDs. Steps unlock only when all
  // prior steps' courses are completed (all lessons done).

  registerLensAction("education", "paths-list", (ctx, _a, _p = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const paths = ensureEduBucket(s, "learningPaths", userId);
    const store = courseStore(ctx, s);
    const progress = ensureEduBucket(s, "lessonProgress", userId);
    const enriched = paths.map(p => {
      let unlocked = true;
      let completedSteps = 0;
      const steps = p.courseIds.map((cid) => {
        const course = store.get(cid);
        const total = course?.lessons?.length || 0;
        const done = progress.filter(pr => pr.courseId === cid).length;
        const courseComplete = total > 0 && done >= total;
        const step = {
          courseId: cid,
          courseTitle: course?.title || "(missing course)",
          totalLessons: total,
          completedLessons: done,
          progressPct: total > 0 ? Math.round((done / total) * 100) : 0,
          courseComplete,
          unlocked,
        };
        if (courseComplete) completedSteps++;
        // Next step locks until this one is complete.
        unlocked = unlocked && courseComplete;
        return step;
      });
      return {
        id: p.id, title: p.title, description: p.description,
        steps,
        totalSteps: steps.length,
        completedSteps,
        progressPct: steps.length > 0 ? Math.round((completedSteps / steps.length) * 100) : 0,
        complete: steps.length > 0 && completedSteps === steps.length,
        createdAt: p.createdAt,
      };
    });
    return { ok: true, result: { paths: enriched } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("education", "paths-create", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const title = String(params.title || "").trim();
    const courseIds = Array.isArray(params.courseIds) ? params.courseIds.map(c => String(c)).filter(Boolean) : [];
    if (!title) return { ok: false, error: "title required" };
    if (courseIds.length === 0) return { ok: false, error: "at least one course required" };
    const path = {
      id: uidEdu("path"), title,
      description: String(params.description || ""),
      courseIds,
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "learningPaths", userId).push(path);
    saveStateIfAvailable();
    return { ok: true, result: { path } };
  });

  registerLensAction("education", "paths-reorder", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const courseIds = Array.isArray(params.courseIds) ? params.courseIds.map(c => String(c)).filter(Boolean) : [];
    const path = ensureEduBucket(s, "learningPaths", userId).find(p => p.id === id);
    if (!path) return { ok: false, error: "path not found" };
    if (courseIds.length === 0) return { ok: false, error: "courseIds required" };
    // Only accept a reorder that is a permutation of the existing set.
    const same = courseIds.length === path.courseIds.length &&
      courseIds.every(c => path.courseIds.includes(c));
    if (!same) return { ok: false, error: "courseIds must be a permutation of the path" };
    path.courseIds = courseIds;
    saveStateIfAvailable();
    return { ok: true, result: { path } };
  });

  registerLensAction("education", "paths-delete", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const id = String(params.id || "");
    const list = ensureEduBucket(s, "learningPaths", userId);
    const idx = list.findIndex(p => p.id === id);
    if (idx < 0) return { ok: false, error: "path not found" };
    list.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── 4. Live cohorts: classroom sessions with instructor ────────────
  // A cohort session has a scheduled time, instructor, roster, and a
  // live status. Learners join/leave; instructor opens/closes the room.

  // Cohorts are shared course-scoped live sessions — any user can list/
  // join/leave any cohort (open enrollment, like the discussions forum
  // above), but the scheduling author is the only one who can transition
  // its status (cohorts-set-status), same ownership-gate shape as courses.

  registerLensAction("education", "cohorts-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = cohortStore(ctx, s);
    const courseId = params.courseId ? String(params.courseId) : null;
    const canSee = courseVisibilityFilter(ctx, s, userId);
    const all = (courseId ? store.listByCourse(courseId) : store.listAll())
      .filter(c => c.authorId === userId || canSee(c.courseId));
    const cohorts = all.slice()
      .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)))
      .map(c => viewCohort(ctx, userId, c));
    return { ok: true, result: { cohorts } };
  });

  registerLensAction("education", "cohorts-create", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const err = eduFirstErr(eduStrict(params.title, 200, "Cohort title"),
      eduStrict(params.instructor, 120, "Instructor"), eduStrict(params.agenda, 2000, "Agenda"),
      eduStrictNum(params.durationMin, "Duration minutes", { min: 1, integer: true }),
      eduStrictNum(params.capacity, "Capacity", { min: 1, integer: true }));
    if (err) return { ok: false, error: err };
    const title = typeof params.title === "string" ? params.title.trim() : "";
    const instructor = typeof params.instructor === "string" ? params.instructor.trim() : "";
    if (!title) return { ok: false, error: "title required" };
    if (!instructor) return { ok: false, error: "instructor required" };
    let scheduledAt = new Date().toISOString();
    if (params.scheduledAt !== undefined && params.scheduledAt !== null && params.scheduledAt !== "") {
      if (typeof params.scheduledAt !== "string" || !eduCivilDay(params.scheduledAt)
        || (params.scheduledAt.trim().length > 10 && Number.isNaN(Date.parse(params.scheduledAt))))
        {return { ok: false, error: "Give a real scheduled date (YYYY-MM-DD) — nothing was changed." };}
      scheduledAt = params.scheduledAt.trim();
    }
    let courseId = null;
    if (params.courseId !== undefined && params.courseId !== null && params.courseId !== "") {
      if (typeof params.courseId !== "string") return { ok: false, error: "course not found" };
      const course = courseStore(ctx, s).get(params.courseId);
      if (!course || !courseRecordsVisibleTo(ctx, s, params.courseId, userId))
        {return { ok: false, error: "course not found" };}
      courseId = params.courseId;
    }
    const cohort = {
      id: uidEdu("cohort"), authorId: userId, title, instructor,
      courseId,
      scheduledAt,
      durationMin: params.durationMin ?? 60,
      capacity: params.capacity ?? 30,
      status: "scheduled",
      roster: [],
      agenda: typeof params.agenda === "string" ? params.agenda.trim() : "",
      startedAt: null, endedAt: null,
      createdAt: new Date().toISOString(),
    };
    cohortStore(ctx, s).put(cohort);
    saveStateIfAvailable();
    return { ok: true, result: { cohort } };
  });

  // The scheduling author may name a roster member (tests and instructor
  // tools). Every other caller joins or leaves only as themselves —
  // params.learner is ignored so it cannot plant or evict someone else.
  function cohortRosterActor(cohort, userId, params) {
    const requested = params.learner != null ? String(params.learner).trim() : "";
    if (cohort.authorId && cohort.authorId === userId && requested) return requested;
    return userId;
  }
  // Author mutation responses keep the stored roster (they manage it).
  // Everyone else's response is the redacted view.
  function presentCohort(ctx, userId, cohort) {
    if (cohort.authorId && cohort.authorId === userId) return cohort;
    return viewCohort(ctx, userId, cohort);
  }

  registerLensAction("education", "cohorts-join", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = cohortStore(ctx, s);
    const id = String(params.id || "");
    const cohort = store.get(id);
    if (!cohort || (cohort.authorId !== userId && !courseRecordsVisibleTo(ctx, s, cohort.courseId, userId))) return { ok: false, error: "cohort not found" };
    if (cohort.status === "ended") return { ok: false, error: "cohort has ended" };
    const learner = cohortRosterActor(cohort, userId, params);
    if (cohort.roster.includes(learner)) return { ok: false, error: "already on roster" };
    if (cohort.roster.length >= cohort.capacity) return { ok: false, error: "cohort at capacity" };
    cohort.roster.push(learner);
    store.put(cohort);
    saveStateIfAvailable();
    return { ok: true, result: { cohort: presentCohort(ctx, userId, cohort) } };
  });

  registerLensAction("education", "cohorts-leave", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = cohortStore(ctx, s);
    const id = String(params.id || "");
    const cohort = store.get(id);
    if (!cohort) return { ok: false, error: "cohort not found" };
    const learner = cohortRosterActor(cohort, userId, params);
    const idx = cohort.roster.indexOf(learner);
    if (idx < 0) return { ok: false, error: "not on roster" };
    cohort.roster.splice(idx, 1);
    store.put(cohort);
    saveStateIfAvailable();
    return { ok: true, result: { cohort: presentCohort(ctx, userId, cohort) } };
  });

  // cohorts-set-status — the scheduling author transitions scheduled → live
  // → ended. Ownership-gated: any other caller (even a roster member) is
  // rejected, matching the courses mutation-gate shape.
  registerLensAction("education", "cohorts-set-status", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const store = cohortStore(ctx, s);
    const id = String(params.id || "");
    const status = String(params.status || "");
    if (!["scheduled", "live", "ended"].includes(status)) return { ok: false, error: "status must be scheduled|live|ended" };
    const cohort = store.get(id);
    if (!cohort) return { ok: false, error: "cohort not found" };
    if (cohort.authorId && cohort.authorId !== userId) return { ok: false, error: "not authorized: only the scheduling instructor can change cohort status" };
    cohort.status = status;
    if (status === "live") cohort.startedAt = new Date().toISOString();
    if (status === "ended") cohort.endedAt = new Date().toISOString();
    store.put(cohort);
    saveStateIfAvailable();
    return { ok: true, result: { cohort: viewCohort(ctx, userId, cohort) } };
  });

  // ── 5. Mastery / streak dashboard: knowledge-state per skill ───────
  // Aggregates the real skill mastery, exercise streaks, video coverage
  // and energy points into a knowledge-state report. No fabricated data.

  registerLensAction("education", "mastery-dashboard", (ctx, _a, _p = {}) => {
  try {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const skills = ensureEduBucket(s, "skills", userId);
    const exerciseStreaks = ensureEduBucket(s, "exerciseStreaks", userId);
    const points = ensureEduBucket(s, "energyPoints", userId);
    const videoProgress = ensureEduBucket(s, "videoProgress", userId);

    // Knowledge state per skill: mastery level + numeric weight.
    const masteryWeight = { not_started: 0, attempted: 25, familiar: 50, proficient: 75, mastered: 100 };
    const skillStates = skills.map(k => ({
      skillId: k.id, name: k.name, subject: k.subject,
      mastery: k.mastery,
      masteryScore: masteryWeight[k.mastery] ?? 0,
      attempts: k.attempts || 0,
      lastPracticedAt: k.lastPracticedAt || null,
    }));

    // Per-subject rollup.
    const bySubject = {};
    for (const st of skillStates) {
      if (!bySubject[st.subject]) bySubject[st.subject] = { subject: st.subject, skills: 0, totalScore: 0 };
      bySubject[st.subject].skills++;
      bySubject[st.subject].totalScore += st.masteryScore;
    }
    const subjects = Object.values(bySubject).map(b => ({
      subject: b.subject,
      skills: b.skills,
      avgMastery: b.skills > 0 ? Math.round(b.totalScore / b.skills) : 0,
    })).sort((a, b) => b.avgMastery - a.avgMastery);

    // Day-by-day activity for the last 30 days (real point timestamps).
    // UTC-anchored — see the matching comment on gamification-status's
    // identical pattern above; the `date` values below come from
    // .toISOString().slice(0,10), so the anchor must be UTC too.
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    const dayMs = 86400000;
    const activity = [];
    for (let d = 29; d >= 0; d--) {
      const date = new Date(today.getTime() - d * dayMs).toISOString().slice(0, 10);
      const dayPoints = points.filter(p => String(p.timestamp).startsWith(date)).reduce((sum, p) => sum + p.amount, 0);
      activity.push({ date, points: dayPoints, active: dayPoints > 0 });
    }
    // Streak: consecutive active days ending today.
    let streak = 0;
    for (let i = activity.length - 1; i >= 0; i--) {
      if (activity[i].active) streak++;
      else if (i < activity.length - 1) break;
    }
    let bestStreak = 0, run = 0;
    for (const a of activity) {
      if (a.active) { run++; bestStreak = Math.max(bestStreak, run); }
      else run = 0;
    }

    const bestExerciseStreak = exerciseStreaks.reduce((m, x) => Math.max(m, x.best || 0), 0);
    const videosCompleted = videoProgress.filter(v => v.completed).length;
    const overallMastery = skillStates.length > 0
      ? Math.round(skillStates.reduce((sum, st) => sum + st.masteryScore, 0) / skillStates.length)
      : 0;

    return {
      ok: true,
      result: {
        overallMastery,
        totalSkills: skillStates.length,
        masteredSkills: skillStates.filter(st => st.mastery === "mastered").length,
        proficientSkills: skillStates.filter(st => st.mastery === "proficient" || st.mastery === "mastered").length,
        streak,
        bestStreak,
        bestExerciseStreak,
        videosCompleted,
        totalPoints: points.reduce((sum, p) => sum + p.amount, 0),
        skillStates: skillStates.sort((a, b) => b.masteryScore - a.masteryScore),
        subjects,
        activity,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── 6. Lesson-timestamped Q&A threads ─────────────────────────────
  // Questions anchored to a specific second within a lesson video, with
  // threaded answers and accepted-answer marking.

  registerLensAction("education", "lesson-qa-list", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = params.lessonId ? String(params.lessonId) : null;
    const all = ensureEduBucket(s, "lessonQA", userId);
    const threads = (lessonId ? all.filter(q => q.lessonId === lessonId) : all)
      .slice()
      .sort((a, b) => (a.timestampSec - b.timestampSec) || String(a.createdAt).localeCompare(String(b.createdAt)));
    return { ok: true, result: { threads } };
  });

  registerLensAction("education", "lesson-qa-ask", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const lessonId = String(params.lessonId || "");
    const text = String(params.text || "").trim();
    const timestampSec = Math.max(0, Number(params.timestampSec) || 0);
    if (!lessonId || !text) return { ok: false, error: "lessonId and text required" };
    const thread = {
      id: uidEdu("qa"), lessonId, text, timestampSec,
      author: userId,
      upvotes: 0,
      resolved: false,
      answers: [],
      createdAt: new Date().toISOString(),
    };
    ensureEduBucket(s, "lessonQA", userId).push(thread);
    saveStateIfAvailable();
    return { ok: true, result: { thread } };
  });

  registerLensAction("education", "lesson-qa-answer", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const threadId = String(params.threadId || "");
    const text = String(params.text || "").trim();
    if (!threadId || !text) return { ok: false, error: "threadId and text required" };
    const thread = ensureEduBucket(s, "lessonQA", userId).find(q => q.id === threadId);
    if (!thread) return { ok: false, error: "thread not found" };
    const answer = {
      id: uidEdu("ans"), text, author: userId,
      accepted: false,
      upvotes: 0,
      createdAt: new Date().toISOString(),
    };
    thread.answers.push(answer);
    saveStateIfAvailable();
    return { ok: true, result: { thread } };
  });

  // lesson-qa-accept — mark one answer as accepted; resolves the thread.
  registerLensAction("education", "lesson-qa-accept", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const threadId = String(params.threadId || "");
    const answerId = String(params.answerId || "");
    if (!threadId || !answerId) return { ok: false, error: "threadId and answerId required" };
    const thread = ensureEduBucket(s, "lessonQA", userId).find(q => q.id === threadId);
    if (!thread) return { ok: false, error: "thread not found" };
    const answer = thread.answers.find(a => a.id === answerId);
    if (!answer) return { ok: false, error: "answer not found" };
    for (const a of thread.answers) a.accepted = a.id === answerId;
    thread.resolved = true;
    saveStateIfAvailable();
    return { ok: true, result: { thread } };
  });

  registerLensAction("education", "lesson-qa-upvote", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const threadId = String(params.threadId || "");
    const answerId = params.answerId ? String(params.answerId) : null;
    const thread = ensureEduBucket(s, "lessonQA", userId).find(q => q.id === threadId);
    if (!thread) return { ok: false, error: "thread not found" };
    if (answerId) {
      const answer = thread.answers.find(a => a.id === answerId);
      if (!answer) return { ok: false, error: "answer not found" };
      answer.upvotes++;
      saveStateIfAvailable();
      return { ok: true, result: { upvotes: answer.upvotes, target: "answer" } };
    }
    thread.upvotes++;
    saveStateIfAvailable();
    return { ok: true, result: { upvotes: thread.upvotes, target: "thread" } };
  });

  // feed — ingest real quiz questions from the Open Trivia Database as
  // visible DTUs. Free public API, no key.
  registerLensAction("education", "feed", async (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 10)));
    try {
      // Through the SSRF-guarded chokepoint like every other outbound read.
      const r = await fetchPublicUrl(`https://opentdb.com/api.php?amount=${limit}&type=multiple`);
      if (!r.ok) return { ok: false, error: `opentdb ${r.status}` };
      const data = await r.json();
      const decode = (t) => String(t || "").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&eacute;/g, "é");
      const questions = (Array.isArray(data?.results) ? data.results : []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const q of questions) {
        const question = decode(q.question);
        const id = `trivia_${question.slice(0, 60)}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const answer = decode(q.correct_answer);
        const title = `Study question: ${question.slice(0, 80)}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${question}\n\nAnswer: ${answer}\n\nCategory: ${decode(q.category)} · Difficulty: ${q.difficulty}`,
          tags: ["education", "feed", "quiz", "opentdb", q.difficulty].filter(Boolean),
          source: "opentdb-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { question, answer, category: decode(q.category), difficulty: q.difficulty },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveStateIfAvailable();
      return { ok: true, result: { ingested, skipped, source: "opentdb-quiz-questions", dtuIds } };
    } catch (e) {
      return { ok: false, error: `opentdb unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  registerLensAction("education", "bench-last", (ctx) => {
    try {
      const s = getEduState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const row = s.bench.get(eduActor(ctx)) || null;
      return {
        ok: true,
        result: {
          grade: row?.grade || null,
          prog: row?.prog || null,
          mintedDtuId: row?.mintedDtuId || null,
        },
      };
    } catch (e) { return handlerFailure(e); }
  });

  registerLensAction("education", "bench-note-mint", (ctx, _a, params = {}) => {
    try {
      const dtuId = String(params.dtuId || "").trim();
      if (!dtuId) return { ok: false, error: "dtuId required" };
      rememberBench(ctx, { mintedDtuId: dtuId });
      return { ok: true, result: { mintedDtuId: dtuId } };
    } catch (e) { return handlerFailure(e); }
  });
  // ── The Register (teacher room, approved look 2026-12-22 08:27 ET v2) ──
  // Full-width register over the shared assignments substrate. Roster
  // states are returned / handed-in (awaiting marking) / not-started and
  // reconcile to the roster; there is no Drafting state because no draft
  // record exists. Returning work stamps score + margin feedback only on
  // the course author's confirmation. Attendance is teacher-recorded for
  // a stated date, never live presence. Gradebook distribution/median
  // come from returned work only. Raw learner ids never leave the server
  // (actorIdentity + opaque rowKeys).
  function regValidDay(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  function regLetter(pct) { return pct >= 90 ? "A" : pct >= 80 ? "B" : pct >= 70 ? "C" : pct >= 60 ? "D" : "F"; }
  function regRoster(ctx, s, courseId) {
    const byUid = new Map();
    if (s.enrollments instanceof Map) {
      for (const [uid, list] of s.enrollments.entries()) {
        if (!Array.isArray(list)) continue;
        const e = list.find((x) => x && x.courseId === courseId);
        if (e) byUid.set(String(uid), { uid: String(uid), rowKey: e.id, enrollmentId: e.id, enrolledAt: e.enrolledAt || null, leftCourse: false });
      }
    }
    try {
      const db = getEduDb(ctx);
      if (db) {
        for (const r of db.prepare("SELECT user_id FROM edu_enrollments WHERE course_id = ?").all(courseId)) {
          const uid = String(r.user_id);
          if (!byUid.has(uid)) byUid.set(uid, { uid, rowKey: `enr_${hashEdu(uid + courseId).toString(36)}`, enrollmentId: null, enrolledAt: null, leftCourse: false });
        }
      }
    } catch { /* pre-517 DB: bucket roster only */ }
    for (const sb of readEduBucket(s, "submissions", courseId)) {
      const uid = String(sb.learnerId || "");
      if (uid && !byUid.has(uid)) {
        byUid.set(uid, { uid, rowKey: `left_${hashEdu(uid + courseId).toString(36)}`, enrollmentId: null, enrolledAt: null, leftCourse: true });
      }
    }
    return [...byUid.values()];
  }
  function regGradeView(grade) {
    if (!grade) return null;
    return {
      score: grade.score, maxPoints: grade.maxPoints, pct: grade.pct,
      letter: regLetter(grade.pct), feedback: grade.feedback || "",
      rubricScores: Array.isArray(grade.rubricScores) ? grade.rubricScores : [],
      returnedAt: grade.returnedAt,
    };
  }
  function regClassView(ctx, s, viewerId, course, today) {
    const assignments = readEduBucket(s, "assignments", course.id).slice()
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const submissions = readEduBucket(s, "submissions", course.id);
    const rosterRaw = regRoster(ctx, s, course.id);
    const attList = readEduBucket(s, "registerAttendance", course.id);
    const attToday = attList.find((a) => a.date === today) || null;
    const latestSub = (uid, assignmentId) => submissions
      .filter((sb) => String(sb.learnerId) === uid && sb.assignmentId === assignmentId)
      .sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt))).at(-1) || null;
    const roster = rosterRaw.map((r) => {
      const cells = {};
      let handIns = 0, returnedCount = 0;
      for (const a of assignments) {
        const sb = latestSub(r.uid, a.id);
        const count = submissions.filter((x) => String(x.learnerId) === r.uid && x.assignmentId === a.id).length;
        const state = sb?.grade ? "returned" : sb ? "handed_in" : "not_started";
        if (sb) handIns++;
        if (sb?.grade) returnedCount++;
        cells[a.id] = {
          state, submissionId: sb?.id || null, submissions: count,
          submittedAt: sb?.submittedAt || null,
          text: sb?.text || null,
          peerReviews: Array.isArray(sb?.peerReviews) ? sb.peerReviews.length : 0,
          grade: regGradeView(sb?.grade),
        };
      }
      return {
        rowKey: r.rowKey, enrollmentId: r.enrollmentId, enrolledAt: r.enrolledAt,
        leftCourse: r.leftCourse,
        learner: actorIdentity(ctx, viewerId, r.uid, "Learner"),
        attendanceToday: attToday?.marks?.[r.rowKey] || null,
        cells, handIns, returnedCount,
      };
    });
    const assignmentViews = assignments.map((a) => {
      const states = roster.map((r) => r.cells[a.id].state);
      const returned = states.filter((x) => x === "returned").length;
      const marking = states.filter((x) => x === "handed_in").length;
      const notStarted = states.filter((x) => x === "not_started").length;
      return {
        id: a.id, title: a.title, description: a.description || "",
        dueAt: a.dueAt || null, maxPoints: a.maxPoints, peerReviewCount: a.peerReviewCount || 0,
        rubric: Array.isArray(a.rubric) ? a.rubric : [], createdAt: a.createdAt,
        flow: { set: roster.length, handedIn: returned + marking, marking, returned, notStarted },
      };
    });
    const returnedPcts = [];
    for (const r of roster) {for (const a of assignments) {
      const g = r.cells[a.id].grade;
      if (g) returnedPcts.push(g.pct);
    }}
    const bands = [["90–100", 90, 101], ["80–89", 80, 90], ["70–79", 70, 80], ["60–69", 60, 70], ["below 60", 0, 60]];
    const distribution = bands.map(([band, lo, hi]) => ({ band, count: returnedPcts.filter((p) => p >= lo && p < hi).length }));
    const sortedPcts = returnedPcts.slice().sort((x, y) => x - y);
    const medianPct = sortedPcts.length
      ? (sortedPcts.length % 2 ? sortedPcts[(sortedPcts.length - 1) / 2]
        : Math.round(((sortedPcts[sortedPcts.length / 2 - 1] + sortedPcts[sortedPcts.length / 2]) / 2) * 10) / 10)
      : null;
    const needsAttention = [];
    for (const a of assignmentViews) {
      const dueDay = a.dueAt ? String(a.dueAt).slice(0, 10) : null;
      for (const r of roster) {
        const cell = r.cells[a.id];
        const who = r.learner.displayName || r.learner.label || "Learner";
        if (cell.state === "not_started" && dueDay && dueDay < today) {
          needsAttention.push({ kind: "not_started_past_due", assignmentId: a.id, rowKey: r.rowKey, reason: `${who} — not started on “${a.title}”, past due (due ${dueDay}).` });
        } else if (cell.state === "handed_in" && cell.submittedAt) {
          const ageDays = Math.floor((Date.parse(today) - Date.parse(String(cell.submittedAt).slice(0, 10))) / 86400000);
          if (ageDays >= 2) needsAttention.push({ kind: "awaiting_marking", assignmentId: a.id, rowKey: r.rowKey, reason: `${who} — “${a.title}” handed in ${ageDays} days ago, awaiting marking.` });
        } else if (cell.state === "returned" && cell.grade && cell.grade.pct < 60) {
          needsAttention.push({ kind: "returned_below_60", assignmentId: a.id, rowKey: r.rowKey, reason: `${who} — “${a.title}” returned at ${cell.grade.pct}%, below 60%.` });
        }
      }
    }
    const attCounts = { present: 0, late: 0, absent: 0, unmarked: 0 };
    for (const r of roster) {
      if (r.attendanceToday && attCounts[r.attendanceToday] != null) attCounts[r.attendanceToday]++;
      else attCounts.unmarked++;
    }
    return {
      courseId: course.id, title: course.title, status: course.status,
      rosterCount: roster.length, roster, assignments: assignmentViews,
      gradebook: {
        distribution, medianPct, returnedCount: returnedPcts.length,
        basis: `Returned work only (${returnedPcts.length} returned). Handed-in and not-started work is not in the distribution or median.`,
      },
      needsAttention: needsAttention.slice(0, 12), needsAttentionTotal: needsAttention.length,
      attendance: { date: today, ...attCounts, markedAt: attToday?.markedAt || null },
      day: {
        dueToday: assignmentViews.filter((a) => a.dueAt && String(a.dueAt).slice(0, 10) === today).length,
        pastDue: assignmentViews.filter((a) => a.dueAt && String(a.dueAt).slice(0, 10) < today && a.flow.notStarted > 0).length,
        returnsToday: roster.reduce((n, r) => n + assignments.filter((a) => r.cells[a.id].grade?.returnedAt?.slice(0, 10) === today).length, 0),
        awaitingMarking: assignmentViews.reduce((n, a) => n + a.flow.marking, 0),
      },
    };
  }

  registerLensAction("education", "register-board", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    if (params.today !== undefined && params.today !== null && params.today !== "" && !regValidDay(params.today))
      {return { ok: false, error: "Give a real today (YYYY-MM-DD) — nothing was changed." };}
    const today = regValidDay(params.today) || new Date().toISOString().slice(0, 10);
    const store = courseStore(ctx, s);
    const all = store.listAll();
    const teaching = all.filter((c) => c.authorId === userId)
      .map((c) => regClassView(ctx, s, userId, c, today));
    // Learning side: courses I'm enrolled in (bucket or durable table)
    // plus any course I handed work into.
    const myCourseIds = new Set(readEduBucket(s, "enrollments", userId).map((e) => e.courseId));
    try {
      const db = getEduDb(ctx);
      if (db && userId !== "anon") {
        for (const r of db.prepare("SELECT course_id FROM edu_enrollments WHERE user_id = ?").all(userId)) myCourseIds.add(String(r.course_id));
      }
    } catch { /* bucket only */ }
    if (s.submissions instanceof Map) {
      for (const [courseId, list] of s.submissions.entries()) {
        if (Array.isArray(list) && list.some((sb) => String(sb.learnerId) === userId)) myCourseIds.add(courseId);
      }
    }
    const learning = [...myCourseIds].map((courseId) => {
      const course = store.get(courseId);
      if (!course || course.authorId === userId) return null;
      const assignments = readEduBucket(s, "assignments", courseId).map((a) => {
        const mine = readEduBucket(s, "submissions", courseId)
          .filter((sb) => sb.assignmentId === a.id && String(sb.learnerId) === userId)
          .sort((x, y) => String(x.submittedAt).localeCompare(String(y.submittedAt))).at(-1) || null;
        return {
          id: a.id, title: a.title, description: a.description || "", dueAt: a.dueAt || null,
          maxPoints: a.maxPoints, peerReviewCount: a.peerReviewCount || 0,
          rubric: Array.isArray(a.rubric) ? a.rubric : [],
          myState: mine?.grade ? "returned" : mine ? "handed_in" : "not_started",
          mySubmission: mine ? {
            id: mine.id, text: mine.text, submittedAt: mine.submittedAt,
            peerReviews: (mine.peerReviews || []).map((r) => ({ score: r.score, feedback: r.feedback, reviewedAt: r.reviewedAt, reviewer: { label: "Classmate" } })),
            grade: regGradeView(mine.grade),
          } : null,
        };
      });
      return { courseId, courseTitle: course.title, assignments };
    }).filter(Boolean);
    return {
      ok: true,
      result: {
        today, teaching, learning,
        aggregate: {
          teachingCourses: teaching.length,
          learners: teaching.reduce((n, c) => n + c.rosterCount, 0),
          assignments: teaching.reduce((n, c) => n + c.assignments.length, 0),
          awaitingMarking: teaching.reduce((n, c) => n + c.day.awaitingMarking, 0),
          returned: teaching.reduce((n, c) => n + c.gradebook.returnedCount, 0),
          needsAttention: teaching.reduce((n, c) => n + c.needsAttentionTotal, 0),
        },
        note: "Register states come from hand-in records: returned, handed in awaiting marking, or not started. There is no drafting state — Concord holds no draft record. Attendance is teacher-recorded, not live presence.",
      },
    };
  });

  registerLensAction("education", "register-return", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const feedbackS = eduStrict(params.feedback, 2000, "Margin feedback");
    if (feedbackS.error) return { ok: false, error: feedbackS.error };
    if (params.rubricScores !== undefined && !Array.isArray(params.rubricScores))
      {return { ok: false, error: "Rubric scores must be a list — nothing was changed." };}
    const submissionId = String(params.submissionId || "");
    const feedback = feedbackS.value || "";
    if (!submissionId) return { ok: false, error: "submissionId required" };
    if (!feedback) return { ok: false, error: "margin feedback required — a grade stamp without words is not a return" };
    const submission = findCourseRecord(s, "submissions", (sb) => sb.id === submissionId);
    if (!submission) return { ok: false, error: "submission not found" };
    const assignment = findCourseRecord(s, "assignments", (a) => a.id === submission.assignmentId);
    if (!assignment) return { ok: false, error: "assignment not found" };
    const course = courseStore(ctx, s).get(assignment.courseId);
    if (!course || course.authorId !== userId) {
      return { ok: false, error: "not authorized: only the course author can return work with a grade" };
    }
    const maxPoints = Math.max(1, Number(assignment.maxPoints) || 100);
    const scoreS = eduStrictNum(params.score, "Score", { max: maxPoints });
    if (scoreS.error) return { ok: false, error: scoreS.error };
    const score = params.score;
    if (typeof score !== "number") {
      return { ok: false, error: `score must be between 0 and ${maxPoints} (the assignment maxPoints)` };
    }
    const rubric = Array.isArray(assignment.rubric) ? assignment.rubric : [];
    const rubricScores = [];
    if (Array.isArray(params.rubricScores)) {
      for (const rs of params.rubricScores) {
        if (!rs || typeof rs !== "object" || Array.isArray(rs))
          {return { ok: false, error: "Each rubric score must be a record — nothing was changed." };}
        const critNameS = eduStrict(rs.criterion ?? rs.name, 120, "Rubric criterion");
        if (critNameS.error) return { ok: false, error: critNameS.error };
        const criterion = critNameS.value || "";
        const crit = rubric.find((c) => String(c?.criterion || c?.name || "") === criterion);
        if (!crit) return { ok: false, error: `rubric criterion not on this assignment: ${criterion || "(blank)"}` };
        if (rubricScores.some((r) => r.criterion === criterion))
          {return { ok: false, error: `rubric criterion scored twice: ${criterion} — nothing was changed.` };}
        const critMax = Number(crit.max ?? crit.points);
        const critScoreS = eduStrictNum(rs.score, `${criterion} score`,
          { max: Number.isFinite(critMax) ? critMax : Infinity });
        if (critScoreS.error) return { ok: false, error: critScoreS.error };
        const critScore = rs.score;
        if (typeof critScore !== "number") {
          return { ok: false, error: `${criterion} score must be between 0 and ${critMax}` };
        }
        rubricScores.push({ criterion, score: critScore, max: Number.isFinite(critMax) ? critMax : null });
      }
    }
    const wasReturned = !!submission.grade;
    submission.grade = {
      score, maxPoints,
      pct: Math.round((score / maxPoints) * 1000) / 10,
      feedback, rubricScores,
      returnedAt: new Date().toISOString(),
    };
    submission.status = "returned";
    saveStateIfAvailable();
    return {
      ok: true,
      result: {
        submissionId, assignmentId: assignment.id, courseId: course.id,
        grade: regGradeView(submission.grade),
        note: wasReturned
          ? `Re-returned ${score}/${maxPoints} — the new stamp replaced the previous grade and feedback.`
          : `Returned ${score}/${maxPoints} (${submission.grade.pct}%). The stamp is on the register row and the learner sees the grade with your margin feedback.`,
      },
    };
  });

  registerLensAction("education", "register-attendance", (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const courseId = String(params.courseId || "");
    const date = regValidDay(params.date);
    if (!courseId) return { ok: false, error: "courseId required" };
    if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD) for attendance." };
    const course = courseStore(ctx, s).get(courseId);
    if (!course || course.authorId !== userId) {
      return { ok: false, error: "not authorized: only the course author marks the register" };
    }
    if (!params.marks || typeof params.marks !== "object" || Array.isArray(params.marks))
      {return { ok: false, error: "Attendance marks must be a record of roster rows — nothing was changed." };}
    const marksIn = params.marks;
    const rosterKeys = new Set(regRoster(ctx, s, courseId).map((r) => r.rowKey));
    const marks = {};
    for (const [rowKey, status] of Object.entries(marksIn)) {
      if (!rosterKeys.has(rowKey)) return { ok: false, error: `attendance mark for a row not on the roster: ${rowKey}` };
      if (!["present", "late", "absent"].includes(status)) {
        return { ok: false, error: `attendance must be present, late or absent (got ${status})` };
      }
      marks[rowKey] = status;
    }
    const list = ensureEduBucket(s, "registerAttendance", courseId);
    const existing = list.findIndex((a) => a.date === date);
    const record = { date, marks, markedAt: new Date().toISOString() };
    if (existing >= 0) list[existing] = record; else list.push(record);
    saveStateIfAvailable();
    const counts = { present: 0, late: 0, absent: 0 };
    for (const v of Object.values(marks)) counts[v]++;
    return {
      ok: true,
      result: {
        courseId, date, counts, marked: Object.keys(marks).length, roster: rosterKeys.size,
        note: `Attendance recorded by you for ${date}: ${counts.present} present, ${counts.late} late, ${counts.absent} absent. Teacher-recorded — Concord does not detect presence.`,
      },
    };
  });

  registerLensAction("education", "register-calendar", async (ctx, _a, params = {}) => {
    const s = getEduState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = eduActor(ctx);
    const titleS = eduStrict(params.title, 200, "Reminder title");
    if (titleS.error) return { ok: false, error: titleS.error };
    const title = titleS.value || "";
    if (!title) return { ok: false, error: "reminder title required" };
    const date = regValidDay(params.date);
    if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the reminder." };
    const timeS = eduValidTime(params.time);
    if (timeS.error) return { ok: false, error: timeS.error };
    const endParts = timeS.value.split(":").map(Number);
    const endTotal = endParts[0] * 60 + endParts[1] + 30;
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    if (!(s.registerReceipts instanceof Map)) s.registerReceipts = new Map();
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}`;
    const marker = `education-register:${title.toLowerCase()}:${date}`;
    if (s.registerReceipts.has(key)) {
      const existing = s.registerReceipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        if (!alive && conclusive) s.registerReceipts.delete(key);
      }
      if (s.registerReceipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that title and date — verified alive, no duplicate made." } };
      }
      if (s.registerReceipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that title and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T${timeS.value}:00.000Z`, end: `${date}T${endTime}:00.000Z`, allDay: false,
        description: `Register reminder from your course records. Hand-in state is in The Register — check it there. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    s.registerReceipts.set(key, { eventId: calEventId || null, marker, at: new Date().toISOString() });
    saveStateIfAvailable();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Reminder in Calendar for ${date}. Reminder only — hand-ins are recorded in The Register.` } };
  });


  // Generic export: own authored courses + their assignments, and
  // own hand-ins, exactly once. Learner ids and learner work text
  // never ride a teacher export; raw state leg excluded.
  registerLensExportProvider("education", (ctx) => {
    const s = getEduState();
    if (!s) return [];
    const userId = eduActor(ctx);
    const rows = [];
    const store = courseStore(ctx, s);
    for (const course of store.listAll().filter((c) => c.authorId === userId)) {
      rows.push({ id: course.id, type: "education-course", title: course.title,
        content: `${course.title} — ${course.status || "draft"}`,
        data: { title: course.title, status: course.status, createdAt: course.createdAt || null } });
      for (const a of readEduBucket(s, "assignments", course.id)) {
        rows.push({ id: a.id, type: "education-assignment", title: a.title,
          content: `${a.title} — due ${a.dueAt || "no date stated"}, max ${a.maxPoints} points`,
          data: { courseTitle: course.title, title: a.title, description: a.description || "",
            dueAt: a.dueAt || null, maxPoints: a.maxPoints, rubric: Array.isArray(a.rubric) ? a.rubric : [] } });
      }
    }
    if (s.submissions instanceof Map) {
      for (const list of s.submissions.values()) {
        if (!Array.isArray(list)) continue;
        for (const sb of list.filter((x) => String(x.learnerId) === userId)) {
          rows.push({ id: sb.id, type: "education-submission", title: "My hand-in",
            content: sb.text || "",
            data: { text: sb.text, submittedAt: sb.submittedAt, status: sb.status,
              grade: sb.grade ? { score: sb.grade.score, maxPoints: sb.grade.maxPoints, pct: sb.grade.pct, feedback: sb.grade.feedback } : null } });
        }
      }
    }
    return rows;
  }, { excludeStateLeg: true });

};

function saveStateIfAvailable() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}

function extractJsonForQuiz(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const first = body.indexOf("{");
  const last = body.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return JSON.parse(body.slice(first, last + 1)); } catch { return null; }
}

// Course length in hours: finite and non-negative. "Infinity" / 1e999 used to
// slip through Math.max(0, Number(x)) and be stored as Infinity (→ null in JSON).
function eduFiniteHours(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

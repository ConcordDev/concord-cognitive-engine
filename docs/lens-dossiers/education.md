# Education lens dossier — Reading Room + The Register

Approved looks: Reading Room (shipped identity, kept) and The
Register v2, maintainer 2026-12-22 08:27 ET
(`~/workspace/lens-redesign/education/APPROVED-LOOK.md`,
`concept-register-v2.webp`). Register is the teacher room inside the
Reading Room: ivory paper, deep ink-green sole primary, brass
accents, ruled register rows, serif headings, mono numbers. No
fee/price copy anywhere — the fee ruling is still open and nothing
is invented.

## 1. What it is

Anyone teaches, anyone learns. Catalogue of published courses,
course title pages, the carrel (lesson reading + server-graded
checks), Knowledge Genome mastery, Teaching/Studio course writing,
verifiable certificates — and now The Register: the teacher's class
register over the shared assignments substrate (assignments and
submissions are course-scoped, so enrolled learners hand work in and
the author marks it). Learners see their own hand-ins and returned
grades in the same room.

## 2. Rooms

Reading Room nav once: Catalogue · My carrel · Knowledge Genome ·
Teaching · The Register · Verify a certificate; where-you-are lives
in the address (`?room=register`). Register tabs once: Class ·
Assignments · Gradebook · Roster. Class is the full-width register
table hero with day strip and Set → Handed in → Marking → Returned
flow; Assignments holds the builder (templates fill the form only)
and your hand-ins; Gradebook is the heatmap band + distribution +
needs-attention; Roster lists enrolment rows and cohort sessions.

## 3. Where the states come from

- **Hand-in state per learner** from submission records only:
  Returned (grade stamped), Handed in (awaiting marking), Not
  started. Returned + marking + not-started reconciles to the
  roster; filter chips carry the same counts. There is **no
  Drafting state** — Concord holds no draft record, and the UI says
  so instead of inventing one. Latest hand-in counts; earlier
  hand-ins are counted, not hidden.
- **Roster** is enrolment records (per-user buckets union the
  durable `edu_enrollments` table the course page writes), plus
  anyone who handed work in and later left (row kept, labelled).
  Raw learner ids never leave the server: display name or role
  label, opaque row keys.
- **Return with grade** stamps the row only on the course author's
  server-confirmed return: score inside the assignment maxPoints,
  rubric scores inside each criterion max, margin feedback required.
  Re-return replaces the stamp and says so. The learner then sees
  score, rubric lines and margin feedback on their side — verified
  with a second account.
- **Attendance** is teacher-recorded for a stated date
  (present/late/absent/unmarked, counts reconcile to roster). It is
  not live presence and says so. Marks for rows not on the roster
  are refused; impossible dates refused.
- **Day strip** is derived: due today, past-due with work not
  started, awaiting marking, returns today. No timetable/periods —
  no schedule substrate exists for classes, so none is drawn.

## 4. Gradebook

Heatmap is roster × assignments, one cell each: returned letter +
pct, handed-in, or —. Distribution bands and median come from
**returned work only**, with the basis and n stated; handed-in and
not-started work never enters them. No median trend is drawn.
Needs-attention lists plain reasons under stated rules (not started
past due; handed in 2+ days awaiting marking; returned below 60%).
No nudge is sent — learner messaging is not wired, and the panel
says nothing claims to have reached them. Gradebook CSV download
carries provenance; only returned rows carry scores.

## 5. Assignments, hand-ins, peer review

Setting an assignment publishes it to enrolled learners at once
(no draft state). Due date, max points, peer-review count and
rubric are the author's stated values. Handing in requires
enrolment (bucket or durable table — the course-page enrol path
counts). Peer reviews are recorded with classmate-labelled
reviewers and shown to the submitter; there is no peer-review queue
because classmate submissions are not listed to learners, by
privacy design (INC-65) — named held rather than faked.

## 6. Connections

Counted: **Calendar** due-date reminders via `register-calendar` —
server-confirmed, receipt-deduped, impossible dates refused,
record-only named if dispatch is absent. **Files** via gradebook
CSV download (content-verified). Teacher→learner return is a real
cross-account transfer: grade + margin feedback appear on the
learner's side, classmate work never does. Catalogue/Carrel/
Teaching are rooms in the same lens, not counted as transfers.

## 7. Registered but not shown

Named in the Register footer/dossier: drafting state (no draft
record), live presence, timetable/periods, nudges/messages to
learners, peer-review queue, median trend, fee/price copy.
Cohort sessions are record-only status (scheduled/live/ended) —
marking live starts no call and notifies nobody. The wider
education substrate (flashcards, skills/mastery, exercises,
discussions, lesson Q&A, tutor, gamification points, grade/
attendance/report calculators, lesson-plan/quiz generation, feed)
keeps its existing surfaces or stays unsurfaced in the Register;
the Register wires courses/enrolments/assignments/submissions/
cohorts only. Manifest label held for the Home pass; concept
binary held outside the repo.

Figma-refine 13/50 (2026-12-28): archive `373948578a` applied
3-way onto Automotive stack; archetype NEW "Class Register &
Return" (Learning Path assessment / Records custody distort
class marking). Figma section 13 gated Starter limit, script
saved, no retry. Audit 11-14 pass2 (fail-before 5 new server pins): return score
and rubric scores are real numbers only (bool/hex/string refused,
criterion must exist once, no grade mutation on refusal);
courses/assignments/lessons refuse object text, bogus
level/kind/status enums, and bool/hex maxPoints/peerReviewCount/
duration; rubric rows strict (named criterion, real max, no
duplicates); cohorts refuse object title/instructor, impossible
scheduledAt, ghost courseId, and bool/hex capacity/duration;
peer-review score strict within maxPoints. Resubmit semantics
named: identical text to the latest hand-in dedupes to that
record; changed text after a return is a new hand-in back in
marking. register-calendar time 99:99 refused, valid time used.

Standing guards (fail-before 3 server + 1
frontend): strict/atomic feedback/title/text, rubric list +
duplicate criterion refused, civil due dates, attendance marks
record-only, Calendar marker/eventId heal exactly-one
(unverifiable not confirmed), generic export provider
excludeStateLeg (own courses/assignments/hand-ins once; learner
ids and learner work text never ride), inlineError +
registerWords in education-owned `reading/rr.ts` (shared
exception named: helper for all Reading Room components).

## 8. Product Standard classification

**Not ready.** Built locally on current main, held unpushed. Ready
requires: maintainer push choice after the Home/stack clears, merge
and deploy by maintainer, then an independent live second walk on
desktop and fresh-load 390px. Local proof (exact-final walk,
fresh-390, server/frontend test counts, concept critique) is in
`~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md` and
`~/workspace/education-build/`.

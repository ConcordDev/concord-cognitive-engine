# Concord Education lens walk

Dec 17, 2026 · Dutch

## Summary

The Reading Room is a good self-study tool, but a teacher can’t run a class in it yet. Writing a course, a lesson and a graded check works, and studying with the tutor and flashcards works. There is no way to bring a class in, set work with a due date, grade it, or see a gradebook, so the lens spec’s claim of about 95% of a Khan Academy and Coursera mix doesn’t hold for what a user sees today.

Walked live on concord-os.org on Dec 17, 2026 as the Conclaude account, at 1440x813 and at 500px phone width, against repo commit cab41a276. Read and test only: nothing published, posted or sold.

**Who it’s for and the jobs walked**

- **Teacher:** build a course with a lesson and a graded check, preview it as a student, get it to a class, see who did what.
- **Student or self-learner:** find a course, read a lesson, ask the tutor, pass the check, turn the lesson into flashcards, review them, track progress and earn a certificate.
- **Anyone checking a certificate:** paste a code and see if it’s real.

## What works

- **Course and lesson writing:** title page with summary, level, outcomes and about text; lessons in markdown (tables and lists render well), video by upload or link; reorder lessons; clear save toasts.
- **Checks:** four answer kinds (one right, several right, a number with tolerance, a word or phrase), a pass-mark slider, server grading, per-question explanations, best score kept.
- **Tutor:** knows the lesson, answered in context and didn’t give away the check (on the second try).
- **Flashcards:** “Draft cards from this lesson” made 8 good cards in one click; the review deck looks like real index cards, flips with Space and grades with keys 1 to 4.
- **Private notes** per lesson, and a **Q&A** tab shared with everyone on the course (not posted to, since it’s public to learners).
- **Certificate check:** a wrong code gets a clear “No certificate has that code” message; no account needed.
- **Keyboard and links:** C, M, G, T, V switch rooms, P and N move between lessons, and every room and lesson has its own link.
- **Phone width:** lesson text stays readable at 500px.
- **Ticket FIX-008** (blank lesson title gave no feedback) looks fixed: the button now stays off and a hint says a title is needed.

## Ranked fix list

The top three are the classroom path, the check’s Try again button, and the tutor. Ranks run top to bottom across all three groups.

### Blockers

| # | What to fix | What I saw |
| --- | --- | --- |
| 1 | A teacher can’t get a course to a class | The only route to students is public publishing. No private invite link or join code, no roster, no class group. |
| 2 | No assignments a teacher grades | No due dates, no written or file hand-ins, no teacher marking or feedback back to the student. The spec lists assignments and peer review. |
| 3 | No gradebook or export | Learners tab shows counts and a per-lesson table, but no per-student grades over time and no CSV export. |
| 4 | Check “Try again” resubmits the old answers | After a fail, Try again is the submit button (LessonReader.tsx line 172), so it grades the same wrong answers as attempt 2. The student can’t clear and rethink. |
| 5 | Tutor is unreliable | First question failed with “the tutor didn’t answer” and the typed question was lost. The second answer showed raw `**bold**` marks and stopped mid-sentence (“Can you”). History is gone after a reload. |
| 6 | Empty catalogue on first open | No starter or sample courses and no subjects, so a new student has nothing to try. |

### Slows a pro

| # | What to fix | What I saw |
| --- | --- | --- |
| 7 | No true student preview | “See it as a learner” opens the owner view (“This is your course”, Edit in Teaching). |
| 8 | Checks are thin for real tests | No question bank or shuffling, no attempt or time limit. No fraction or expression answer, so 1/2 can’t be an answer in a fractions course. With two options, the explanation on a wrong answer gives the right one away. |
| 9 | No course delete or duplicate | Studio has no delete or copy for a course, and no copy for a lesson. |
| 10 | Knowledge Genome never fills | Stayed at 0 known, “No genome data” after passing a lesson check and reviewing cards. Reading Room work doesn’t feed it. |
| 11 | Progress on your own or draft course is invisible | After passing the lesson, My carrel still says “Nothing on your desk yet”. |
| 12 | Lens spec overclaims | docs/lens-specs/education.md lists attendance, report cards, live cohorts, discussions, transcripts, learning paths and a lesson-plan maker. None show in the Reading Room. Build them or cut the claim. |
| 13 | No way to message learners | No announcements or messages to people on a course. |

### Polish

| # | What to fix | What I saw |
| --- | --- | --- |
| 14 | Lesson title shows twice | The header title plus the lesson’s own first heading. |
| 15 | Plural grammar | “1 questions”, “1 lessons”. |
| 16 | Card back hides the question | After flipping, only the answer shows. |
| 17 | Subject is free text | Defaults to “general”; a pick list would keep the catalogue tidy. |
| 18 | Certificate box gives no hint | A badly shaped code (codes skip 0 and 1) just leaves Verify grey. |
| 19 | Debug bar shows to users | A “1 issue” bar appeared at the top after a certificate check and pushed the page down. |
| 20 | Wrong label above the room | “Data tier: Real. Real but static / open-access dataset” sits over user-made courses, with generic Publish and Export buttons. |
| 21 | Phone layout | At 500px the rooms wrap to two rows, keyboard letters show on touch, and about 370px of header sits above the lesson. |
| 22 | Site chrome crowds the room (known, all lenses) | Confirmed: footer, install banner and music player take the bottom; the work area is about 560px tall at 1440x813, and toasts land on the music player. |

## Visual needs

The library look (green felt, paper cards, typewriter labels, index-card flashcards) is the strongest part and worth keeping; the work is making every room match it and giving it room to breathe.

- **Give the room the screen.** Fix the shared chrome first: the room gets about 560 of 813px today. Then drop the “Data tier” note and generic lens buttons from this lens.
- **Bring the Genome into the Reading Room look.** It’s a generic dark dashboard panel with stat tiles, unlike the other rooms. When it has data, a 3D or animated graph could fit here.
- **A real Teaching desk.** Studio needs a class view: roster, due dates, a grid of students by lesson with scores, and a clear Draft, Private and Published state.
- **Lesson page.** One title, a sticky lesson outline beside long lessons, and a progress bar through the course. The green lamp shape above the page reads as decoration with no meaning.
- **Tutor answers** should render markdown and show a typing state, so a cut-off answer is obvious.
- **Phone.** One-row scrollable room bar, no keyboard letters on touch, and the margin tabs in a bottom sheet so the lesson starts near the top.
- **Empty states.** The catalogue, desk and Genome all open empty; each could show a sample course or a short guided first step instead.

## Finished-product checklist

The lens meets the bar for a self-learner but not for a teacher.

| Check | Where it stands |
| --- | --- |
| Users | Student and self-learner: yes. Teacher with a class: no. |
| Depth | Fails on the classroom path (blockers 1 to 3). |
| First run | Fails: empty catalogue, desk and Genome. |
| In and out | Fails: no grade export, no course import or copy. |
| Holds up | Partly: Try again resubmits, tutor failed once. |
| Feels right | Mostly: strong look, crowded by site chrome. |
| Record | Fails: the spec’s parity claim needs this walk as its source and a rewrite. |

## Open tickets

- **FIX-008** (blank lesson title): looks fixed live; can close after a builder check.
- **FIX-009** (Genome velocity showed “\[object Object\]”): fixed in code (GenomePanel.tsx now formats it); couldn’t confirm live because the Genome stays empty.
- **education-001 to 010** (waiting on a recheck): they refer to the older page (assessments, image attach, dictionary, paths, mobile tabs) that the Reading Room replaced. Close them as replaced, or recheck against the new rooms.

## Skill repos

Moh4696/open-3d-skills’ site-check (phone, tablet and desktop widths) and MengTo/Skills’ design-review skills would help here; cloudai-x/threejs-skills only if the Genome graph goes 3D (no license found yet, so check before reuse); struq-design and sickn33 suit landing pages, not this tool.

## Test content left in the Conclaude account

- Private draft course “Fractions for Grade 5 (walk test)”, never published, with one lesson “What is a fraction?” and a 2-question check.
- Three check attempts by the owner (best 100%, passed).
- A flashcard deck of 8 cards from that lesson, one reviewed.
- Two tutor questions. No notes, no Q&A posts, no certificate.

Delete the course and deck when the walk is no longer needed; the Studio has no delete button for a course yet.

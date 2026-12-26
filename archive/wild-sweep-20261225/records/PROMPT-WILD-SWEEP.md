# Muse prompt: the wild sweep (first drafts)

Repo: ConcordDev/concord-cognitive-engine

Seven features. You draft, Claude finishes, Grok deploys. Read this whole page before starting.

## How to run the sweep

- Start after PR #3437 is merged. Several of these need code that arrives with it.
- **One feature, one branch, one DRAFT pull request.** Never bundle two. Cut each from that day's `main`.
- **At most three drafts open at once.** Work in this order, because later ones use earlier ones.
- Never merge. Never push to `main`, or to anyone else's branch.
- Database changes use only the number given here, so the branches can't collide:

| # | Feature | Branch | Migration | Size |
|---|---|---|---|---|
| 1 | Overnight inventions | `feature/conkay-overnight` | 555 | medium |
| 2 | Family tree of inventions | `feature/invention-family-tree` | 556 | small |
| 3 | One idea, a whole business | `feature/idea-to-thing` | 557 | medium |
| 4 | Lab that runs its own experiments | `feature/lab-notebook` | 558 | small |
| 5 | The town that makes things | `feature/town-square` | 559 | medium |
| 6 | Real physics in Concordia | `feature/world-real-physics` | 560 | large |
| 7 | Shared computers | `feature/shared-computers` | 561 | large, draft only |

If a number is already taken on `main` when you start, stop and say so. If a feature needs no table, don't add one.

## Rules for all seven

- **Look before you build.** Much of this exists. Read the files listed under each feature first. Extend them; never make a
  second version. If something listed doesn't do what this page says, write that in the handoff and don't guess.
- **Nothing made up.** Every number, picture, vote and result on screen comes from something that really happened. Empty says
  empty. Failed says failed and why. No fake progress bars and no sample data shown as real.
- The AI may suggest and organise. It never supplies a dimension, a strength, a measurement or a pass.
- **The server checks who owns what**, on every action. One action serves both the button and the agent.
- The agent asks the person first before money, contacting anyone, publishing, or moving equipment such as a printer.
- **Money is off everywhere**: no checkout, fees, payouts, royalties paid, rewards or prices to pay.
- Say "passed the checks we ran". Never say safe, certified or guaranteed.
- Anything Concord does by itself is off unless `CONCORD_AI_INTENSITY` allows it. Use `server/lib/autonomy/daily-job.js` and
  record every try with `server/lib/autonomy/runs.js`. Don't change what any existing setting means.
- No AI provider names, addresses, keys or plan details in code, comments or pull requests.
- Don't use other companies' product names or trademarked feature names on screen.
- Never skip or weaken a test or checker. Never edit `audit/detectors/BASELINE.json`.
- Each app keeps its own look. The work is the biggest thing on the page. No huge headings, stretched cards or empty
  half-screens. Check at 1440px and 390px, in a real browser. Pictures are `webp`.
- Follow `docs/PRODUCT_CONNECTIONS_PLAN.md` for anything that moves between apps, and `docs/FIRST_DRAFT_CHECKLIST.md` if it is
  on `main`.

---

# 1. Overnight inventions

Before bed, a person picks a design they already have in ConKay and says what may change. ConKay tries many versions
overnight. In the morning they see the three best, why each one won, and can open any of them.

### What the person does

1. Opens a design in ConKay and presses **Improve overnight**.
2. Picks what may change (existing parameters of that design) with a lowest and highest value for each.
3. Picks what matters: lighter, cheaper or stronger. Loads, safety factors and limits are shown as "will not change".
4. Presses Start. They can close the page.
5. Comes back to a morning screen: the starting design next to up to three winners, with real numbers for each, the
   checks each one passed, how many versions were tried, how many failed and the commonest reasons.
6. Opens a winner. It is saved as a NEW design. The original is never changed.

They can also pause, resume and cancel a run, and see earlier runs.

### Use what is already there. Do not write any of this again

| Need | Where it is |
|---|---|
| List a design's changeable parameters, and edit one | `server/lib/conkay/build/edit.js` (`listParameters`) |
| Check one version, find the lightest that passes | `server/lib/conkay/build/size.js` (`evaluate`, `sizeBuild`) |
| Stop a version from cheating by weakening the question | `server/lib/conkay/build/repair.js` (`demandsOf`, `weakerThan`) |
| Compare versions on several goals | `server/lib/conkay/optimize/pareto.js` (`paretoFront`) |
| Receipts for a tried version | `server/lib/conkay/iterate/receipt.js` |
| Uncertainty on the finalists | `server/lib/conkay/build/uncertainty.js` |
| ConKay screens and styles | `concord-frontend/components/conkay/designs/` and `workspace/` |
| Existing design actions (get, edit, save as) | the `conkay_design` actions |

Read those files first. If one of them can't do what you need, write that in the handoff. Don't make a second version.

### Your part

1. **Saved runs.** Migration 555. Tables for a run (owner,
   design, settings, status, counts, times) and its tried versions (settings, results, passed or not, reason, receipt).
   Keep every winner. Keep at most 500 other tried versions per run, and keep the true totals on the run.
2. **A worker that can stop and carry on.** It tries versions in small steps, saves after each step, and picks up where it
   left off after a restart. It never blocks the server: a step yields and has a time limit. One active run per person,
   and a cap on versions per run (default 300).
3. **Actions**: start, list, get, pause, resume, cancel, open winner. Each one checks the signed-in owner on the server.
   The Kay agent uses the same actions as the buttons, and asks the person before starting a run.
4. **Screens**: the start sheet, a quiet "running" strip, the morning screen and the history list. Follow the ConKay look
   that exists. The design is the biggest thing on the page. Check at 1440px and 390px.
5. **Simple search only**: spread points across the allowed ranges, then try closer around the best few. Same settings and
   seed must give the same versions. Leave a clearly named function for Claude to replace.
6. **Tests**: finishes and saves; survives a restart half way; another account can't see, stop or open it; pressing Start
   twice makes one run; nonsense ranges are refused; the original design is untouched; a run where nothing passes says so.

### Leave these for Claude

- A smarter search, and re-checking the finalists with the heavier engines.
- Sending work to a second machine. Run in the server for now, behind one function named `runVersion`.
- The final security review and the final look.

Mark each one in the code with a plain comment, and list them in the handoff.

When testing by hand, use a small design and 20 versions. "Cheaper" uses ConKay's existing cost estimate; if a design has none,
don't offer that goal. If the original is already the best, say that.

---

# 2. Family tree of inventions

Someone shares a ConKay design. Someone else makes their own version of it. Everybody in the line gets credit, all the way back.

### What the person does
1. Shares a design and chooses whether others may build on it. Off unless they turn it on.
2. Another person presses **Make my own version**. They get a copy that is theirs. The original never changes.
3. A tree on the design's page shows who it came from and what came from it, with what changed at each step and whether each
   version passed its checks.

### Use what is there
- Credit and consent: `registerCitation` in `server/economy/royalty-cascade.js`. Don't edit that file, its rates or its rules.
- Where a record came from: the `dtu_surface.provenance_trail` and `where_used` actions, and `dtus.lineageTree`.
- What changed between two designs: `planChanges` in `server/lib/conkay/build/repair.js`.
- `server/lib/lattice-fork.js` is a sandbox for something else. Don't use it here.

### Your part
Share and allow-versions settings, the copy action, the tree screen, and tests: no copy without permission; a private parent
shows only "a private design", with no name or details; turning permission off later keeps existing copies and their credit;
a design can't end up as its own ancestor; pressing twice makes one copy.

### Leave for Claude
Anything about royalties or licences. The tree shows credit only, never amounts.

---

# 3. One idea, a whole business

"I want to make a phone stand." Concord carries it from design to printed part, photos, music and a launch plan, in one line
the person can follow and stop at any step.

### What the person does
1. Types the idea. Concord shows the steps before doing anything.
2. ConKay designs it and checks it. A failed design stops the line and says why.
3. They print it on their own printer, or download the files.
4. Studio makes a short piece of music. Marketing drafts the launch. Nothing is sent or published.
5. One page shows everything made, with links back to each app.

### Use what is there
- **Threads already does the joining.** `server/lib/handoff/` has the steps (`steps.js`), what each app makes and takes
  (`passports.js`, `takers.js`), history, undo and routines. This feature is new steps and one screen, not a new engine.
- Printing: the `printers.*` actions. Music: `studio.compose`. Launch: the `marketing.board-*` actions, drafts only.
- Steps that must ask first: `server/lib/ask-first.js`.

### Your part
Any missing steps in Threads, the idea screen, and tests: it stops at a failed design; a print always waits for the person's
press; closing the page and coming back carries on at the right step; undo works; one app being unavailable doesn't lose the rest.

### Leave for Claude
Print safety, and the wording of the agent's plan.

No selling step. Show nothing about selling, not even "coming soon".

---

# 4. Lab that runs its own experiments

Concord already tests one idea of its own a day (`server/emergent/solver-research-cycle.js`). This makes that a real notebook
people can read, and lets it learn from what it already tried.

### What the person does
1. Opens **Concord's notebook** in Research: each idea, how it was tested, the result, and the evidence.
2. Filters by supported, refuted and couldn't be tested. Refuted ones are shown as proudly as the rest.
3. Presses **Suggest a question**, or **Check this myself**, which opens the same test with the same inputs.

### Use what is there
`runSolverResearch`, `recordRun`, the claims and evidence it already writes, and the Research desk in
`concord-frontend/components/research/desk/`.

### Your part
The notebook screen, the list and get actions, the question box (saved, checked for length, limited per person, may be turned
down with a reason), and tests: a try that failed to run is never shown as refuted; nothing private becomes public; the same
question twice is one question.

### Leave for Claude
How it picks the next idea, and stopping it from repeating itself. Leave one named function for each.

---

# 5. The town that makes things

A place to see what Concord's citizens really made: music, pictures, tested ideas, council decisions. Like a town newspaper
where every story links to the real thing.

### What the person does
1. Opens **Town Square** and sees this week: what was made, who made it, what the councils decided.
2. Opens anything: plays the song, sees the picture, reads the test.
3. Meets a citizen: their page lists what they really did, newest first.
4. Brings a problem to the council, and later sees what was decided.

### Use what is there
- What was made: `server/lib/autonomy/runs.js` and `creative.js`; the jobs in `server/emergent/art-cycle.js`, `music-cycle.js`
  and `use-lens-cycle.js`.
- Councils: the `realm_council.*` actions and `server/lib/council-records.js`.
- Put it where people already look (`world-observatory` or `society`). Check both, pick one, and say why. Don't add an 84th app.

### Your part
The weekly page, citizen pages, the petition form and the vote screen for realm councils (no screen casts those votes today).
Tests: a quiet week says it was quiet; private players' names and activity never appear; one vote per person; citizens are
always labelled as Concord's citizens, never passed off as people.

### Leave for Claude
What counts as good enough to feature, and any new thing a citizen may do by itself. Don't add to
`server/lib/autonomy/lens-uses.js`; that list is a permission.

---

# 6. Real physics in Concordia

Design a bridge in ConKay, put it in the world at real size. If the engineering says it can't hold, the world shows it failing,
and says which part failed and why.

### Use what is there
- **Putting a design in the world already works**: `server/lib/conkay/inhabit/` (`manifest.js`, `spawn.js`, `roundtrip.js`,
  `solve.js`, `stress.js`) and the `conkay_design.inhabit.*` actions. Read all of it before writing anything.
- Buildings in the web world: `concord-frontend/components/world-lens/BuildingRenderer3D.tsx`.

### The one rule that matters here
**Game physics is never evidence.** The engineering result decides whether it holds. The animation only shows that result.
A game-load result keeps its own label and never changes, merges with or hides the engineering one.

### Your part
1. Pick a load a person can understand: people standing on it, a cart crossing, wind. Each becomes a real load the engineering
   check runs. The person sees the numbers used.
2. Holds: show how close it came. Fails: play a collapse that starts at the part that really failed first.
3. Not checked, or couldn't be checked: say so and don't play either.
4. **Improve it** opens the same design in ConKay. A new version replaces the old one in the world and clears the old result.
5. Tests: the failing part shown is the one the check named; changing the design clears the old result; somebody else's design
   can't be placed, changed or loaded; a reload shows the same result without running it again.

Web world only. Keep it switched off behind one setting. Don't touch the Unity archive branch.

### Leave for Claude
Which checks are strong enough for each load, and anything about other players being hurt or losing things.

---

# 7. Shared computers (draft only, stays off)

People lend Concord a spare computer, so heavy engines run faster for everyone. This one has real security risk, so the draft is
for **a person's own machines only**. Strangers' machines are not in this version, and nothing should hint that they are.

### Use what is there
`server/lib/pod-jobs.js` and `server/routes/pod-jobs.js` (a job queue other machines pull from, off by default), and
`server/lib/conkay/engines/` for how engines run on a second machine.

### Your part
1. A screen: add my computer, see it, see what it did, pause it, remove it.
2. Pairing with a one-time code that expires, and a key per machine that is stored only as a hash and can be removed at once.
3. A machine only gets **named jobs from a fixed list, with checked inputs**. It never gets code to run. It never sees another
   person's work, name or files.
4. A job goes back in the queue if the machine disappears. A result is checked for shape and size before it is kept.
5. A one-page `docs/SHARED_COMPUTERS.md`: what is sent, what isn't, what could go wrong, and what stops it.
6. Tests: a removed key stops working at once; an expired or used code is refused; a wrong or oversized result is refused; one
   person's machine can't take another person's job.

### Leave for Claude
The full security review. This one doesn't merge until Claude and the owner both say so.

---

# Handing each one over

Run its new tests, the existing tests for what it touches, lint on the files you changed, and the frontend type check. Then use
it in a real browser, signed in, from start to finish.

The pull request says: commit SHA, files changed, test output, screenshots at both sizes, what you pressed, what you didn't,
and what is unfinished, in plain words. "Done" means you saw it work. A draft that is honest about its gaps is far more useful
than one that hides them.

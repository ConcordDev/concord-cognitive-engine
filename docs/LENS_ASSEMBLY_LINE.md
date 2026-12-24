# Lens assembly line

How a lens comes out of its build as a finished product in **one pass**,
instead of needing round after round of fixes once someone real uses it.

This doc does not replace `docs/LENS_REDESIGN_PLAYBOOK.md`. The playbook
decides the lens's identity and holds the code-quality gates (honest backend,
adversarial tests, thin mount, one token file, browser walk). This doc wraps
those steps in the product stages the playbook leaves out, puts everything in
one order, and gives each stage an output and an exit test. Run the stages in
order. A stage is done only when its exit test passes.

Companion docs: `docs/LENS_REDESIGN_PLAYBOOK.md` (identity and build gates),
`docs/LENS_REDESIGN_TRIAGE.md` (order and waves), `docs/LENS_KIT.md` (states,
390px layout, the number rule), `docs/LENS_CONSOLIDATION_PLAYBOOK.md`
(un-stacking a welded page), `docs/UI_QUALITY_RUBRIC.md` (the premium bar),
CLAUDE.md "How we work here".

---

## Why this exists: what the studio lens needed after its build

The studio lens had already been through the redesign playbook. It had its
identity ("The Booth"), and `docs/lens-specs/studio.md` claimed about 95%
parity with Ableton Live, with every backlog box ticked.

On 2026-12-11 it was tested by someone taking the role of a music producer, a
recording artist and a mix engineer, each doing their real job by hand. That
test found 8 gaps that stop a working pro. Fixing them took three rounds:

- **Round 1:** 21 PRs (#3170–#3193), from the first role test.
- **Round 2:** 7 PRs (#3197–#3203), from a retest of round 1.
- **Round 3:** 2 PRs (#3208, #3209), from a third pass.

Thirty fixes in all. Every one of them was findable before the build started
or during it. Grouped by kind:

| Kind of miss | What the studio needed | Fixes | Why the build missed it | Stage that catches it |
|---|---|---|---|---|
| **Day-one content** | Sounds tab empty: no one-shots, kits or 808s. 808 Kit device had no controls. | #3170 stock sounds, 808 controls | Parity counted features, not what a user needs on the first day | 2 (parity sheet: content column), 4 (first ten minutes) |
| **Core tools too shallow** | Drum grid fixed at 8 rows with no rolls or sample swap; piano roll showed 5 rows; glide shared across tracks; automation for volume only; fixed master chain; multiband with no bands; integrated LUFS only; no spectrum, reference A/B, input trim, phase flip or group buses | #3171, #3174, #3177, #3179, #3188–#3193 | The checklist said "has automation" when one parameter could be automated. "Exists" was graded, not depth | 2 (depth per must-have) |
| **Flows between features** | Sampler couldn't be loaded because clips couldn't move between tracks; a library mix couldn't be downloaded again; no way to get a bounce to a phone; stems went silent when a track fed a group bus | #3172, #3181, #3182 | Each feature was tested alone, never as one job end to end | 5 (in and out), 6 (flow tests), 8 (role walk) |
| **Missing piece of the job** | No lyrics pad for the artist | #3187 | The plan had one user ("make music"), not three roles with their own jobs | 1 (user sheet) |
| **Defaults and first run** | "Instrument 2" names, 808 filed as keys, a loop filed as vocal, new clip at the click point, return tracks offered MIDI clips, inspector stuck on the old clip, footer player showing an unrelated song, empty editor text wrong, sampler role "other" | #3183, #3200, #3201 | Nobody wrote down what each "new" action should produce | 4 (defaults sheet) |
| **Screens and keyboard** | Space bar toggled a focused checkbox instead of playing; arrange view scrolled away from bar 1; first clip jumped to bar 3; toolbar overlap at 1440 px | #3183, #3197, #3202, #3208 | The kit checks 390 px; nobody checked desktop widths or Space with focus on each control type | 7 (screens and keys) |
| **Save under real load** | "Server busy" and "Concord did not respond" on autosave; every save wrote the whole ~28 MB state | #3173, #3175 | Saving was tested once, never at the rate a real session saves | 5 (data and load) |
| **Edge cases of the job** | Loudness range on short renders; an 8-second loop render cut its silent tail | #3203, #3209 | No list of edge cases per job | 5 (edge list) |
| **Real devices** | Recording on a real mic | #3186 (path), owner test still open | Only discovered at the end that the cloud browser has no mic | 1 (device list named up front), 8 |

What the rounds show:

- **Round 1 misses were mostly scope:** the build did not know who the users
  were, what depth each tool needed, or what content a user expects. Stages 1,
  2 and 4 close that.
- **Rounds 2 and 3 were mostly polish a second walk turns up:** defaults,
  scrolling, keyboard focus, short edge cases. Stages 4, 5 and 7 catch most
  of these. The rest is why stage 9 has one planned fix pass and one re-walk
  built in, with a stop rule, instead of open-ended rounds.
- **The self-graded parity number was wrong.** A lens's parity claim must
  come from the role walk (stage 8), never from the builder's own checklist.

---

## What the redesign playbook covers, and what it leaves out

**It covers well:** a unique identity and the registry; backend first with no
client-only features; behavioural and adversarial tests; a thin page mount;
one token file; honest states, the 390 px layout and the number rule (through
the kit); one browser walk of "the user day" with numbers checked through the
API; commit, push and registry.

**It leaves out what makes it a product:**

1. **Who the users are.** It names one job and one reference product. The
   studio has three users with different jobs. A lens is finished only when
   each of its users can do their whole job.
2. **What "done" means per feature.** No parity sheet with depth.
   `docs/archive/LENS_APP_PARITY.md` counts panels mounted; capability maps grade
   themselves. Both said the studio was close to done.
3. **Day-one content and defaults.** Nothing says what a new user sees on
   first open, what ships in the box, or what each "new" action produces.
4. **Getting work in and out.** Import, export, download, share link, send to
   phone, library round trip, publish. The playbook checks numbers, not
   whether the user's work leaves the app intact.
5. **Save and load under real use.** Save size, save rate, the server's
   request limits, old saved data still loading.
6. **Flows that cross features.** The tests are per macro and per panel.
7. **Desktop screens and the keyboard.** The kit covers 390 px. Nothing
   covers 1280, 1440 or 1920 px, or shortcuts with focus on each control type.
8. **Real-device checks named up front.** Microphone, MIDI controller,
   camera, real payments: which ones the lens needs and who runs them.
9. **An outside tester.** The playbook's walk is run by the builder who built
   the lens, on one happy path. Nobody else does the job cold.
10. **A finished-product definition and a stop rule.** The gates are code
    gates. There is no checklist of what a finished product has, and no limit
    on fix rounds.

---

## The assembly line

Each stage lists who runs it, what it takes in, what it hands on, and its
exit test. The **owner** approves at stages 1, 2 and 3, runs the real-device
checks at stage 8, and merges. **The tester at stage 8 must not be the
session that built the lens.**

All written outputs for a lens go in one file,
`docs/lens-specs/<lens>-product-sheet.md`, built from the template at the end
of this doc. The sheet is the lens's spec, its test script and its record.

### Stage 0. Intake

**Who:** researcher. **In:** the triage row for the lens.

- Run the triage signals and the stacking detector for the lens
  (`docs/LENS_REDESIGN_TRIAGE.md`). If it is stacked, the consolidation pass
  comes first. If it carries a P0 identity site, that is fixed first.
- If two or more lenses are being merged into one app, list every lens going
  in and every macro and surface each brings. Nothing is dropped without a
  line in the sheet saying where it went or why it's gone.
- Playbook step 1: name every backend action, every surface, every duplicate
  and dead surface.

**Exit:** the sheet's Intake section lists every lens merged in, every action
and every surface, each marked keep, merge or drop.

### Stage 1. Users and their jobs

**Who:** researcher. **Owner approves.**

- Name **2–4 roles** who would use this app for real. Studio: producer,
  recording artist, mix and mastering engineer.
- For each role, write **3–6 jobs** in their words, each with a start state
  and a result that **leaves the app**. "Make a trap beat from nothing and
  send the bounce to my artist tonight" ends with a file on someone's phone,
  not with "beat saved".
- Name the reference product for each role (the playbook's one reference is
  the main one; a role may add one for its own jobs, e.g. Pro Tools for the
  engineer).
- List the **real devices and outside services** the jobs touch (mic, MIDI,
  camera, printer, bank, email) and who will test each.
- List what the app **won't** do and why (studio: no VST plugins, a browser
  limit). These are said to users, not hidden.

**Exit:** owner said yes to the roles and jobs. Every job has a start state,
a result outside the app, and a line saying how you'd know it worked.

### Stage 2. Parity sheet with depth

**Who:** researcher, checked by a second session. **Owner approves the
must-haves.**

For every job, walk it in the reference product (its docs, manuals, videos)
and list every step a pro takes. For each feature the job needs:

| Column | What goes in it |
|---|---|
| Tier | **Must** (the job fails without it), **Expected** (a pro notices it's missing), **Later** |
| Depth | What the reference lets you do with it, in controls. Drum grid: add and remove rows, swap a row's sample, tune, decay and pan per pad, velocity, probability, ratchet and roll per step, swing. Never just "drum grid" |
| Content | What must ship in the box for it to be usable: stock sounds, templates, sample data, presets |
| Backend | The macro that does it, or "to build" |
| Test | How stage 8 will prove it: the job and step that uses it |

Rules:

- A Must row never says only "exists". It names its controls.
- An empty shelf on first open is a Must failure. If a tab can be empty for a
  new user, the Content column says what fills it.
- The second session reads the sheet against the reference product and adds
  what's missing. Builders do not grade their own parity.

**Exit:** every job's steps are covered by rows; every Must has a depth spec,
content and a test; the second session signed off; owner approved the Must
list.

### Stage 3. Identity

Playbook step 2, unchanged, with one addition: the direction must fit every
role from stage 1, not only the first one.

**Exit:** the playbook's gate.

### Stage 4. The first ten minutes and the defaults sheet

**Who:** designer.

Write down, before any code:

- **First open:** what a brand-new account sees. A starter project or a
  guided empty state, never a blank tool with empty shelves.
- **Every "new" action** (new track, new clip, new page, new record): its
  name, its role or type, where it lands, what gets selected, what the
  inspector shows. Studio's misses were all here: "Instrument 2", 808 filed
  as keys, clip at the click point instead of bar 1.
- **Empty states:** the exact words for each, and what they point to next.
- **Selection rules:** what follows selection (inspector, editor, player) and
  what never moves on its own (scroll position, playhead).
- **What else on the page can make noise or take focus** (site music player,
  toasts, banners) and what it does while the user works.

**Exit:** every "new" action and every empty state in the app has a written
default; nothing a new user opens is empty without a reason and a next step.

### Stage 5. Data, save, in and out, edge cases

**Who:** designer and builder.

- **Save:** what is saved, how big it gets in a real session, how often it
  saves, what happens when the server is busy (back off, keep local, say so
  calmly), and that data saved by the old version still loads.
- **Load:** measure one real session's save size and request rate against the
  server's admission limits. Studio's autosave was being turned away by the
  server's own load shedding.
- **In:** every import the jobs need (file types, sizes, drag and drop,
  paste).
- **Out:** every way the work leaves the app: download, each export format,
  share link, send to phone, save to library and download again, publish.
  Each gets a round-trip test: put it out, bring it back or open it
  elsewhere, compare.
- **Edge list per job:** tiny and huge input, zero, very short and very long
  durations, two tabs open, offline and back, slow network, a second account
  trying to read the first one's work.

**Exit:** every in and out path has a round-trip test; a save-under-load test
exists; every edge case has a test or a written reason it can't happen.

### Stage 6. Build

**Who:** builder. Playbook steps 3, 4 and 5, against the parity sheet.

- Build every Must to its depth spec, then Expected rows. Content from the
  sheet ships with the feature, not after.
- **Each job becomes an integration test** that crosses features the way the
  user does. Studio: drop an audio clip on the sampler, chop it at hits, play
  the slices from the drum grid, bounce, download.
- Defaults from stage 4 get unit tests (new track name and role, where a new
  clip lands).

**Exit:** the playbook's gates, plus every Must row's test and every job's
integration test green.

### Stage 7. Builder walk, screens and keys

**Who:** builder. Playbook step 6, plus:

- Walk **every job** from the sheet, not one day.
- Screens at **390, 1280, 1440 and 1920 px**. The main work surface (editor,
  grid, canvas) must show a useful amount at 1280 px.
- **Keyboard:** each shortcut with focus on a button, a slider, a checkbox, a
  text field and the canvas. Space must never toggle a focused control when
  it means play.
- **Scroll and position:** after every create, play, stop and undo, the thing
  the user just made is on screen.

**Exit:** every job done by the builder in the browser; screenshots at all
four widths reviewed; no open defect.

### Stage 8. Role walk by an outside tester

**Who:** a tester session that did **not** build the lens. **Owner** runs
the real-device checks.

- The tester gets only the product sheet's roles and jobs, a **fresh
  account**, and the live build. No AI shortcut buttons unless the job is
  about them.
- For each role, do each job **by hand to its real result outside the app**:
  the file downloaded and opened, the link opened signed out, the record
  exported and re-imported.
- Grade every finding:
  - **Blocker:** the job can't be finished.
  - **Slows a pro:** a pro would finish, but notice it and be annoyed.
  - **Polish:** small, cosmetic, rare.
- Each finding names the role, job, step, what happened and what the
  reference product does.
- Hand the owner the real-device list with exact steps ("record a 30 s take
  on a USB mic with headphones; check latency calibration; comp two takes").

**Exit:** every job attempted end to end; a ranked fix list; the owner's
device checks scheduled or done.

### Stage 9. One fix pass, one re-walk

**Who:** builder fixes, the same tester re-walks.

- Fix the whole list in one pass: **one PR per lens, with one commit per fix**
  (the owner's rule, Dec 17, 2026), each commit naming the finding it closes.
  Never a separate PR per finding or per step.
- The tester re-walks the jobs those fixes touch, plus the first ten minutes
  on another fresh account.
- **Stop rule:** after the re-walk, no Blocker and no Slows-a-pro on a Must
  may be open. Polish left over goes into one follow-up issue that the owner
  approves. A third round needs the owner's yes.
- **Feed the line:** every finding from stage 8 or 9 that a stage should have
  caught gets a line added to this doc's checklist or the template, so the
  next lens doesn't repeat it.

**Exit:** the stop rule holds; this doc or the template updated with what
this lens taught.

### Stage 10. Ship and record

Playbook step 7, plus:

- The product sheet's status block filled in: roles, jobs passed, the tester
  session, the device checks and their result, the follow-up issue.
- The capability map's parity claim cites the stage 8 walk, never a
  self-graded percentage.
- Identity registry row added.

**Exit:** merged by the owner; sheet, capability map and registry updated.

---

## Finished-product checklist

A lens is a finished product when every line is true. Tick these in the
product sheet.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works
- [ ] Every way out (download, export, share link, phone, library, publish) round-trips
- [ ] Saved work from the old version still loads

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus; Space never toggles a control when it means play
- [ ] What the user just made stays on screen after create, play, stop and undo
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

---

## Running it across many apps

- **Batch the research.** Stages 0–2 are read-only. Run them five lenses at
  a time while the current lens is built, and approve user sheets and Must
  lists in batches, the way the triage batches identities.
- **Four seats per lens:** researcher (0–2), designer (4–5), builder (6–7,
  9), tester (8–9). The tester is never the builder.
- **Owner touchpoints:** approve roles and jobs (1), approve Musts (2), pick
  the identity (3), run real-device checks (8), approve leftover polish (9),
  merge (10). Everything else runs without waiting on the owner.
- **Families share work.** Lenses in one family (the triage's families) share
  roles, edge lists and content sources. Write the family's shared rows once
  and copy them into each sheet; the look stays per lens.
- **Merged apps.** When several lenses become one app, the product sheet is
  for the app. Each merged lens's jobs move into the app's roles or are
  dropped with a line saying why.

---

## Template: `docs/lens-specs/<lens>-product-sheet.md`

```markdown
# <App name> — product sheet

Status: stage <n> · last updated <date> · builder <session> · tester <session>

## 0. Intake
Lenses merged in: <list>. Actions: <count> (keep / merge / drop table).
Surfaces: <list, each keep / merge / drop>.

## 1. Users and jobs (owner approved <date>)
| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|

Real devices and outside services: <device, job, who tests>.
Won't do: <thing, reason, what the app says>.

## 2. Parity sheet (second-session check <session>, owner approved Musts <date>)
| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|

## 4. First ten minutes and defaults
First open: <what a new account sees>.
| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
Empty states: <screen, words, next step>.
Selection rules: <what follows, what never moves>.

## 5. Data, in and out, edges
Save: <size per real session, rate, busy-server behaviour, old data>.
| In / out path | Round-trip test |
|---|---|
| Job | Edge case | Test or reason |
|---|---|---|

## 8. Role walk (<date>, tester <session>, build <commit>)
| # | Grade | Role · job · step | What happened | Reference does | Fix PR |
|---|---|---|---|---|---|
Device checks: <device, steps, result, by whom>.

## 9. Re-walk (<date>)
Open after re-walk: <none / list>. Follow-up issue: <link>.
Lessons added to the line: <list>.

## Finished-product checklist
<copy from docs/LENS_ASSEMBLY_LINE.md and tick>
```

---

## Worked example: studio's user sheet (as it should have been written first)

| Role | Reference | Job | Result outside the app |
|---|---|---|---|
| Producer | FL Studio, Ableton | Make a trap beat from nothing: drums with hat rolls, an 808 that glides, chords | A bounced MP3 on the artist's phone |
| Producer | Ableton | Chop a sample into pads and play it in a pattern | A loop with the chops, bounced |
| Recording artist | BandLab, Logic | Write lyrics against the song's sections, record three takes, comp the best | A comped vocal on the song, bounced |
| Recording artist | BandLab | Send a rough mix to a phone in one tap | A link that plays signed out |
| Mix engineer | Pro Tools, Logic | Group drums and vocals, automate sends and an effect knob, check mono | A mix with group buses and automation |
| Mastering engineer | Ozone, Logic | Hit −14 LUFS with true peak under −1 dB, compare to a reference, deliver 24-bit/96 kHz and stems | Files that measure right in another tool |

Real device: microphone and audio interface (owner, with headphones); MIDI
controller (owner). Won't do: third-party VST or AU plugins (a browser
limit).

Written first, those six jobs alone would have put stock sounds, the full drum
grid, the sampler load path, the lyrics pad, share links, group buses, any-knob
automation, reference A/B, 96 kHz export and the recording device check into
the first build, which is most of round 1.

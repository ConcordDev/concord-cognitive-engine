> **Written earlier, last changed 2026-12-23.** Kept here because code refers to it. Its counts, plans and hosting details may be out of date. For what is true now, read [`STATUS.md`](STATUS.md).

# Front door, harness and ConKay — audit and plan (2026-12-10)

Owner brief, 2026-12-10: the sign-up page, the shared chrome (top bar and left
bar) and the chat frame read as generic: an immediate drop in quality next to
the landing page and the lenses. Every lens is its own product; Concord is
the ecosystem and the harness that uses all of them alongside a person to
close the gap between idea and execution. ConKay has to build in front of the
person while they work, with deeper control and every solver hooked up, or
it can't be the flagship. The first impression must not read as "an AI-only
platform".

Everything below was checked on concord-os.org on 2026-12-10 with a fresh
account (screenshots: session scratchpad `journey/`), and against the code.

---

## 1. Audit

### 1a. The path from landing to platform

| # | Screen | What works | What fails |
|---|---|---|---|
| 1 | Landing `/` | Crystal-tree gem, one clear line, "Enter". | Quote + slogan take the place a demo should. "Try these" are plain text boxes. Nothing shows Concord *doing* something. |
| 2 | Sign-up `/register` | Short form, honest DOB copy. | A different brand: cyan brain-icon tile, default-Tailwind cyan button, four coloured pills, flat grey card. Reads as a template. |
| 3 | "Pick your brain" | Clear choice. | Bare card, no context; "brain" and "key" are insider words for a first-minute user. |
| 4 | First screen: Chat | Greeting, starters. | Lands in Chat, not the Dashboard. Top bar shows Chat's nine sub-lenses as if they were the site menu. "Data tier: Live…" bar (wrong + jargon). Red "feeling: Even" pill. A cream page inside a dark frame. Cookie notice, a long training-consent card and the lightbulb all stack bottom-left on visit one. |
| 5 | Left bar (expanded) | ⌘K, account, theme. | ~45 entries in 7 groups; Research, Council, Agents appear twice; internal names (CRI, Ingest, Frontier). An inventory, not a product. |
| 6 | ⌘K | Good. | A second blurred search field renders behind the dialog. |
| 7 | Dashboard `/hub` | The best screen: "What do you want to make today?", one input, chips, image-led cards. | New users are never sent here. |
| 8 | Phone | Bottom tab bar is right. | Training-consent card covers half the screen and sits above the open menu. "Data tier" wraps to two lines. |

### 1b. Why it reads as generic

The landing and the Dashboard have an identity: deep indigo space, the faceted
crystal-tree gem, wide-tracked monospace captions, cinematic image cards. The
sign-up page, the chrome and the chat frame don't use any of it. They use
stock Tailwind cyan, Lucide icons on grey, rounded grey cards and a brain
icon that is not the logo. Moving from screen 1 to screen 2 swaps brands.

### 1c. Chat as the harness (live tests)

| Task | Expected | What happened | Root cause |
|---|---|---|---|
| Size a 6 m steel beam, 8 kN/m, IPE, S275, σ ≤ 165 MPa, δ ≤ L/360 | IPE 240 (M = 36 kN·m; IPE 220 fails deflection) | Searched, picked a point-load tool, one bad input, reply was only the raw error "length must be a positive number (mm)". | (1) `find_lens_actions` is keyword-scored: top hits were forge.sections, world.stress-test. (2) The tested `list_recipes`/`run_recipe` path was skipped. (3) `RECOVERABLE_ERROR_RE` in `lib/chat/tool-turn-reply.js` decides retry by regex on the error text; this text didn't match, so the turn ended. |
| Avalanche vs snowball, $18k @ 24.99 % + $9k @ 6.5 %, $900/mo | Avalanche 42 mo / ≈ $10,146 interest; snowball 45 mo / ≈ $13,265 | One sentence of assumptions, no numbers, zero tool calls, `agentRoute: compute`. | No completion check: a compute-routed turn that ends with no tool result and no numbers is accepted as final. |
| 7-week 10k plan onto the calendar | 21 runs Tue/Thu/Sat 7 am, progressive, taper | ✅ 21 correct events through the calendar lens. | Works. But the person saw only "Working on it…" for over a minute. |

Loops in the codebase that drive tools for a person (all need the same fixes):
`lib/chat-agent.js#runAgentLoop` (Chat, via `lib/chat/agent-route.js` and
`domains/chat-agent.js`), `routes/chat-agent-stream.js` (ConKay's Kay),
`lib/agent-marathon.js` (long tasks), `lib/inference/agent-loop.js`
(reasoning continuation, `lib/inference/index.js`),
`lib/runtime/agent-loop.js` (missions), plus the planner loop in
`lib/conkay/build/planner.js`.

### 1d. ConKay (live tests)

Brief: *"a 900 mm pine wall shelf on two steel L-brackets in a stud wall,
25 kg of books; build it in 3D and check it holds."*

- **Wrong object.** Kay showed an 800 × 1200 × 300 mm four-shelf bookcase,
  labelled "a layout approximation… not a checked engineering analysis". The
  person's 900 mm, brackets and load were dropped. It went through
  `conkay_design` (a single-part sizer) → failed `solve` and `parse-brief` →
  a layout template. This substitution is an honesty problem as well as a
  quality one: it shows a design the person did not ask for.
- **The real builder fails.** Asked explicitly to use `conkay_build`, it
  failed with "I couldn't turn that into a design graph the solvers accept":
  `planner.js` got a reply it could not parse on every attempt
  ("reply was not JSON"). `extractJson` takes only the first `{` and gives
  up, and the call allows `maxTokens: 3500` for a whole design graph. A
  truncated reply, or any brace in prose before the JSON, fails every time.
- **The tool order is wrong for physical briefs.** `isBuildAsk` exists in
  `lib/conkay/agent-turn.js`, but the turn still went to `conkay_design`
  first.
- **Not built in front of the person.** Nothing appears until the turn ends;
  then a finished mesh pops in. No parts appearing, no checks lighting up.
- **Layout defects.** The per-part "Hide / Isolate" lists and dimension labels
  render as plain text on top of each other over the viewport. A second copy
  of the viewer is squeezed into Kay's column. Three navigation columns (the
  Concord left bar, the Workshop nav, Kay) leave the model about a third of
  the screen.
- **Deeper control exists but isn't reachable.** `conkay_build_edit`,
  `conkay_build_size` (optimiser) and `conkay_build_uncertainty` are real
  tools, but there is no on-screen control for them; the only way in is
  typing.

### 1e. Concord vs the lenses

Confirmed from the lenses visited (Music, Studio, ConKay, Chat, World,
Retail): each lens is built as its own product with its own identity, as the
Lens Redesign Playbook requires. Concord is the layer above: the chrome,
Dashboard, ⌘K, Chat and Kay, which move work between lenses and drive them
for the person. The gaps above sit in that layer, not in the lenses. So the
fix order is: harness first (it multiplies every lens), then the frame each
lens is shown in, then the doorway.

---

## 2. Design direction for the Concord layer

**Implemented direction: the Orrery.** This supersedes the visual proposals
in §2–2b below. The public `/` and the account screens share the eclipse,
crystal and warm ivory controls. Registration, sign-in and guest exploration
have separate entry points. New accounts pass through the AI choice (and
age confirmation first when required), then return to the validated
destination or `/hub`. Existing accounts skip that choice.

Home rotates between ConKay, Studio and Research with a drag, swipe,
arrow keys or buttons. The objects are app illustrations, not previews of
personal work. Members' open and paused sessions take priority; **Open
session** opens the real session inspector, while **Open app** goes to the
app, not a promised document restore. Guests don't request sessions.

The 64px rail and the mobile gem open the same Apps drawer. Pins start
with the three featured apps, are editable on this device and stay separate
from recent visits. The drawer and Home explorer (`/hub?view=explore`)
share a role- and expertise-filtered directory. Home always goes to
`/hub`, even from an active search. Search (⌘K / Ctrl+K) and Ask Concord are
separate. The top bar keeps the app's identity and controls, and puts
health, wallet and session tools behind **Status and tools**.

The Concord layer should look like the landing page, everywhere, and step
back the moment a lens is open. Three directions; **A is recommended**.

**A. Crystal Lattice (recommended).** The landing's world becomes the shell.
- Palette: deep indigo-black space, the gem's violet → teal facets as the
  only accent ramp, warm white type. No stock cyan.
- The gem is the one mark everywhere (rail top, auth, splash, favicon).
- Type: the landing's display face for headings; wide-tracked monospace
  captions for structure (as "A SYSTEM FOR THE PEOPLE" already does).
- Material: faceted glass panels with a 1 px facet highlight, not grey cards.
- Motion: the gem's slow refraction drift (prefers-reduced-motion respected).
  No decorative motion elsewhere.

**B. Atelier.** Warm paper and ink, editorial serif, like today's chat page.
Reads "creative studio"; fights the landing's space look and ConKay.

**C. Mission control.** Precise HUD, gridlines, monospace throughout. Great
for ConKay; cold for music and art users.

### 2a. Shared chrome under A

- **Left bar → "the rail".** 64 px glass rail, the gem at top. Six anchors:
  Home (Dashboard), Chat, Create (Music · Art · Studio · Paper · Podcast),
  Build (ConKay · Code · World), Work (Finance · Projects · Calendar…),
  Library. Each opens a flyout of lens *tiles*, each tile in that lens's own
  identity colour (so the chrome previews the product it opens). "Browse all
  267" at the bottom. No duplicates, no internal names in the default view.
- **Top bar → "the lens bar".** Left: the open lens's own wordmark and
  accent (the frame belongs to the product). Centre: one field, "Ask Concord
  or jump to…", the ⌘K harness entry, on every screen. Right: notifications,
  account. A lens's sub-tabs live in the lens's own header, styled by the
  lens, never in the global bar.
- **Lens frame.** Each lens declares a frame in its token file
  (`wordmark`, `accent`, `surface`, `navStyle`): Music's frame is a
  transport strip, Code's an editor tab strip, ConKay's a blueprint title
  block. The shell renders the frame; the lens owns its look. (Fits playbook
  rule 1: only the rail and lens bar are shared, and now even those take the
  lens's accent.)
- **Remove from the chrome:** "Data tier" bars (shown only where a lens shows
  simulated data, as a small chip), the "feeling" pill, the bottom-left
  lightbulb.

### 2b. Doorway

- **Sign-up and log-in:** the landing scene continues full-bleed (the gem,
  the space). The form is a single glass panel; gem mark, not the brain tile;
  the primary button uses the gem gradient. Pills become one quiet line:
  "Free. No ads. Your work stays yours."
- **After sign-up → Dashboard**, not Chat. The shared brain is the default;
  "Bring your own key" moves to Settings and a one-line hint on the Dashboard.
- **One question at a time:** cookie notice first; the training-consent ask
  waits until the person has finished something (never on visit one, never
  over navigation on a phone).
- **"Not AI-only" in the first ten seconds:** the landing's hero shows things
  made here (a playing track with its cover, a ConKay build turning, a
  painting), each labelled with what made it. AI appears as the collaborator
  inside the tools, not as the headline. Real content only: showcase designs
  from the solvers, opted-in creator work; nothing fabricated.

---

## 3. Plan

Phases run in this order. Each has a gate; a phase isn't done until it passes.

### Phase H — the harness (all loops)

H1. **Structural recovery.** Replace regex-on-text retry with the tool's own
`errorClass` (`bad_args`, `validation`, `not_found`, `tool_error` →
recoverable; governance, auth, budget, consent → hard). On a recoverable
failure: return the error and the action's input schema to the model, up to 2
repairs per tool, then try the next-ranked tool. A final reply is never only a
raw tool error: it says what was tried and gives every partial result.
One module (`lib/chat/recovery.js`), used by every loop listed in §1c.

H2. **Completion check.** A turn routed `compute`/`build`, or a question that
asks for quantities, can't end with zero successful tool results and no
numbers. The loop continues once with "finish the answer". If it still can't
finish, it says so in words, not with a preamble.

H3. **Action discovery.** `find_lens_actions` ranks by meaning, not keyword
counts: action descriptions + input names, synonyms per domain, recipes boosted
for engineering asks; deterministic routing for engineering sizing →
`list_recipes` first. Gate: "steel beam deflection" ranks a beam recipe or
engineering action first.

H4. **Live progress.** Every tool call streams a plain step line from the
real event ("Adding run 12 of 21 to your calendar", "Checking the brackets").
Honest by construction: no timers, no fake progress.

H5. **Golden tasks.** A checked task set (the beam, the debt payoff, the
calendar plan, the shelf build, plus one per flagship lens) with expected
values from Concord's engines, run against a model stub in CI and against the
live stack nightly. Gate: all three of today's tests pass live.

### Phase K — ConKay builds in front of you

K1. **Planner that doesn't drop briefs.** Robust JSON extraction (every
top-level object candidate, reasoning tags stripped, fenced or not), provider
JSON mode where available, a token budget sized for a full graph, and on
truncation ask the model to continue rather than restart. Log the raw reply
on failure (redacted) so the next failure is diagnosable.

K2. **Right tool, person's dimensions.** Physical briefs route to
`conkay_build` first; `conkay_design` only for single-part sizing. Never
substitute a layout template that ignores the stated size: if the build
can't be planned, say so and keep the person's numbers.

K3. **Build in front of the person.** Stream planner and solver stages as
events: parts appear in the viewport as they are planned (blueprint wireframe),
take their material when sized, and each solver check colours its part by
utilisation as the real result lands (green → amber → red), with the number
on hover. Every animation is a function of a real event.

K4. **Deeper control.** Every value in a build is an editable chip and a
3D handle (drag a dimension, the build re-solves through
`conkay_build_edit`). Buttons for "Size it for me" (`conkay_build_size`) and
"How sure?" (`conkay_build_uncertainty`). Kay and the person edit the same
build; Kay's edits show as diffs the person can accept.

K5. **Workshop layout.** Model first: the Concord rail collapses in the
Workshop; one viewer, never duplicated in Kay's column; Kay docks right,
resizable; the part list is a real panel (fix the overlapping text: the
hide/isolate list and dimension labels are rendering unstyled over the
canvas).

K6. **Make it beautiful.** Blueprint-to-solid reveal, CAD-style dimension
callouts, an environment-lit studio stage with a soft ground shadow, section
view as a real cut plane, and an export strip (STL · GLB · STEP · report).
The showcase gallery becomes the ConKay entry and the landing hero.

Gate for K: the shelf brief above produces the shelf the person asked for
(900 mm, two brackets), with board bending, deflection, bracket and screw
checks from solvers, visibly built and checked step by step, and editable.

### Phase F — the front door and the chrome

F1. Sign-up → Dashboard; shared brain default; consent deferred; one popup at
a time; phone overlap fixed. (Cookie card, help button, Splash/logo,
"Save to library", World gate and the public-content clean-up are already on
the site-polish branch.)
F2. Doorway redesign (2b) after the owner picks a direction (§2).
F3. Rail + lens bar (2a), lens-frame tokens, and the first three frames
(Chat, Music, ConKay).
F4. Landing hero shows real made things (2b).

Gate for F: a stranger's first 60 seconds reach the Dashboard with one popup,
one brand, and something made on screen; `grade-ux-polish --honest` and the
lens-kit tests stay green; checked at 390 px and 1440 px.

### Order of work

1. Merge #3150 (CI green), then the site-polish PR.
2. Phase H (H1, H2 first: they turn today's two failures into answers).
3. Phase K1–K2 (the builder must work before it can be shown off), then K5,
   K3, K4, K6.
4. Phase F1 now (no design decision needed); F2–F4 after the owner picks a
   direction.

# Lens dossier — Marketing

## 1. Purpose
The Marketing lens is where a user runs campaigns, builds emails, keeps
leads and scores them against rule models, and checks campaign math
(Quick Analysis) — creation and measurement for anything the user
promotes, on the shared lens export rails.

## 2. Layout map
- **Hub header** — stat cards: CAMPAIGNS · SPEND · REVENUE · BLENDED
  ROAS · LEADS · WON DEALS, plus the lens's data-tier label.
- **Campaigns** — list of campaign rows ("<channel> · <status> · <ROAS> ·
  $<spend>"); "New campaign" opens an inline form (Campaign name ·
  channel combobox · Budget ($) · End date · "Create campaign" — no
  status field; new campaigns are Draft). A row's Delete arms an inline
  "Confirm delete? / Cancel delete" on the row. Selecting a campaign
  opens its detail with an Edit form (name · budget · endDate · status)
  and KPI / budget-pacing readouts.
- **Email builder** — "+ New email" opens the "New email" dialog (Email
  name · Subject line · Preheader · From name · content-block buttons
  + Heading / + Text / + Image / + Button / + Divider / + Spacer; a Text
  block carries a "text content" field). Cancel discards the draft.
- **Lead Scoring** — models list ("<n> rules · max <n> pts · qualified ≥
  <threshold>", rule chips "<signal> +<points>", Apply / Edit / Delete
  per model) and the "New scoring model" dialog (Model name ·
  Qualification threshold · rule rows Signal name / Points · "+ Add
  rule"). An explainer paragraph under the header states the scoring
  arithmetic (added by the FIX-marketing-011 fix, §4).
- **Quick Analysis bench** — campaign / spend / revenue inputs returning
  ROI, CPL, CPA and conversion rate with a grade word, and the
  disclaimer "These figures are the numbers typed here. They are not
  the campaign's recorded ROAS."
- **Export** — the shared shell Export dialog ("Export as JSON — Full
  DTU bundle" / "Export as CSV — Tabular data").

## 3. Data
Server domain `marketing` (server/domains/marketing.js). Actions the
walk exercised or read: campaign-create / campaign-list /
campaign-update / campaign-delete (validation: budget must be a number;
0 ≤ budget ≤ 1,000,000,000, refused by name), lead-score,
scoring-model-save / scoring-model-list / scoring-model-delete /
scoring-model-apply (score = Σ signal count × rule points, clamped
0–100; grades A ≥ 75, B ≥ 50, C ≥ 25, D < 25; qualified = score ≥
model threshold). Export providers return the caller's campaigns and
segments: the walked JSON bundle carried the probe campaign
(type "campaigns", budget 100, status "draft") and a segment record
(type "segments"); the CSV carries the same rows.

## 4. Core actions
- **Create a campaign** — WORKING (walked live 2026-11-29, Tester): the
  probe campaign saved, listed, and exported with its values intact.
  Budget validation FAILING at walk time for the alphabetic class
  ('abc' saved silently as 0 — the form's `Number(x) || 0` coerced NaN
  before the server's correct checks could see it); negative and
  over-range budgets were refused inline. Fixed in the slice-2 stack
  (commit 8004d83fef); the FAILING verdict stands until deploy +
  re-walk (CS-marketing-fix-marketing-006).
- **Export the lens** — WORKING: JSON (911 B) and CSV (437 B) both
  downloaded carrying the campaign record; files read back first-hand
  (CS-marketing-fix-marketing-007).
- **Delete a campaign** — WORKING: inline two-step confirm on the row;
  the row disappears at once, no reload (CS-marketing-fix-marketing-009).
- **Build an email** — WORKING: the text-content field takes typed text
  and the editor stays open (CS-marketing-fix-marketing-010).
- **Score a lead** — the machinery WORKS server-side (lead-score and
  scoring-model-apply return score, grade and a points breakdown), but
  at walk time the surface explained none of it: no formula, no grade
  scale, no threshold meaning anywhere — FAILING as walked
  (CS-marketing-fix-marketing-011). Fixed in the slice-2 stack (commit
  8203bec7eb: the panel states the arithmetic verbatim); VERIFIED
  awaits deploy + re-walk.
- **Quick Analysis** — WORKING, scoped: on the probe's real values it
  returned 0% ROI consistent with the campaign's 0× ROAS, with the
  not-the-recorded-ROAS disclaimer (CS-marketing-fix-marketing-013);
  the "Load example" scenario was not tested.

## 5. Check specs
CS-marketing-fix-marketing-006 · CS-marketing-fix-marketing-007 ·
CS-marketing-fix-marketing-009 · CS-marketing-fix-marketing-010 ·
CS-marketing-fix-marketing-011 · CS-marketing-fix-marketing-013 ·
CS-marketing-fix-marketing-014 (all filed with this seat's CB-1451
slice-2 dossier lines, 2026-11-29).

## 6. Known gaps
- FIX-marketing-006 and FIX-marketing-011 are fixed in the local
  slice-2 stack only; both verdicts stay FAILING until the stack
  deploys and the re-walk passes.
- Quick Analysis's "Load example" scenario is untested.
- The hub stat cards lag the campaigns list (the header read
  "0 CAMPAIGNS" while one campaign was listed) — observed during the
  walk, not ticketed.
- With no leads and no scoring models the lens shows empty states; a
  lead's score/grade is only reachable once leads and a model exist.

## 7. Redesign notes
No visual decisions here (Ramaj decides look and feel). Friction worth
his eye: the scoring surface needed a paragraph of arithmetic to be
understandable at all — the model editor still presents its threshold
and points as bare numbers while you build them; the hub's stat cards
can disagree with the list beneath them in the same moment, which
reads as two sources of truth; and the Quick Analysis bench's honesty
disclaimer is doing real work — the bench and the campaign record are
easy to mistake for the same numbers.

## 8. The Campaign Board (approved look 2026-12-22)
One campaign is one thing a person wants people to know. It holds pieces: a post, an email, a poster, each for one channel.

- **Campaigns**: the next two weeks, five stages (Draft, In review, Approved, Scheduled, Out) and one campaign open beside them.
- **Content**: every piece as it will read, by channel and by state.
- **Audience**: groups as counts, with where and when people agreed. Bought lists and groups built on sensitive things are refused.
- **Results**: numbers typed in from each channel, compared by channel, and tests of two versions (two-proportion z-test).
- **Budget**: hours planned and hours used.

What the server holds to (`server/lib/campaign-board.js`, pinned by `server/tests/marketing-campaignboard-honesty.test.js`):
- Approval covers the exact words, link, channel and picture. Change any of them and the campaign goes back to be read again.
- An agent may write and plan, but approving asks the person first (`server/lib/ask-first.js`), and the card quotes the words.
- Scheduling puts one event per piece in Calendar and moves or removes it with the piece. If Calendar does not take it, the board says so.
- A piece is out only when the person says so. Concord posts, sends and buys nothing here.
- Words that rush people ("only 3 left", "act now") are refused, in a person's draft and in an AI draft.
- Links carry the channel and campaign (`utm_*`) so the person's own analytics can tell visits apart. Tags they set are kept.

Not here: ad spend, sending email or posts, lead scoring, SEO and workflows. Their old panels stay in the folder, unmounted. Posting for the person would need each network's own paid or reviewed access.

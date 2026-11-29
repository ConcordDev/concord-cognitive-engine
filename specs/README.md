# Check specs: the seven lenses that failed walk 3

One JSON file per check, in the format of [docs/WALK_CHECKS.md](../docs/WALK_CHECKS.md). Every target was read off the lens's live accessibility tree, not guessed from source. Run them all:

```
CONCORD_WALK_MEMBER_USER=… CONCORD_WALK_MEMBER_PASS=… node scripts/walk/run-check.mjs specs --base https://concord-os.org --out audit/walk/check-results.jsonl --shots audit/walk/shots
```

They click and type: run them as a **fixture member account**. Records they create are named `walkcheck-<lens>-…`, for cleanup.

**Dry run on current main** (local stack, fresh database, 2026-11-28): two full runs gave identical verdicts, **40 pass, 7 fail**. Every failure below was checked by hand; it is the app, not the spec.

## fashion

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-fashion-closet-add-persists` | FIX-fashion-005 | A closet item you add is still there after a reload | PASS |
| `CS-fashion-cost-range` | FIX-fashion-006 | A negative cost is refused with a message, and no item is added | PASS |
| `CS-fashion-delete-asks-first` | FIX-fashion-004 | Delete asks for confirmation; the item stays until you confirm | PASS |
| `CS-fashion-escape-agent-mode` | FIX-fashion-009 | Escape closes the agent mode overlay | PASS |
| `CS-fashion-escape-assistant` | FIX-fashion-009 | Escape closes the assistant overlay | PASS |
| `CS-fashion-export-has-closet` | FIX-fashion-008 | Export as JSON contains the closet item you just added | PASS |
| `CS-fashion-fits-390` | FIX-fashion-013 | At 390px nothing is wider than the phone, and the Add button isn't under the floating button | PASS |
| `CS-fashion-hotkey-not-in-field` | FIX-fashion-010 | Ctrl+N while typing in a form field types, it doesn't open Quick Capture | PASS |
| `CS-fashion-trend-persists` | FIX-fashion-001 | A trend row you add survives a reload | PASS |

## electrical

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-electrical-fits-390` | FIX-electrical-009 | At 390px nothing is wider than the phone, and + New job isn't covered by the help button or bottom bar | PASS |
| `CS-electrical-job-create-persists` | FIX-electrical-002 | A job saved from the New job form is listed after a reload | FAIL — step 1 (fill) could not be done: Timeout 8000ms exceeded. |
| `CS-electrical-job-dialog-escape` | FIX-electrical-005 | Escape closes the New job form | FAIL — heading "New Job" still visible |
| `CS-electrical-job-dialog` | FIX-electrical-005 | New job opens a real dialog that takes focus and whose fields are labelled | FAIL — dialog "New Job" not visible |
| `CS-electrical-negative-hours` | FIX-electrical-003 | Negative labour hours are refused; no job is saved with them | FAIL — step 1 (fill) could not be done: Timeout 8000ms exceeded. |
| `CS-electrical-wire-12awg-ampacity` | FIX-electrical-001 | 24 A non-continuous over 10 ft picks 12 AWG at its NEC 310.16 75°C copper ampacity of 25 A (not 35 A, the 10 AWG value) | PASS |

## death-insurance

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-death-insurance-fits-390` | FIX-death-insurance-008 | At 390px nothing is wider than the phone, and Write Pact isn't under the floating Write button | PASS |
| `CS-death-insurance-loads-clean` | FIX-death-insurance-008 | The lens opens with no console errors (no 422/400/404s on load) | PASS |
| `CS-death-insurance-own-user-id` | FIX-death-insurance-006 | You can see and copy your own user id, so a friend can name you as a beneficiary | PASS |
| `CS-death-insurance-share-split-100` | FIX-death-insurance-002 | Shares that don't total 100% are refused, not silently rebalanced | FAIL — count 1 |
| `CS-death-insurance-unknown-beneficiary` | FIX-death-insurance-001 | A pact to a user id that doesn't exist is refused, not written | PASS |
| `CS-death-insurance-writer-fields-labelled` | — | Payout, Premium and Days are labelled fields a screen reader can announce (today the labels aren't tied to their inputs) | FAIL — label "Payout" not visible |

## nonprofit

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-nonprofit-donor-add-persists` | — | A donor you add is listed after a reload | PASS |
| `CS-nonprofit-donor-blank-name` | FIX-nonprofit-006 | A donor with a blank name isn't saved, even submitted with Enter | PASS |
| `CS-nonprofit-export-escape` | FIX-nonprofit-009 | Escape closes the Export menu | PASS |
| `CS-nonprofit-export-has-donor` | FIX-nonprofit-005 | Export as JSON contains the donor you just added | PASS |
| `CS-nonprofit-fits-390` | FIX-nonprofit-010 | At 390px the tabs reach 990 Explorer and nothing is wider than the phone | PASS |

## home-improvement

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-home-improvement-budget-range` | FIX-home-improvement-005 | A negative budget is refused with a message saying why | PASS |
| `CS-home-improvement-escape-activity` | FIX-home-improvement-006 | Escape closes the activity overlay | PASS |
| `CS-home-improvement-escape-agent-mode` | FIX-home-improvement-006 | Escape closes the agent mode overlay | PASS |
| `CS-home-improvement-escape-assistant` | FIX-home-improvement-006 | Escape closes the assistant overlay | PASS |
| `CS-home-improvement-escape-cross-domain` | FIX-home-improvement-006 | Escape closes the cross domain overlay | PASS |
| `CS-home-improvement-export-has-project` | FIX-home-improvement-013 | Export as JSON contains your own project, not only recall records | PASS |
| `CS-home-improvement-fits-390` | FIX-home-improvement-016 | At 390px the tab strip reaches Maintenance, nothing is wider than the phone, and New Project isn't covered | PASS |
| `CS-home-improvement-palette-no-crash` | FIX-home-improvement-001 | Suggest palette returns a result instead of crashing the lens | PASS |
| `CS-home-improvement-permit-cost-format` | FIX-home-improvement-002 | Permit Check shows money with one dollar sign ($100–$500, never $$100) | PASS |
| `CS-home-improvement-project-add-persists` | — | A project you create is listed after a reload | PASS |

## mentorship

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-mentorship-devplan-refuses-junk` | FIX-mentorship-007 | A development plan isn't generated from junk input | PASS |
| `CS-mentorship-export-escape` | FIX-mentorship-003 | Escape closes the Export menu | PASS |
| `CS-mentorship-fits-390` | FIX-mentorship-005 | At 390px the tabs reach Program, nothing is wider than the phone, and List as mentor isn't covered | PASS |
| `CS-mentorship-goal-delete` | FIX-mentorship-001 | A goal you create can be deleted | PASS |
| `CS-mentorship-goal-title-required` | — | A goal with no title is refused with a message | PASS |
| `CS-mentorship-share-escape` | FIX-mentorship-009 | Escape closes Share and publish on the first press | PASS |

## law

| Spec | Ticket | Checks | Main today |
|---|---|---|---|
| `CS-law-billing-negative-rate` | FIX-law-005 | A negative hourly rate is refused, not counted into the total | PASS |
| `CS-law-case-file-delete` | FIX-law-004 | A case file you add can be deleted | PASS |
| `CS-law-contract-has-value-and-dates` | FIX-law-002 | A new contract takes a value and effective/expiry dates | PASS |
| `CS-law-fits-390` | FIX-law-006 | At 390px nothing is wider than the phone and Save a search is reachable | PASS |
| `CS-law-loads-clean` | FIX-law-007 | The lens opens with no console errors (no 404 prefetch of a missing lens) | FAIL — Failed to load resource: the server responded with a status of 400 (Bad Request) / Failed  |

## Why the seven fail today (checked by hand)

- **electrical, New job:** the form is not a dialog. Its overlay is a `button` whose accessible name is the whole form ("New Job Close Name Description …"), and none of its inputs is tied to its label. A screen reader can't name the Name, Labor Hours or any other field, and the runner can't fill them, so `job-create-persists` and `negative-hours` stop at their first fill. **Escape doesn't close the form** either (FIX-electrical-005 is marked fixed-pending-verify; it isn't).
- **death-insurance, split:** with shares at 60% the writer still says "shares total 60% (rebalanced on write)" (FIX-death-insurance-002, marked fixed-pending-verify).
- **death-insurance, labels:** Payout ⚡, Premium ⚡ and Days are text labels, not `<label for>`, so the three number fields have no accessible name. New, no ticket yet.
- **law, loads-clean:** two `POST /api/lens/run` calls answer HTTP 400 `upstream unavailable: key_backoff` on load. That is an external feed honestly reporting it's down, but sent as a 400, so it's a console error on every visit while the feed is in backoff. The /lenses/audit 404 in FIX-law-007 didn't reproduce on main.

## Fixed on main (the spec passes; walk 3 had them failing)

- fashion: Escape now closes the Assistant and Agent mode (FIX-fashion-009), trend rows survive a reload (001), delete asks first (004), cost is range-checked (006), Export contains your closet (008), Ctrl+N doesn't fire in a field (010), and the page fits at 390px (013).
- home-improvement: Escape closes all four overlays (006), Suggest palette no longer crashes (001), permit cost has one `$` (002), negative budget says why (005), Export has your projects (013), 390px (016).
- mentorship, nonprofit, law: see the tables above. Every row marked PASS is verified on current main.

# Copy-paste handoff for Claude — Concordia headless archive

(Parent: replace the branch placeholder after Ramaj approves the archive
push and it lands; everything else is ready to paste as-is.)

---

Concordia headless stack is archived on branch
`concordia/all-headless-archive-20261224` under
`archive/concordia-20261224/` — please split and land it in cadence.
Start with `archive/concordia-20261224/README.md`, then `TABLE.json`
(every patch/handoff: bytes, sha256, base/head range, verification) and
`split-archive.sh` (dry-run landing order list). Audits are in `audits/`
(DOUBLE-CHECK, RE-AUDIT 1–6; final verdict TOP-NOTCH HEADLESS, stop loop,
no Pass 7). Handoffs/logs in `handoffs/`, status/sweep/inventory in
`records/`.

What it is: 270 headless Concordia tickets — 16 batches, integration
phases 0–6 wiring modules into server consumer + Unity client, Passes 2–6
closing re-audit defects. Stack head `7a7e7313e1`, base `854033d3a8`,
main at prep `98227cb7df` with zero file overlap. Status
95 done-headless / 174 partial / 1 partial-blocked (CP-03); 56
editor-bound untouched (Ramaj's seat). Done-headless = convention-sweep
headless core met, never acceptance proven live. CP-08 basis
966 = 796 real HubKit rows classified + 170 generated entries under other
families (amended + labelled in archive status/sweep copies).

Landing order, 3–4 PRs open at a time, next when one merges, Ramaj merges:
(1) B1–B3 + integration Phase 0–1; then ONE runner/EditMode session
before C#-heavy merges (runner Ramaj chooses; do not use Tailscale unless
Ramaj directs); (2) B4–B7 + Phase 2; (3) B8–B9 + Phase 3;
(4) B10–B14 + Phase 4; (5) B15–B16; (6) Phase 5–6 + Pass 2–6.
Patch stack order is batch1–16 → integration-phase0–6 → pass2–6; never
apply an integration patch before the batches it wires. Rebase onto live
main at landing and per PR (verify main live first), rerun integration +
scripts pins after rebase and relevant suites per PR. B1–B5 patch header
hashes are pre-rebase; verified each applies onto its current-ancestry
base and reproduces the current-ancestry head tree exactly — apply
patches directly or cherry-pick current-ancestry ranges from TABLE.json,
verify tree after apply. Stay inside Concordia files; no shared
menu/top-bar/Home changes expected — name any shared hook in the PR.
No made-up data or dead buttons; unbuilt/remainder items named in PR
(174 partial remainders are per-row in records/BATCHES-status.csv).

PR statement — use this basis verbatim in every PR, scoped to its range:

> Concordia headless stack, local held, flag-off cadence: 95 done-headless / 174 partial / 1 partial-blocked of 270 headless tickets (56 editor-bound untouched). Master flag cf.net.systemClient OFF; per-system flags OFF except locomotionPolish/livingHub legacy-true. Money off, Concord Coin record-only (ccMoved 0 guard), gore default off. GATE-6 not claimed. C# never compiled — EditMode/PlayMode proof-blocked- runner; editor shot/feel proof-blocked-editor. Price-0 free listings valid (named change riding CI-04). CI-17: marketplace licence gate FF_ASSET_LICENSE_GATE-armed default OFF = everything allowed until FF armed; spellbook tradeable-only unconditional only; arming FF is a Ramaj deployment decision. Server suite basis: concordia-* + unity-hello-flags + unity-gateway + godot-gateway sequential 233/234 (VolumeFog sparse ENOENT); godot-gateway-integration excluded, sparse boot fail. Main at pass end 98227cb7df (Travel #3391, zero stack overlap); stack base 854033d3a8, rebase at landing. Top-notch headless label pending final independent re-audit; headless-complete is not proven live/playable until runner + editor + flag enablement.

Plus, superseding the "pending" clause: final independent re-audit
complete, verdict TOP-NOTCH HEADLESS (RE-AUDIT-6 in archive). CP-08 basis
966 = 796 + 170. Done-headless = sweep convention, never acceptance
proven live.

Boundaries, do not cross while landing: C# never compiled
(EditMode/PlayMode proof-blocked-runner; runner session placement above);
editor 56 + panel/HUD placement/look are Ramaj's seat; GATE-6 not claimed;
money off, Concord Coin record-only, price-0 free listings valid (CI-04);
master flag cf.net.systemClient OFF, per-system OFF except
locomotionPolish/livingHub, gore default off, flag enablement Ramaj's;
CI-17 licence gate FF-armed default OFF = everything allowed until armed,
spellbook unconditional only, FF arming is Ramaj's decision — do not arm;
P0-14 combat ack applied:false, divergence undecided, Ramaj call;
Q-decisions Ramaj's, decide none; server suite basis concordia-* +
unity-hello-flags + unity-gateway + godot-gateway 233/234,
godot-gateway-integration excluded sparse boot fail. Merge clicks and
deploys are Ramaj's.

---

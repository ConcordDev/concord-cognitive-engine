// server/domains/bounties.js
//
// Bounties: the commission board (lib/commission-board.js) is the one bounty
// board. The older Gitcoin / HackerOne-style CC board this file used to hold
// is retired (its actions answer "retired"); its saved records stay exportable.
//
// The separate `bounty` domain (autofix staking) in server.js is untouched.
//
// The retired board's STATE store (bountiesLens) is kept only so what people
// posted on it stays in their export.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { commissionExportRows, registerCommissionActions } from "../lib/commission-board.js";

export default function registerBountiesActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  function getState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.bountiesLens) STATE.bountiesLens = {};
    const s = STATE.bountiesLens;
    if (!(s.bounties instanceof Map)) s.bounties = new Map();       // bountyId -> bounty
    if (!(s.byOwner instanceof Map)) s.byOwner = new Map();         // userId -> Set(bountyId)
    if (!(s.earnings instanceof Map)) s.earnings = new Map();       // userId -> number (CC earned)
    if (!(s.resolved instanceof Map)) s.resolved = new Map();       // userId -> count of bounties resolved
    return s;
  }
  // FIX-bounty-board-002: the shared export carried 0 of the caller's
  // posted bounties. This store is index-organised — records live in a
  // Map keyed by bounty id, reached through byOwner (userId -> id Set) —
  // and the export's generic state leg only understands per-user buckets
  // of records, so it read straight past the bounties (stateRecords 0
  // while the board showed the caller's 4 posted bounties). The export
  // module's own adoption point is a provider: caller-scoped rows for
  // the bounties this caller posted, owner re-checked against the index
  // so a drifted index can never leak another poster's row.
  function bountyExportRows(ctx) {
    const s = getState(); if (!s) return [];
    const userId = ctx?.actor?.userId || ctx?.userId || null;
    if (!userId) return [];
    const ids = s.byOwner.get(userId);
    const rows = commissionExportRows(userId);
    for (const bountyId of ids || []) {
      const b = s.bounties.get(bountyId);
      if (!b || b.ownerId !== userId) continue;
      rows.push({
        id: b.id,
        title: b.title || "Bounty",
        type: "bounty",
        createdAt: b.createdAt ?? null,
        updatedAt: b.updatedAt ?? null,
        data: { ...b },
      });
    }
    return rows;
  }
  registerLensExportProvider("bounties", bountyExportRows);

  // ── The older CC-reward board is retired ───────────────────────────
  // Dutch chose the commission board (lib/commission-board.js, the
  // bounties.board-* actions below) as the one bounty board. The older
  // board's actions stay registered only to answer that they are retired,
  // so a stale caller gets a clear reason instead of "unknown macro".
  // Nothing is deleted: anything someone posted on it stays in their
  // export above.
  const RETIRED = ["create", "list", "get", "submit", "review", "release-milestone", "dispute-open", "dispute-resolve", "update", "cancel", "delete", "leaderboard", "my-activity"];
  for (const name of RETIRED) {
    registerLensAction("bounties", name, () => ({
      ok: false,
      error: "retired",
      message: "This bounty board is retired. Use the commission board in Bounties.",
      use: "bounties.board-find",
    }));
  }

  registerCommissionActions(registerLensAction);
}

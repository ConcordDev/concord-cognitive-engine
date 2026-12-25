#!/usr/bin/env node
// server/scripts/concordia-roundtrip-diff.mjs — P0-26 save/load
// round-trip diff.
//
// The PlayMode harness (Tests/PlayMode/SaveRoundTripProof.cs) plays a
// scripted session, saves, relaunches, and writes before/after
// snapshot JSON. This script is the judge: the diff must be EMPTY —
// position within ±2 m in the same world, inventory + equipment sets
// equal, active quest sets equal, wallet equal, standing tier equal,
// crafted items present in both inventories. Anything else prints
// the differing sections and exits 1. Usage errors exit 2; a diff is
// never silently a pass.
//
//   node concordia-roundtrip-diff.mjs --before before.json --after after.json
//   node concordia-roundtrip-diff.mjs --base http://127.0.0.1:5050 --check \
//        --before before.json --after after.json
//
// --base --check additionally re-fetches the server sections
// (balances / inventory / quests / reputation) with the bearer in
// CONCORDIA_ROUNDTRIP_TOKEN and diffs them against the after
// snapshot, so "after" must match the server NOW, not just "before".
// Without before/after files, --check is a reachability smoke only
// and says so — it is not round-trip proof.
//
// Snapshot shape (written by SaveRoundTripProof, TEST-labelled):
// { label, worldId, position:{x,y,z}, wallet:{sparks,concordiaCredits},
//   inventoryItemIds:[], equippedBySlot:{}, activeQuestIds:[],
//   standingTier, craftedItemIds:[] }

import fs from "node:fs";

export const POSITION_TOLERANCE_M = 2;

const asSet = (a) => new Set(Array.isArray(a) ? a.filter((v) => typeof v === "string") : []);
const setDiff = (a, b) => [...a].filter((v) => !b.has(v)).sort();

export function diffSnapshots(before, after) {
  const diffs = [];
  if (!before || !after) return ["missing snapshot (before and after are both required)"];

  if (before.worldId !== after.worldId) {
    diffs.push(`world: ${before.worldId ?? "?"} -> ${after.worldId ?? "?"}`);
  }
  const p = before.position, q = after.position;
  if (!p || !q || ![p.x, p.y, p.z, q.x, q.y, q.z].every(Number.isFinite)) {
    diffs.push("position: missing or non-finite on one side");
  } else {
    const d = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    if (d > POSITION_TOLERANCE_M) {
      diffs.push(`position: moved ${d.toFixed(2)}m (> ${POSITION_TOLERANCE_M}m tolerance)`);
    }
  }

  const bw = before.wallet ?? {}, aw = after.wallet ?? {};
  if (bw.sparks !== aw.sparks || bw.concordiaCredits !== aw.concordiaCredits) {
    diffs.push(`wallet: sparks ${bw.sparks}->${aw.sparks}, credits ${bw.concordiaCredits}->${aw.concordiaCredits}`);
  }

  for (const [name, key] of [
    ["inventory", "inventoryItemIds"],
    ["quests", "activeQuestIds"],
  ]) {
    const b = asSet(before[key]), a = asSet(after[key]);
    const lost = setDiff(b, a), gained = setDiff(a, b);
    if (lost.length || gained.length) {
      diffs.push(`${name}: lost [${lost.join(", ")}] gained [${gained.join(", ")}]`);
    }
  }

  // PlayMode snapshots carry `equipped` (JsonUtility has no dict);
  // server snapshots carry equippedBySlot. Normalize both.
  const equipOf = (snap) => snap.equippedBySlot
    ?? (snap.equipped ? { weapon: snap.equipped } : {});
  const be = equipOf(before), ae = equipOf(after);
  const slots = new Set([...Object.keys(be), ...Object.keys(ae)]);
  for (const slot of [...slots].sort()) {
    if (be[slot] !== ae[slot]) diffs.push(`equipped.${slot}: ${be[slot] ?? "-"} -> ${ae[slot] ?? "-"}`);
  }

  if ((before.standingTier ?? null) !== (after.standingTier ?? null)) {
    diffs.push(`standing: ${before.standingTier ?? "?"} -> ${after.standingTier ?? "?"}`);
  }

  // Crafted items must survive inside the inventory on both sides.
  const bInv = asSet(before.inventoryItemIds), aInv = asSet(after.inventoryItemIds);
  for (const id of asSet(before.craftedItemIds)) {
    if (!bInv.has(id)) diffs.push(`crafted: ${id} claimed crafted but absent from before inventory`);
    if (!aInv.has(id)) diffs.push(`crafted: ${id} lost across round-trip`);
  }
  return diffs;
}

/** Fetch the server-owned sections as a snapshot (needs a bearer). */
export async function fetchServerSnapshot(base, { token, worldId, userId, fetchImpl = fetch } = {}) {
  const headers = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const get = async (path) => {
    const res = await fetchImpl(new URL(path, base), { headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok === false) {
      throw new Error(`${path} -> ${res.status} ${body?.reason ?? body?.error ?? ""}`.trim());
    }
    return body;
  };
  const balances = await get("/api/world/balances");
  const inventory = await get(`/api/world/sim/inventory/${encodeURIComponent(userId)}`);
  const quests = await get(`/api/worlds/${encodeURIComponent(worldId)}/quests/active`);
  const standing = await get(`/api/worlds/${encodeURIComponent(worldId)}/reputation`);
  return {
    label: "server-fetch",
    worldId,
    position: null, // anchor is WS-only (player:state); position diffs file-to-file
    wallet: { sparks: balances.sparks, concordiaCredits: balances.concordiaCredits },
    inventoryItemIds: (inventory.inventory?.items ?? []).map((i) => i.id).filter(Boolean),
    equippedBySlot: inventory.inventory?.equipped ?? {},
    activeQuestIds: (quests.quests ?? []).map((q) => q.id).filter(Boolean),
    standingTier: standing.tier ?? null,
    craftedItemIds: [],
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") args.check = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const read = (path) => JSON.parse(fs.readFileSync(path, "utf8"));

  if (args.before && args.after) {
    const before = read(args.before);
    const after = read(args.after);
    let diffs = diffSnapshots(before, after);
    if (args.base && args.check) {
      const server = await fetchServerSnapshot(args.base, {
        token: process.env.CONCORDIA_ROUNDTRIP_TOKEN,
        worldId: args.world ?? after.worldId,
        userId: args.user,
      });
      // Position is file-to-file; server snapshot carries none.
      const afterVsServer = { ...after, position: before.position };
      diffs = diffs.concat(
        diffSnapshots(server, afterVsServer).map((d) => `after-vs-server ${d}`));
    }
    if (diffs.length) {
      console.error(`round-trip diff NOT empty (${diffs.length}):`);
      for (const d of diffs) console.error(`  - ${d}`);
      process.exit(1);
    }
    console.log("round-trip diff empty: position ±2m, inventory, equipment, quests, wallet, standing, crafted all match");
    return;
  }

  if (args.base && args.check) {
    // Reachability smoke only — named, never dressed as proof.
    const snap = await fetchServerSnapshot(args.base, {
      token: process.env.CONCORDIA_ROUNDTRIP_TOKEN,
      worldId: args.world ?? "concordia-hub",
      userId: args.user,
    });
    console.log("round-trip check: server sections reachable "
      + `(items=${snap.inventoryItemIds.length} quests=${snap.activeQuestIds.length} `
      + `standing=${snap.standingTier ?? "unknown"}). `
      + "No before/after snapshots supplied: this is a smoke check, NOT round-trip proof.");
    return;
  }

  console.error("usage: concordia-roundtrip-diff.mjs --before before.json --after after.json "
    + "[--base URL --check --world W --user U]");
  process.exit(2);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(`round-trip diff failed: ${e.message}`); process.exit(2); });
}

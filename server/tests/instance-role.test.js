// A secondary server copy (NODE_APP_INSTANCE != 0) on the same database serves
// requests only: no heartbeat, and none of the background jobs that would redo
// the primary's work on shared data. Before this, a second copy re-ran the full
// embedding backfill, retro-tagging and a backup of the same database.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isPrimaryInstance, skipOnSecondary, skippedBackgroundJobs, _resetSkippedForTest } from "../lib/instance-role.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = fs.readFileSync(path.join(here, "..", "server.js"), "utf8");
const EXT = fs.readFileSync(path.join(here, "..", "lib", "startup-extensions.js"), "utf8");

beforeEach(() => _resetSkippedForTest());

test("unset, empty and 0 are the primary; anything else is a secondary copy", () => {
  assert.equal(isPrimaryInstance({}), true);
  assert.equal(isPrimaryInstance({ NODE_APP_INSTANCE: "" }), true);
  assert.equal(isPrimaryInstance({ NODE_APP_INSTANCE: "0" }), true);
  assert.equal(isPrimaryInstance({ NODE_APP_INSTANCE: "1" }), false);
  assert.equal(isPrimaryInstance({ NODE_APP_INSTANCE: "2" }), false);
});

test("the primary never skips and logs nothing", () => {
  const logs = [];
  assert.equal(skipOnSecondary("retro_tag", (...a) => logs.push(a), {}), false);
  assert.equal(skipOnSecondary("retro_tag", (...a) => logs.push(a), { NODE_APP_INSTANCE: "0" }), false);
  assert.deepEqual(logs, []);
  assert.deepEqual(skippedBackgroundJobs(), []);
});

test("a secondary skips, and logs each job once", () => {
  const logs = [];
  const env = { NODE_APP_INSTANCE: "1" };
  assert.equal(skipOnSecondary("retro_tag", (...a) => logs.push(a), env), true);
  assert.equal(skipOnSecondary("retro_tag", (...a) => logs.push(a), env), true);
  assert.equal(skipOnSecondary("db_backup", (...a) => logs.push(a), env), true);
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[0], ["info", "background_job_skipped_secondary", { job: "retro_tag", nodeAppInstance: "1" }]);
  assert.deepEqual(skippedBackgroundJobs(), ["db_backup", "retro_tag"]);
});

test("a throwing logger never breaks the skip", () => {
  assert.equal(skipOnSecondary("x", () => { throw new Error("log down"); }, { NODE_APP_INSTANCE: "1" }), true);
});

test("the heartbeat guard and the job guard share one definition", () => {
  assert.match(SERVER, /const IS_HEARTBEAT_NODE = isPrimaryInstance\(\);/);
});

test("every shared-data background job in server.js is gated", () => {
  for (const job of [
    "semantic_backfill", "archive_embed_backfill", "e5_embed_backfill", "retro_tag", "db_backup", "auto_backup",
    "sqlite_stats_refresh", "dtu_operations_log_prune", "artifact_gc", "photo_gc", "hlm_pass",
    "ghost_fleet_secondary_heartbeat", "minor_agent_scheduler", "weekly_council", "npc_simulators", "world_cycles",
    "chicken3_cron", "auto_promotion",
  ]) assert.ok(SERVER.includes(`skipOnSecondary("${job}"`), `server.js gates ${job}`);
  assert.ok(EXT.includes('skipOnSecondary("feed_manager"'), "feed ingest is gated");
  const m = /const _PRIMARY_ONLY_INTERVALS = new Set\(\[([^\]]+)\]\)/.exec(SERVER);
  assert.ok(m, "throttledInterval has a primary-only list");
  for (const name of ["attachment_cleanup", "reminder_cleanup", "analytics_snapshots", "global_marketplace_heartbeat", "integrity_check", "lens_sync", "initiative_proactive_tick"]) {
    assert.ok(m[1].includes(`"${name}"`), `${name} is primary-only`);
    assert.ok(SERVER.includes(`"${name}")`), `${name} is still a throttledInterval name in server.js`);
  }
});

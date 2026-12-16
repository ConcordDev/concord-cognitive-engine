// NT-sessions-export_nothing-136 pin: the shared Export read answered
// nothing-to-export while two sessions were visible (B2 live walk,
// 2026-12-08 17:21–17:27 EST) — sessions live in the `lens_sessions`
// table, which no export leg reached. The cure registers a lens export
// provider for 'sessions'. The provider's live behaviour was also
// exercised end to end in the stub-db harness (harness.mjs): 2 caller
// sessions returned, the other user's excluded, JSON serialises.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sessions = readFileSync(
  path.join(root, "server/domains/sessions.js"),
  "utf8",
);

function providerBody() {
  const start = sessions.indexOf('registerLensExportProvider("sessions"');
  assert.notEqual(start, -1, "no sessions export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next top-level registration after it.
  const end = sessions.indexOf('register("sessions", "start"', start);
  assert.notEqual(end, -1);
  return sessions.slice(start, end);
}

test("a sessions export provider is registered", () => {
  assert.match(sessions, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(sessions, /registerLensExportProvider\("sessions", \(ctx\) => \{/);
});

test("the provider reads the caller's own sessions from lens_sessions", () => {
  const body = providerBody();
  assert.match(body, /const db = ctx\?\.db;/);
  assert.match(body, /const userId = ctx\?\.actor\?\.userId \|\| ctx\?\.actor\?\.id \|\| null;/);
  assert.match(body, /SELECT id, lens_id, title, status, current_step, step_count, created_at, updated_at, closed_at FROM lens_sessions WHERE user_id = \? ORDER BY updated_at DESC LIMIT 100/);
});

test("the provider returns nothing without a db or a caller", () => {
  const body = providerBody();
  assert.match(body, /if \(!db \|\| !userId\) return \[\];/);
});

test("rows carry the session shape from list_mine", () => {
  const body = providerBody();
  assert.match(body, /type: "session"/);
  assert.match(body, /title: r\.title \|\| r\.lens_id \|\| "Untitled session"/);
  assert.match(body, /data: \{/);
  assert.match(body, /lensId: r\.lens_id,/);
  assert.match(body, /status: r\.status,/);
});

test("unix-second timestamps convert to ISO", () => {
  const body = providerBody();
  assert.match(body, /new Date\(r\.created_at \* 1000\)\.toISOString\(\)/);
  assert.match(body, /new Date\(r\.updated_at \* 1000\)\.toISOString\(\)/);
});

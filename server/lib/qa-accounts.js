// server/lib/qa-accounts.js
//
// Accounts the team uses to verify the live site. What they publish is real
// data in the store (nothing here deletes or rewrites it), but it is test
// data, so it is left out of PUBLIC DISCOVERY: lists strangers browse, such
// as "New on Concord" and catalog search. The account itself still sees its
// own work, and a direct link still opens it.
//
// The list is committed (server/config/qa-accounts.json) so who is excluded
// is reviewable in a diff, never inferred from a name pattern. Match is by
// exact username, case-insensitive.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const QA_ACCOUNTS_PATH = path.join(here, "..", "config", "qa-accounts.json");

/** Lower-cased username set from the parsed qa-accounts.json list. */
export function toQaUsernameSet(list) {
  if (!Array.isArray(list)) return new Set();
  return new Set(list.map((e) => String(e?.username || "").trim().toLowerCase()).filter(Boolean));
}

// The list is read once, when this module is imported at boot, so no request
// ever waits on the disk for it. A missing or malformed file means no QA
// accounts, the same as an empty list.
let _bootList = [];
try {
  _bootList = createRequire(import.meta.url)(QA_ACCOUNTS_PATH);
} catch {
  _bootList = [];
}
const QA_USERNAMES = toQaUsernameSet(_bootList);

/** True when `username` is a committed QA account. */
export function isQaUsername(username, names = null) {
  if (!username) return false;
  const set = names || QA_USERNAMES;
  return set.has(String(username).trim().toLowerCase());
}

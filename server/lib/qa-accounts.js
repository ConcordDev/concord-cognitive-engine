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

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const QA_ACCOUNTS_PATH = path.join(here, "..", "config", "qa-accounts.json");

export function loadQaUsernames(file = QA_ACCOUNTS_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((e) => String(e?.username || "").trim().toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

let _cache = null;
/** True when `username` is a committed QA account. */
export function isQaUsername(username, names = null) {
  if (!username) return false;
  const set = names || (_cache ??= loadQaUsernames());
  return set.has(String(username).trim().toLowerCase());
}

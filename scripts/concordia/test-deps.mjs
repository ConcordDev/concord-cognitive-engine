// Portable dependency resolution for Concordia script pins: resolve server
// packages through server/package.json (createRequire), never by hardcoding
// a node_modules path. Works in a full checkout after `cd server && npm i`;
// in a sparse worktree without deps it fails with the package name, honestly.
import { createRequire } from "node:module";
const serverRequire = createRequire(new URL("../../server/package.json", import.meta.url));
export function serverDep(name) { return serverRequire(name); }
export const Database = serverDep("better-sqlite3");

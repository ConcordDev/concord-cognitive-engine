// FIX-forum-001 pin: "Post topic" must be disabled until the required
// fields are filled, and the character limits must be visible pre-click.
// Review 3's SPLIT (live 7b05948273) found the button enabled with every
// field empty and no limit/counter shown; the server caps title at 200
// and body at 8000 (fmClean in server/domains/forum.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/forum/FmTopicsPanel.tsx"),
  "utf8",
);

test("Post topic is disabled until title and body are filled", () => {
  assert.match(panel, /disabled=\{!form\.title\.trim\(\) \|\| !draft\.body\.trim\(\)\}/);
});

test("title and body limits match the server caps and show counters", () => {
  assert.match(panel, /TOPIC_TITLE_MAX = 200/);
  assert.match(panel, /TOPIC_BODY_MAX = 8000/);
  assert.match(panel, /maxLength=\{TOPIC_TITLE_MAX\}/);
  assert.match(panel, /\{form\.title\.length\}\/\{TOPIC_TITLE_MAX\}/);
  assert.match(panel, /\{draft\.body\.length\}\/\{TOPIC_BODY_MAX\}/);
});

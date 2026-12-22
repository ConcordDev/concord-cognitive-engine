// FIX-trades-009 pin: the keyboard/Enter path must surface the same
// 'A job needs a name.' validation as the mouse path, with the dialog
// staying open, instead of closing silently. Review 3's SPLIT (live
// GB-1842) found the mouse path shows the error under the Title field
// while the keyboard path closed the dialog with no error and no job
// created. Root cause: the editor modal's BACKDROP was a role="button"
// tab stop (the FIRST tab stop in the dialog) whose Enter/Space keydown
// fired its click handler, setEditorOpen(false), bypassing handleSave's
// validation entirely. The panel carried the same pointless tab stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(
    root,
    "concord-frontend/components/trades/ProjectDeskPanel.tsx",
  ),
  "utf8",
);

test("the editor backdrop is not a keyboard-activatable close control", () => {
  assert.doesNotMatch(
    panel,
    /modalBackdrop\} onClick=\{[^}]*\} role="button" tabIndex=\{0\} onKeyDown=\{activateOnEnterOrSpace\}/,
  );
  assert.match(
    panel,
    /<div className=\{ds\.modalBackdrop\} onClick=\{\(\) => setEditorOpen\(false\)\}>/,
  );
});

test("the editor panel is not a keyboard-activatable tab stop", () => {
  assert.doesNotMatch(
    panel,
    /modalPanel, 'max-w-2xl max-h-\[85vh\] overflow-y-auto'\)\} onClick=\{e => e\.stopPropagation\(\)\} role="button" tabIndex=\{0\} onKeyDown=\{activateOnEnterOrSpace\}/,
  );
  assert.match(
    panel,
    /modalPanel, 'max-w-2xl max-h-\[85vh\] overflow-y-auto'\)\} onClick=\{e => e\.stopPropagation\(\)\}>/,
  );
});

test("handleSave still validates the blank name and keeps the dialog open", () => {
  assert.match(panel, /if \(!formName\.trim\(\)\) \{/);
  assert.match(panel, /setSaveError\('A job needs a name\.'\);/);
  assert.match(panel, /<button onClick=\{handleSave\} className=\{ds\.btnPrimary\}>/);
});

test("mouse backdrop click-to-close is preserved", () => {
  assert.match(
    panel,
    /<div className=\{ds\.modalBackdrop\} onClick=\{\(\) => setEditorOpen\(false\)\}>/,
  );
});

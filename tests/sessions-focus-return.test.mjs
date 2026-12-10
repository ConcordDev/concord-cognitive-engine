// FIX-sessions-002 pin: closing the Share & Publish dialog did not return
// focus to its opener (Review 3 SPLIT, dossier 6456, live 95687a6b, run
// 2026-12-07 02:05–02:09 ET). Escape closed the dialog but focus stayed
// trapped inside it, then fell to <body>; the Close button did the same.
// Cause: the Share trigger never registered itself with the shared layer
// (rememberOverlayOpener is called only by LensToolbar's tools menu and
// GameApp), so restoreOpenerFocus() was a no-op — and the shared layer's
// one-frame restore runs while this dialog is still animating out under
// AnimatePresence, so its guard still sees focus inside the dialog. The
// cure registers the trigger on open and returns focus to it directly on
// every close path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publisher = readFileSync(
  path.join(root, "concord-frontend/components/lens/ContentPublisher.tsx"),
  "utf8",
);

test("the Share trigger registers itself as the overlay opener when opening", () => {
  assert.match(publisher, /import \{ rememberOverlayOpener \} from '@\/lib\/a11y\/overlay-keyboard';/);
  assert.match(publisher, /rememberOverlayOpener\(e\.currentTarget\);/);
});

test("closing returns focus to the trigger on every close path", () => {
  const start = publisher.indexOf("const closeDialog = useCallback(() => {");
  assert.notEqual(start, -1);
  const end = publisher.indexOf("}, []);", start);
  const body = publisher.slice(start, end);
  assert.match(body, /setOpen\(false\);/);
  assert.match(body, /triggerRef\.current\?\.focus\(\);/);
  assert.match(publisher, /<div className="fixed inset-0 z-50 bg-black\/40" onClick=\{closeDialog\}/);
  assert.match(publisher, /<button onClick=\{closeDialog\} className="text-gray-400 hover:text-white p-1" aria-label="Close">/);
});

test("the trigger carries a ref so the opener element is captured", () => {
  assert.match(publisher, /const triggerRef = useRef<HTMLButtonElement \| null>\(null\);/);
  assert.match(publisher, /<button\s*\n?\s*ref=\{triggerRef\}\s*\n?\s*onClick=\{handleTriggerClick\}/);
});

test("the Escape path through the shared layer is intact", () => {
  assert.match(publisher, /role="dialog"/);
  assert.match(publisher, /aria-modal="true"/);
  assert.match(publisher, /aria-label="Close"/);
});

test("the publish paths are untouched", () => {
  assert.match(publisher, /const handlePostToFeed = useCallback/);
  assert.match(publisher, /const handleCrossPost = useCallback/);
  assert.match(publisher, /const handleMarketplace = useCallback/);
  assert.match(publisher, /const handleExternal = useCallback/);
});

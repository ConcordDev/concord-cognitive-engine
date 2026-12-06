// FIX-calendar-012 pin: the New event (Schedule Event) modal must trap
// Tab focus inside itself. Review 3's proof (live 47484886bd) found
// forward Tab leaking after Cancel to the background Terms of Service
// link and Shift+Tab from Close leaking backward to the background
// Event trigger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workbench = readFileSync(
  path.join(REPO, "concord-frontend/components/calendar/CalendarGridWorkbench.tsx"),
  "utf8",
);

test("create modal is a labelled modal dialog with a ref", () => {
  assert.match(workbench, /const createModalRef = useRef<HTMLDivElement>\(null\)/);
  assert.match(workbench, /ref=\{createModalRef\}[\s\S]*role="dialog"[\s\S]*aria-modal="true"[\s\S]*aria-label="Schedule Event"/);
});

test("create modal wraps Tab and Shift+Tab at its boundaries", () => {
  assert.match(workbench, /if \(e\.key !== 'Tab'\) return;/);
  assert.match(workbench, /root\.querySelectorAll<HTMLElement>\(/);
  assert.match(workbench, /button:not\(\[disabled\]\), \[href\], input:not\(\[disabled\]\), select:not\(\[disabled\]\), textarea:not\(\[disabled\]\), \[tabindex\]:not\(\[tabindex="-1"\]\)/);
  assert.match(workbench, /if \(e\.shiftKey && document\.activeElement === first\) \{[\s\S]*e\.preventDefault\(\);[\s\S]*last\.focus\(\);/);
  assert.match(workbench, /else if \(!e\.shiftKey && document\.activeElement === last\) \{[\s\S]*e\.preventDefault\(\);[\s\S]*first\.focus\(\);/);
});

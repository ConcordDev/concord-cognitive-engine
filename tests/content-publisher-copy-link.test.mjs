// paper-010 pin: in the shared ContentPublisher, Post to Feed works
// but Copy Link does not verify (Review 3 SPLIT, dossier 6437,
// 2026-12-06) — clicked in both methods, no copied confirmation, no
// link text, href, or path shape observable. The cause: handleExternal
// ('link') awaited navigator.clipboard.writeText and, on failure, the
// catch was a silent no-op; and the sheet never displayed the URL, so
// even on success the user could not see what was copied. The cure
// surfaces the outcome in words with the URL: a persistent 'Copied'
// naming the link on success, and on clipboard failure the failure
// plus the URL as selectable text. The live behaviour (click Copy Link
// with the clipboard mocked to reject, and with it resolving) is
// Review 3's re-walk, beside content-publisher-feed.test.tsx.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = readFileSync(
  path.join(root, "concord-frontend/components/lens/ContentPublisher.tsx"),
  "utf8",
);

function linkHandler() {
  const start = pub.indexOf("if (platform === 'link') {");
  assert.notEqual(start, -1, "no Copy Link handler");
  const end = pub.indexOf("if (platform === 'x') {", start);
  assert.notEqual(end, -1);
  return pub.slice(start, end);
}

test("the Copy Link handler records its outcome instead of swallowing failure", () => {
  const h = linkHandler();
  assert.doesNotMatch(h, /catch \{ \/\* no-op \*\/ \}/);
  assert.match(h, /setLinkCopy\('copied'\);/);
  assert.match(h, /setLinkCopy\('failed'\);/);
});

test("success shows a persistent Copied confirmation naming the URL", () => {
  assert.match(pub, /const \[linkCopy, setLinkCopy\] = useState<'copied' \| 'failed' \| null>\(null\);/);
  assert.match(pub, /\{linkCopy === 'copied' && \(/);
  assert.match(pub, /role="status"/);
  assert.match(pub, /Copied: <span className="select-all break-all">\{shareUrl\}<\/span>/);
});

test("clipboard failure shows the failure and the URL as selectable text", () => {
  assert.match(pub, /\{linkCopy === 'failed' && \(/);
  assert.match(pub, /role="alert"/);
  assert.match(pub, /Could not copy automatically — copy the link below:/);
  assert.match(pub, /<p className="select-all break-all text-rose-100">\{shareUrl\}<\/p>/);
});

test("the outcome clears when the sheet reopens", () => {
  const resetStart = pub.indexOf("const reset = useCallback");
  assert.notEqual(resetStart, -1, "no reset");
  const resetEnd = pub.indexOf("}, []);", resetStart);
  const reset = pub.slice(resetStart, resetEnd);
  assert.match(reset, /setLinkCopy\(null\);/);
});

test("Post to Feed and the X/LinkedIn openers are untouched", () => {
  assert.match(pub, /const handlePostToFeed = useCallback/);
  assert.match(pub, /window\.open\(`https:\/\/twitter\.com\/intent\/tweet/);
  assert.match(pub, /window\.open\(`https:\/\/www\.linkedin\.com\/sharing\/share-offsite/);
  // The Instagram caption copy keeps its own shape — out of scope here.
  assert.match(pub, /if \(platform === 'instagram'\) \{/);
});

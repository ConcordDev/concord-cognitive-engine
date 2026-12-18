/**
 * Test and fixture content stays out of the public discovery surfaces
 * (For You, Explore, Trending, the logged-out fallback). Dossier step 2,
 * FIX-feed-007, B4.
 *
 * Two signals, both honest:
 *  - an author flagged as a test account (profile.isTestAccount, set by an
 *    admin through POST /api/social/admin/test-account);
 *  - text that is plainly a builder or QA marker ("PR4 … publish test",
 *    "B4P7 training-room probe") or raw markup typed into a post.
 * A post that merely says "test" in passing is not filtered: the pattern
 * needs a build/ticket tag next to the word.
 */
const MARKER = [
  /\b(?:PR|B)\d+[A-Z]?\d*\b[^\n]{0,60}\b(?:publish )?(?:test|probe|fixture)\b/i,
  /\b(?:test|probe|fixture)\b[^\n]{0,40}\b(?:PR|B)\d+[A-Z]?\d*\b/i,
  /^\s*<script\b/i,
  /^\s*TEST\b.{0,80}\((?:walk|qa|builder)/i,
];

export function isFixtureText(text) {
  const s = String(text || "");
  return MARKER.some((re) => re.test(s));
}

export function isTestAccount(social, userId) {
  if (!userId) return false;
  return social?.profiles?.get?.(userId)?.isTestAccount === true;
}

export function isFixturePost(social, post) {
  if (!post) return false;
  if (isTestAccount(social, post.userId)) return true;
  return isFixtureText(post.content) || isFixtureText(post.title);
}

export function setTestAccount(social, userId, flag) {
  const profile = social?.profiles?.get?.(userId);
  if (!profile) return { ok: false, status: 404, error: "no such profile" };
  profile.isTestAccount = flag === true;
  return { ok: true, userId, isTestAccount: profile.isTestAccount };
}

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
  /<script\b/i,
  /^\s*TEST\b.{0,80}\((?:walk|qa|builder)/i,
  // Builder and pair-session probes seen on the Dec 25 walk:
  // "builder02 export probe", "(Pair5 probe, will delete)", "…-UNIQUE-STRING-1030".
  /\bbuilder\d+\b[^\n]{0,60}\b(?:test|probe|fixture)\b/i,
  /\b(?:probe|test)\b[^\n]{0,40}\bwill delete\b/i,
  /\bUNIQUE-STRING\b/i,
];

// Handles of QA and builder accounts ("Tester", "builder02", "zukotest3").
// An admin can still flag any other account with the test-account switch.
const FIXTURE_HANDLE = /^(?:builder\d+|tester\d*|zukotest\w*|qa[-_]?(?:user|test|bot)\w*|test[-_]?user\d*)$/i;

export function isFixtureHandle(name) {
  return FIXTURE_HANDLE.test(String(name || "").trim());
}

export function isFixtureText(text) {
  const s = String(text || "");
  return MARKER.some((re) => re.test(s));
}

export function isTestAccount(social, userId, username) {
  if (!userId) return false;
  const profile = social?.profiles?.get?.(userId);
  if (profile?.isTestAccount === true) return true;
  return isFixtureHandle(username) || isFixtureHandle(profile?.username) || isFixtureHandle(profile?.displayName);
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

// Trending and topic lists from GitHub are shown on the front of Code,
// Telecom, Robotics and Integrations to every member, with "Open" buttons.
// GitHub's own ranking let through an adult image generator with a promo
// link and a tool that signs delisted iOS apps with FairPlay credentials.
// This drops repositories whose name, description or topics are about adult
// content, DRM or licence circumvention, piracy, or malware. It's a block
// list, so it will miss some and should stay narrow enough not to hide
// ordinary projects.

const PATTERNS = [
  // Adult content
  /\b(?:nsfw|porn\w*|hentai|xxx|nud(?:e|es|ity)|onlyfans|erotic\w*|sexual(?:ly)?\s+explicit)\b/i,
  /\bfor\s+adults\b|\badults?\s+only\b|\(\s*18\s*\+\s*\)|\b18\+\s*only\b|\bundress\w*\b|\bdeep\s?nude\b/i,
  // DRM, licence and copy-protection circumvention, piracy
  /\bfairplay\b|\bdrm[-\s]*(?:free|bypass|remov\w*|strip\w*|crack\w*|circumvent\w*|decrypt\w*)\b|\b(?:bypass|remov\w*|strip\w*|circumvent\w*|crack\w*|decrypt\w*)\s+(?:the\s+)?drm\b/i,
  /\b(?:keygen|warez|cracked\s+(?:apps?|software|games?)|license\s+(?:crack|bypass)|activation\s+(?:crack|bypass)|piracy|pirated)\b/i,
  // Malware and abuse tooling
  /\b(?:info[-\s]?stealer|token\s+(?:stealer|grabber)|password\s+stealer|keylogger|ransomware|botnet|ddos(?:\s+tool)?|rat\s+(?:builder|client))\b/i,
];

function haystack(r) {
  const topics = Array.isArray(r?.topics) ? r.topics.join(" ") : "";
  return [r?.full_name, r?.description, topics].filter(Boolean).join(" ").replace(/[-_]/g, " ");
}

/** True when a repository should not be shown in a public list. */
export function isBlockedRepo(r) {
  const text = haystack(r);
  return PATTERNS.some((re) => re.test(text));
}

/** The list without blocked repositories; `hidden` is how many were dropped. */
export function filterPublicRepos(items) {
  const list = Array.isArray(items) ? items : [];
  const kept = list.filter((r) => !isBlockedRepo(r));
  return { items: kept, hidden: list.length - kept.length };
}

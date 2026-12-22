/** Real platform names for the Threads room (dossier S13): never the lowercase ids. */
export const PLATFORM_LABEL: Record<string, string> = {
  x: 'X',
  threads: 'Threads',
  linkedin: 'LinkedIn',
  bluesky: 'Bluesky',
  mastodon: 'Mastodon',
};

export const platformLabel = (id: string): string => PLATFORM_LABEL[id] || id;

/** Characters per post, matching server/domains/thread.js. */
export const platformLimit = (id: string): number =>
  id === 'linkedin' ? 2800 : id === 'mastodon' ? 480 : id === 'bluesky' ? 300 : 270;

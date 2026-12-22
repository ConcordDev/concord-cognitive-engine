export type SocialPlaceId = 'home' | 'explore' | 'communities' | 'threads' | 'inbox' | 'you';

const VIEW_ALIASES: Record<string, SocialPlaceId> = {
  home: 'home',
  feed: 'home',
  following: 'home',
  explore: 'explore',
  discover: 'explore',
  reels: 'explore',
  clips: 'explore',
  spaces: 'explore',
  rooms: 'explore',
  communities: 'communities',
  community: 'communities',
  forum: 'communities',
  groups: 'communities',
  threads: 'threads',
  thread: 'threads',
  inbox: 'inbox',
  notifications: 'inbox',
  messages: 'inbox',
  you: 'you',
  saved: 'you',
  analytics: 'you',
  moderation: 'you',
};

export function parseSocialPlace(raw: string | null | undefined): SocialPlaceId {
  if (!raw) return 'home';
  return VIEW_ALIASES[String(raw).toLowerCase()] || 'home';
}

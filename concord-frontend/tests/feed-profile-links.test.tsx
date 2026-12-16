/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-feed-profile-links (office seating, B5's line) — the feed's
 * profile links did not resolve to their profiles. Verified live as
 * builder06: a post's author name was a span dressed as a link
 * (hover:underline, cursor-pointer) with no handler — clicking it did
 * nothing; the People rows in search and the discovery rail routed
 * their "navigate to user" back into the search box; and the feed
 * page's profile view could only ever render the signed-in user, so
 * there was nowhere for a profile link to land. The profile endpoint
 * itself answers fine keyed by user id (/api/social/profile/<id>).
 * Cure: the feed page holds a selected profile id and passes a real
 * navigation callback down; the author name/avatar are buttons wired
 * to it; search + discovery route through it; search passes the
 * person's id (the profile key) rather than the username; and the
 * profile panel takes the VIEWER's id as currentUserId (UserProfile
 * derives isOwnProfile and the follow actor from it). On pristine
 * main none of this wiring exists and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const page = read('app/lenses/feed/page.tsx');
const timeline = read('components/feed/FeedTimelinePanel.tsx');
const profilePanel = read('components/feed/FeedProfilePanel.tsx');
const searchResults = read('components/feed/FeedSearchResults.tsx');

describe('FIX-feed-profile-links — feed profile links resolve to profiles', () => {
  it('the feed page holds a selected profile and a navigation callback', () => {
    expect(page).toContain('const [profileUserId, setProfileUserId] = useState<string | null>(null);');
    expect(page).toContain('const navigateToUser = useCallback((uid: string) => {');
    expect(page).toContain("setView('profile');");
  });

  it('the profile view renders the selected user, with the viewer as currentUserId', () => {
    expect(page).toContain('userId={profileUserId ?? user?.id ?? null}');
    expect(page).toContain('currentUserId={user?.id ?? null}');
    expect(page).toContain('onNavigateToUser={navigateToUser}');
    expect(page).not.toContain('onNavigateToUser={() => setView(\'trending\')}');
  });

  it('the timeline receives the callback and its author name is a wired button', () => {
    expect(timeline).toContain('onNavigateToUser?: (uid: string) => void;');
    expect(timeline).toContain('onClick={() => onNavigateToUser?.(post.author.id)}');
    expect(timeline).not.toContain('<span className="font-bold text-white hover:underline cursor-pointer truncate">');
  });

  it('search results and discovery route to profiles instead of looping into search', () => {
    expect(timeline).toContain('onNavigateToUser={(uid) => (onNavigateToUser ? onNavigateToUser(uid) : setSearchQuery(uid))}');
    expect(searchResults).toContain('onNavigateToUser?.(person.id || person.username)');
    expect(searchResults).not.toContain('person.username || person.id');
  });

  it('the profile panel passes the viewer id through, not the profile owner id', () => {
    expect(profilePanel).toContain('currentUserId={currentUserId ?? id}');
    expect(profilePanel).not.toContain('currentUserId={id}');
  });
});

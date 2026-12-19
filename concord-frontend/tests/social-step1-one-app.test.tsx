// Dossier step 1 (FIX-social-019, B3): Feed, Forum and Thread are rooms of Social.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseSocialPlace } from '@/lib/social-places';
import { LENS_STATUS_MAP } from '@/lib/lenses/lens-status';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('Social is one app', () => {
  it('the old lenses redirect to the matching Social room', () => {
    expect(read('app/lenses/feed/page.tsx')).toContain("redirect('/lenses/social')");
    expect(read('app/lenses/forum/page.tsx')).toContain("redirect('/lenses/social?view=communities')");
    expect(read('app/lenses/thread/page.tsx')).toContain("redirect('/lenses/social?view=threads')");
  });
  it('places resolve for the new rooms and their old names', () => {
    expect(parseSocialPlace('communities')).toBe('communities');
    expect(parseSocialPlace('forum')).toBe('communities');
    expect(parseSocialPlace('threads')).toBe('threads');
    expect(parseSocialPlace('thread')).toBe('threads');
  });
  it('the status map no longer says these merge into the whiteboard', () => {
    for (const id of ['feed', 'forum', 'thread']) expect(LENS_STATUS_MAP.find((e) => e.id === id)?.mergeTarget).toBe('social');
  });
  it('Social mounts one people search, not Find people next to the search box', () => {
    const page = read('app/lenses/social/page.tsx');
    expect(page).not.toContain('<FindPeople');
    expect(page).not.toContain('<PeopleToFollow');
    expect(page).not.toMatch(/whiteboard/i);
    expect(page.match(/<SocialLists/g)?.length).toBe(1);
  });
});

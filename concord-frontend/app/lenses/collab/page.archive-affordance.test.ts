/**
 * Collab archive affordance (FIX-collab-001 D2 remainder, Lead
 * determination form (a)) — the server half shipped with #2710: the
 * room-archive / room-unarchive lens actions are registered and
 * callable, room-list flags archived rooms, and every write verb
 * refuses an archived room. What the build lacked was the surface:
 * no archive control, no Archived view, no restore control anywhere
 * on the owner surface (Review 4's D2 absence record). This pin holds
 * the surface half: the Archived view exists, the list partitions on
 * the archived flag, and both controls call the shipped verbs.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const page = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');

describe('collab archive affordance', () => {
  it('the Archived view is one of the page views', () => {
    expect(page).toContain("['archived', 'Archived']");
    expect(page).toContain("useState<'rooms' | 'documents' | 'sessions' | 'archived'>('rooms')");
    expect(page).toContain('data-testid="cb-archived-view"');
  });

  it('the room list partitions on the archived flag', () => {
    expect(page).toContain('rooms.filter((room) => !room.archived)');
    expect(page).toContain('rooms.filter((room) => room.archived)');
    expect(page).toContain('{activeRooms.map((room) => (');
  });

  it('the archive control calls the shipped room-archive action', () => {
    expect(page).toContain("runCollab<{ archived?: string }>('room-archive', { id: selected.id }");
    expect(page).toContain('Archive room');
  });

  it('the restore control calls the shipped room-unarchive action', () => {
    expect(page).toContain("runCollab<{ unarchived?: string }>('room-unarchive', { id: room.id }");
    expect(page).toContain('Restore room');
  });
});

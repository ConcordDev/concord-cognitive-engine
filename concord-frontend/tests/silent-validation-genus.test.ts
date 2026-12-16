/**
 * silent-validation-genus.test.ts — CB-0463 guard (B6).
 *
 * The platform contract: server.js INPUT_LIMITS rejects title/name fields
 * over 200 chars at the API (HTTP 400, console-only). Each pin holds a
 * surface to validating at the field against the tightest limit that
 * governs it, with feedback a user can see.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const FE = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(FE, rel), 'utf8');

describe('CB-0463 silent-validation genus', () => {
  it('FIX-board-011: new-board name caps at the handler limit (120) with a counter', () => {
    // The new-board field moved into the Cork Wall's board rail.
    const src = read('components/board/wall/CorkWall.tsx');
    expect(src).toContain('maxLength={120}');
    expect(src).toContain('{newBoard.length}/120');
  });

  it('FIX-board-011: add-task title caps at the platform title limit (200) with a counter', () => {
    // The add-task field's cap was 240 while server.js INPUT_LIMITS rejects
    // title fields over 200, so an overlong title was silently truncated
    // and then rejected on submit with no visible feedback.
    const src = read('components/board/wall/WallBoard.tsx');
    expect(src).toContain('maxLength={200}');
    expect(src).toContain('{newTitle.length}/200');
  });

  it('FIX-events-011: event create name caps at the platform name limit (200)', () => {
    const src = read('components/events/EventOps.tsx');
    expect(src).toContain('value={newEvtName} maxLength={200}');
  });

  it('FIX-council-003: proposal title caps at the platform title limit (200) with a counter', () => {
    const src = read('components/council/CouncilChamber.tsx');
    expect(src).toContain('maxLength={200}');
    expect(src).toContain('{newProposal.title.length}/200');
  });

  it('FIX-art-001: artwork rename caps at the platform title limit (200)', () => {
    const src = read('components/art/ArtCanvas.tsx');
    expect(src).toContain('maxLength={200}');
  });

  it('FIX-foundry-003: world name caps at 200 and a blank name is refused in words', () => {
    const src = read('components/foundry/FoundryCanvas.tsx');
    expect(src).toContain('maxLength={200}');
    expect(src).toContain('Give the game a name first');
  });

  it('FIX-photos-007: a cleared album name explains the disabled Create', () => {
    const src = read('components/photos/darkroom/Library.tsx');
    expect(src).toContain('Name the album to create it.');
  });
});

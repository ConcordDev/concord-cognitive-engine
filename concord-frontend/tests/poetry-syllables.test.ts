// The editor's syllable count must match the server's craft check, or a line
// shows 7 in the editor while the check says 8.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countLineSyllables, countWordSyllables } from '@/lib/poetry/syllables';

describe('poetry syllables', () => {
  it('counts the walk line as 7 and the frog haiku as 5-7-5', () => {
    expect(countLineSyllables('the blade sings through the oak board')).toBe(7);
    expect(['an old silent pond', 'a frog jumps into the pond', 'splash! silence again'].map(countLineSyllables)).toEqual([5, 7, 5]);
    expect(['smile', 'table', 'wanted', 'pages', 'fire'].map(countWordSyllables)).toEqual([1, 2, 2, 2, 2]);
  });
  it('uses the same rules as the server', () => {
    const body = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').split('const EXCEPTIONS')[1].replace(/: (unknown|number|string)\b/g, '').replace(/\)!;/g, ');').replace(/\s+/g, '');
    expect(body('lib/poetry/syllables.ts')).toBe(body('../server/lib/syllables.js'));
  });
});

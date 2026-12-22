import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { luminance, teamColor } from '../shared/teamColor';
import { logoSources } from '../shared/game-parts';
import { SPORT_INFO } from '../sports/leagues';

const css = readFileSync(join(__dirname, '../shell/scoreboard.css'), 'utf8');
const rgb = (c: string) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g)!.map(Number));
const contrast = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const token = (name: string) => rgb(new RegExp(`${name}: (#[0-9a-f]{6})`).exec(css)![1]);

describe('team colours', () => {
  // The hardest cases: black, white, and the brightest and darkest real ones.
  const teams = ['000000', 'ffffff', 'fdb927', '69be28', '002b5c', '0c2340', 'c8102e', 'ff0000', '00ff00', '0606fa', 'ffb81c'];

  it.each(teams)('%s keeps the words on it readable', (hex) => {
    const over = (share: number) => rgb(teamColor(hex)!).map((c, i) => c * share + token('--lk-surface-raised')[i] * (1 - share));
    expect(contrast(token('--lk-text'), over(0.62))).toBeGreaterThanOrEqual(4.5); // a board row
    expect(contrast(rgb(/\.sb-head \.sb-muted \{ color: (#[0-9a-f]{6})/.exec(css)![1]), over(0.72))).toBeGreaterThanOrEqual(4.5); // a game page's small print
    expect(contrast(token('--lk-text'), rgb(teamColor(hex)!))).toBeGreaterThanOrEqual(3); // letters on a crest
  });

  it('a near-black team can still be told from the board', () => {
    expect(luminance(rgb(teamColor('000000')!))).toBeGreaterThan(luminance(token('--lk-surface-raised')) * 2);
  });

  it.each([null, undefined, '', 'red', '12345', 'ff00ff;}'])('ignores %s', (v) => expect(teamColor(v)).toBeUndefined());
});

describe('sport colours', () => {
  it.each(SPORT_INFO.map((s) => s.id))('%s has its own accent, readable as text and as a button', (id) => {
    const found = new RegExp(`\\[data-sport='${id}'\\] \\{ --lk-accent: (#[0-9a-f]{6})`).exec(css);
    expect(found, `${id} needs an accent in scoreboard.css`).toBeTruthy();
    const accent = rgb(found![1]);
    expect(contrast(accent, token('--lk-surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, token('--lk-surface-raised'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, token('--lk-on-accent'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('logos', () => {
  it('asks for the one drawn for dark backgrounds, then the usual one, both small', () => {
    expect(logoSources('https://a.espncdn.com/i/teamlogos/nba/500/scoreboard/ny.png', 24)).toEqual([
      'https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500-dark/scoreboard/ny.png&w=48&h=48',
      'https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/scoreboard/ny.png&w=48&h=48',
    ]);
  });
  it('leaves other addresses alone', () => {
    expect(logoSources('https://example.org/x.png', 24)).toEqual(['https://example.org/x.png']);
    expect(logoSources(null, 24)).toEqual([]);
  });
});

/**
 * The server's list of studio sounds (what an agent can browse and add) must be
 * the list the studio really has. After changing the library, run this file
 * with UPDATE_SOUND_LIST=1 to write the new list.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { instrumentOptions } from '@/lib/daw/presets';
import { FAMILIES, RECORDED, playableRange, recordedInstrument, recordedKit } from '@/lib/daw/sounds/recorded';
import { EFFECT_GROUPS, EFFECT_RATE, type SoundEffect } from '@/lib/daw/sounds/effects';
import { GROOVE_SETS, ROWS } from '@/lib/daw/sounds/grooves';
import { PART_LABELS, partsOf } from '@/lib/daw/sounds/parts';

const LIST = join(process.cwd(), '../server/lib/studio-sounds.json');
const GROOVES = join(process.cwd(), '../server/lib/studio-grooves.json');
const effects = (JSON.parse(readFileSync(join(process.cwd(), 'public/sounds/effects.json'), 'utf8')) as { effects: SoundEffect[] }).effects;
const label = (of: Array<{ id: string; label: string }>, id: string) => of.find((x) => x.id === id)?.label || id;

const sounds = [
  ...instrumentOptions().filter((o) => o.id !== 'drums:sampler').map((o) => {
    const r = recordedInstrument(o.id) || recordedKit(o.id);
    return { id: o.id, kind: o.kind === 'drums' ? 'kit' : 'instrument', name: o.name, group: o.kind === 'drums' ? 'Drums' : label(FAMILIES, o.category), ...(r ? { about: r.about, tags: r.tags.join(' ') } : { tags: `synth ${o.category}` }) };
  }),
  ...GROOVE_SETS.flatMap((g) => [
    { id: `groove:${g.id}`, kind: 'groove', name: g.name, group: 'Whole groove', about: g.about, tags: g.tags.join(' '), bpm: g.bpm, bars: Math.max(...partsOf(g).map((p) => p.bars)) },
    ...partsOf(g).map((p) => ({ id: p.id, kind: 'part', name: p.name, group: PART_LABELS[p.kind], tags: g.tags.join(' '), bpm: g.bpm, bars: p.bars })),
  ]),
  ...effects.map((e) => ({ id: `fx:${e.id}`, kind: 'effect', name: e.name, group: label(EFFECT_GROUPS, e.group), tags: e.tags, seconds: Math.round((e.n / EFFECT_RATE) * 10) / 10, ...(e.loop ? { loops: true } : {}) })),
];

describe('the list of sounds agents see', () => {
  it('is exactly what the studio has', () => {
    if (process.env.UPDATE_SOUND_LIST) writeFileSync(LIST, `[\n${sounds.map((s) => JSON.stringify(s)).join(',\n')}\n]\n`);
    expect(JSON.parse(readFileSync(LIST, 'utf8'))).toEqual(sounds);
    expect(new Set(sounds.map((s) => s.id)).size).toBe(sounds.length);
  });

  it('gives the server song writer the same grooves and instrument ranges', () => {
    const grooves = {
      rows: Object.fromEntries(Object.entries(ROWS).map(([k, r]) => [k, r.pitch])),
      ranges: Object.fromEntries(RECORDED.map((i) => [i.id, playableRange(i)])),
      sets: GROOVE_SETS,
    };
    if (process.env.UPDATE_SOUND_LIST) writeFileSync(GROOVES, `{"rows":${JSON.stringify(grooves.rows)},\n"ranges":${JSON.stringify(grooves.ranges)},\n"sets":[\n${GROOVE_SETS.map((g) => JSON.stringify(g)).join(',\n')}\n]}\n`);
    expect(JSON.parse(readFileSync(GROOVES, 'utf8'))).toEqual(JSON.parse(JSON.stringify(grooves)));
  });
});

/**
 * The Studio's sound library as shipped: every sound the lists name is really
 * in public/sounds, every effect says who recorded it, and every groove fits
 * its own chords and its song's key.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BANK_INFO, FAMILIES, RECORDED, RECORDED_KITS, banksOf, playableRange } from '@/lib/daw/sounds/recorded';
import { SOUND_SOURCES } from '@/lib/daw/sounds/credits';
import { parseBank } from '@/lib/daw/sounds/bank';
import { pickHit, pickNote, pieceFor } from '@/lib/daw/sounds/pick';
import { instrumentOptions } from '@/lib/daw/presets';
import { EFFECT_GROUPS, effectCredit, filterEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import { GROOVE_SETS } from '@/lib/daw/sounds/grooves';
import { GROOVE_PARTS, chordSemis, drumPatternOf, grooveScale, notesOf, partsOf } from '@/lib/daw/sounds/parts';

const PUB = join(__dirname, '../../public/sounds');
const bytes = (f: string) => { const b = readFileSync(join(PUB, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const effects = (JSON.parse(readFileSync(join(PUB, 'effects.json'), 'utf8')) as { effects: SoundEffect[] }).effects;
const isAudio = (b: Uint8Array) => (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || String.fromCharCode(...b.slice(0, 3)) === 'ID3' || String.fromCharCode(...b.slice(0, 4)) === 'fLaC';

describe('recorded instruments and kits', () => {
  it('credit whoever recorded each bank', () => {
    const used = new Set(Object.values(BANK_INFO).flatMap((b) => b.source.split('+')));
    expect(Object.keys(SOUND_SOURCES).sort()).toEqual([...used].sort());
  });

  it('ship every bank they play, complete and unbroken', () => {
    const used = new Set([...RECORDED.map((r) => `rec:${r.id}`), ...RECORDED_KITS.map((k) => k.id)].flatMap(banksOf));
    for (const id of used) {
      expect(existsSync(join(PUB, 'banks', `${id}.bank`)), id).toBe(true);
      const bank = parseBank(bytes(`banks/${id}.bank`));
      expect(bank.header.id).toBe(id);
      expect(bank.header.zones.length).toBeGreaterThan(0);
      const raw = new Uint8Array(bank.data);
      for (const z of bank.header.zones) expect(isAudio(raw.subarray(bank.base + z.o, bank.base + z.o + 4)), `${id} @${z.o}`).toBe(true);
    }
    // Nothing is shipped that nothing plays.
    expect(readdirSync(join(PUB, 'banks')).filter((f) => !used.has(f.replace('.bank', '')))).toEqual([]);
    expect(Object.keys(BANK_INFO).sort()).toEqual([...used].sort());
  });

  it('answer every note in their range, from a recording no more than an octave away', () => {
    for (const inst of RECORDED) {
      const { lo, hi } = playableRange(inst);
      expect(hi - lo, inst.id).toBeGreaterThanOrEqual(12);
      for (let p = lo; p <= hi; p++) {
        const layers = inst.layers.filter((l) => p >= (l.lo ?? 0) && p <= (l.hi ?? 127));
        expect(layers.length, `${inst.id} ${p}`).toBeGreaterThan(0);
      }
      const mid = inst.home ?? Math.round((lo + hi) / 2);
      const l = inst.layers.find((x) => mid >= (x.lo ?? 0) && mid <= (x.hi ?? 127))!;
      const bank = parseBank(bytes(`banks/${l.bank}.bank`));
      const z = bank.header.zones[pickNote(bank, mid + (l.semis || 0), 100, 0, l.strength)];
      expect(Math.abs((z.n ?? 60) - (mid + (l.semis || 0))), inst.id).toBeLessThanOrEqual(12);
    }
    for (const f of FAMILIES) expect(RECORDED.some((r) => r.family === f.id), f.id).toBe(true);
  });

  it('kits have a kick, a snare and hats, and louder hits pick louder recordings', () => {
    for (const kit of RECORDED_KITS.filter((k) => !/hands|cinematic/.test(k.id))) {
      const bank = parseBank(bytes(`banks/${kit.bank}.bank`));
      for (const pitch of [36, 38, 42, 46]) {
        const piece = pieceFor(bank, pitch);
        expect(piece, `${kit.id} ${pitch}`).toBeGreaterThanOrEqual(0);
        const soft = bank.header.zones[pickHit(bank, piece, 20, 0)];
        const loud = bank.header.zones[pickHit(bank, piece, 127, 0)];
        expect((loud.v || 0) >= (soft.v || 0), kit.id).toBe(true);
      }
    }
  });
});

describe('sound effects', () => {
  it('are all here, each with its credit and a real shelf', () => {
    expect(effects.length).toBeGreaterThan(350);
    expect(new Set(effects.map((e) => e.id)).size).toBe(effects.length);
    const shelves = new Set(EFFECT_GROUPS.map((g) => g.id));
    for (const e of effects) {
      expect(statSync(join(PUB, 'effects', `${e.id}.mp3`)).size, e.id).toBe(e.bytes);
      expect(shelves.has(e.group), e.id).toBe(true);
      expect(e.n).toBeGreaterThan(1000);
      expect(!!e.clip === !!e.by, e.id).toBe(true);
      expect(effectCredit(e).text).toMatch(e.clip ? /^Recorded by \S/ : /Versilian/);
    }
    for (const g of EFFECT_GROUPS) expect(effects.some((e) => e.group === g.id), g.id).toBe(true);
    expect(readdirSync(join(PUB, 'effects')).length).toBe(effects.length);
  });

  it('are found by plain words', () => {
    for (const w of ['rain', 'door', 'crowd', 'footsteps', 'thunder', 'glass', 'dog', 'car', 'bell', 'wind loop']) expect(filterEffects(effects, w).length, w).toBeGreaterThan(0);
    expect(filterEffects(effects, 'rain zebra')).toEqual([]);
    expect(filterEffects(effects, '', 'doors').every((e) => e.group === 'doors')).toBe(true);
  });
});

describe('grooves', () => {
  it('cover music, film and games, each playable on a real sound', () => {
    const tags = new Set(GROOVE_SETS.flatMap((s) => s.tags));
    for (const t of ['trap', 'house', 'rock', 'film', 'game']) expect(tags.has(t), t).toBe(true);
    const ids = new Set(instrumentOptions().map((o) => o.id));
    for (const p of GROOVE_PARTS) expect(ids.has(p.instrumentId), `${p.id} ${p.instrumentId}`).toBe(true);
  });

  it('stay in the key: every bass and melody note belongs to the scale or the chord under it', () => {
    for (const set of GROOVE_SETS) {
      const song = { key: 'C', scale: set.mode } as never;
      const scale = grooveScale(song, set.mode);
      const inKey = new Set(scale.steps.map((s) => (scale.root + s) % 12));
      for (const part of partsOf(set).filter((p) => p.kind === 'bass' || p.kind === 'lead')) {
        for (const n of notesOf(part, song)) {
          const [degree, kind] = set.chords[Math.floor(n.startBeat / 4) % set.chords.length];
          const chord = chordSemis(scale, degree, kind).map((s) => (((scale.root + s) % 12) + 12) % 12);
          expect(inKey.has(n.pitch % 12) || chord.includes(n.pitch % 12), `${part.id} beat ${n.startBeat} pitch ${n.pitch}`).toBe(true);
        }
      }
    }
  });

  it('follow the song into another key', () => {
    const part = GROOVE_PARTS.find((p) => p.id === 'trap:keys')!;
    const pcs = (key: string) => new Set(notesOf(part, { key, scale: 'minor' } as never).map((n) => n.pitch % 12));
    const c = [...pcs('C')].map((x) => (x + 5) % 12).sort();
    expect([...pcs('F')].sort()).toEqual(c);
  });

  it('drum parts are whole bars of real hits', () => {
    for (const p of GROOVE_PARTS.filter((x) => x.kind === 'drums' || x.kind === 'drums2')) {
      const pat = drumPatternOf(p);
      expect(pat.steps * pat.resolution % 4, p.id).toBeCloseTo(0);
      expect(pat.tracks.some((t) => t.steps.some((s) => s.active)), p.id).toBe(true);
      for (const t of pat.tracks) expect(t.steps.length).toBe(pat.steps);
    }
  });
});

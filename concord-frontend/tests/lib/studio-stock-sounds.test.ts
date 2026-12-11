import { describe, it, expect } from 'vitest';
import { STOCK_SOUNDS, STOCK_CATEGORIES, filterStockSounds, renderStockSound, stockSound } from '@/lib/daw/stock-sounds';

const SR = 44100;

function peak(chs: Float32Array[]): number {
  let p = 0;
  for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}

function rms(c: Float32Array, a: number, b: number): number {
  let s = 0;
  for (let i = a; i < b; i++) s += c[i] * c[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

/** Fundamental by counting upward zero crossings over a window. Good enough for a clean sub. */
function zeroCrossHz(c: Float32Array, sr: number, fromSec: number, toSec: number): number {
  const a = Math.floor(fromSec * sr);
  const b = Math.floor(toSec * sr);
  let n = 0;
  for (let i = a + 1; i < b; i++) if (c[i - 1] < 0 && c[i] >= 0) n++;
  return n / (toSec - fromSec);
}

describe('stock sound catalog', () => {
  it('covers every category with unique ids, and every pitched sound names its root', () => {
    const ids = STOCK_SOUNDS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of STOCK_CATEGORIES) expect(STOCK_SOUNDS.some((s) => s.category === c.id), c.id).toBe(true);
    for (const s of STOCK_SOUNDS.filter((x) => ['808', 'keys', 'bell', 'pad'].includes(x.category))) {
      expect(typeof s.rootNote, s.id).toBe('number');
    }
    expect(STOCK_SOUNDS.length).toBeGreaterThanOrEqual(50);
  });

  it('searches by name, pack and category label, and narrows by category', () => {
    expect(filterStockSounds('drill').every((s) => s.pack === 'Drill' || s.name.toLowerCase().includes('drill'))).toBe(true);
    expect(filterStockSounds('drill').length).toBeGreaterThan(5);
    expect(filterStockSounds('808s').every((s) => s.category === '808')).toBe(true);
    expect(filterStockSounds('', 'hat').every((s) => s.category === 'hat')).toBe(true);
    expect(filterStockSounds('zzzz-nothing')).toEqual([]);
    expect(stockSound('kick-trap-punch')?.name).toBe('Trap Kick Punch');
    expect(stockSound('nope')).toBeUndefined();
  });
});

describe('stock sound renders', () => {
  it('renders every sound to finite audio under -1 dBFS that is not silent and ends quietly', () => {
    for (const s of STOCK_SOUNDS) {
      const r = renderStockSound(s.id, SR);
      expect(r, s.id).not.toBeNull();
      const chs = r!.channels;
      expect(chs.length === 1 || chs.length === 2, s.id).toBe(true);
      for (const c of chs) {
        expect(c.length, s.id).toBeGreaterThan(SR * 0.04);
        expect(c.length, s.id).toBeLessThanOrEqual(Math.ceil(SR * (s.seconds + 0.01)));
        expect(c.every((v) => Number.isFinite(v)), s.id).toBe(true);
        expect(Math.abs(c[c.length - 1]), `${s.id} last sample`).toBeLessThan(0.01);
      }
      const p = peak(chs);
      expect(p, s.id).toBeGreaterThan(0.8);
      expect(p, s.id).toBeLessThanOrEqual(0.8915);
    }
  });

  it('is deterministic, cached per rate, and renders at the rate asked for', () => {
    const a = renderStockSound('snare-trap-crack', SR)!;
    expect(renderStockSound('snare-trap-crack', SR)).toBe(a);
    const b = renderStockSound('snare-trap-crack', 48000)!;
    expect(b.sampleRate).toBe(48000);
    expect(b.channels[0].length / 48000).toBeCloseTo(a.channels[0].length / SR, 1);
    expect(renderStockSound('unknown-id', SR)).toBeNull();
    expect(renderStockSound('kick-trap-punch', 0)).toBeNull();
  });

  it('tunes 808s to their root note once the punch has passed', () => {
    for (const id of ['808-long-f', '808-long-c', '808-clean-e']) {
      const s = stockSound(id)!;
      const r = renderStockSound(id, SR)!;
      const want = 440 * Math.pow(2, (s.rootNote! - 69) / 12);
      const got = zeroCrossHz(r.channels[0], SR, 0.3, 1.3);
      expect(Math.abs(got - want) / want, id).toBeLessThan(0.03);
    }
  });

  it('slides the drill 808 down to its target note', () => {
    const r = renderStockSound('808-drill-slide', SR)!.channels[0];
    const before = zeroCrossHz(r, SR, 0.1, 0.28);
    const after = zeroCrossHz(r, SR, 0.6, 1.2);
    expect(before).toBeGreaterThan(after * 1.2);
    expect(Math.abs(after - 440 * 2 ** ((25 - 69) / 12)) / after).toBeLessThan(0.05);
  });

  it('gives kicks their weight up front and hats a short tail', () => {
    const k = renderStockSound('kick-trap-punch', SR)!.channels[0];
    expect(rms(k, 0, SR * 0.05)).toBeGreaterThan(rms(k, Math.floor(SR * 0.3), Math.min(k.length, SR * 0.45)) * 4);
    const h = renderStockSound('hat-trap-tick', SR)!.channels[0];
    expect(h.length / SR).toBeLessThan(0.09);
    const oh = renderStockSound('ohat-trap', SR)!.channels[0];
    expect(oh.length).toBeGreaterThan(h.length * 3);
  });

  it('pads swell in and are stereo', () => {
    const p = renderStockSound('pad-dark-cm', SR)!.channels;
    expect(p).toHaveLength(2);
    expect(rms(p[0], 0, SR * 0.05)).toBeLessThan(rms(p[0], SR, SR * 2) * 0.3);
    let diff = 0;
    for (let i = SR; i < SR * 1.1; i++) diff += Math.abs(p[0][i] - p[1][i]);
    expect(diff).toBeGreaterThan(1);
  });
});

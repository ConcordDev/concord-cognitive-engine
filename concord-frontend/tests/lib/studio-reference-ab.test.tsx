import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({}) }));

import {
  ReferencePlayer,
  REF_MATCH_LIMIT_DB,
  REF_OFFSET_LIMIT_SEC,
  bufferLufs,
  clampOffset,
  dbToGain,
  matchGainDb,
  type ReferenceControl,
  type ReferenceInfo,
} from '@/lib/daw/reference';
import { integratedLoudness } from '@/lib/daw/dsp/loudness';
import { ReferenceAB, matchLabel } from '@/components/studio/booth/ReferenceAB';

function param(v = 1) {
  return {
    value: v,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(function (this: { value: number }, x: number) { this.value = x; }),
  };
}

function fakeCtx() {
  const sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; buffer: unknown }> = [];
  const ctx = {
    currentTime: 10,
    createGain: () => ({ gain: param(1), connect: vi.fn(), disconnect: vi.fn() }),
    createBufferSource: () => {
      const s = { buffer: null as unknown, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      sources.push(s);
      return s;
    },
  };
  return { ctx, sources };
}

function sine(amp: number, sec = 4, fs = 48000) {
  const n = sec * fs;
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / fs);
  return { duration: sec, sampleRate: fs, numberOfChannels: 2, getChannelData: () => ch, length: n } as unknown as AudioBuffer;
}

function setup() {
  const { ctx, sources } = fakeCtx();
  const mixOut = ctx.createGain();
  const player = new ReferencePlayer(ctx as never, {} as AudioNode, mixOut as never);
  return { ctx, sources, mixOut, player };
}

describe('reference loudness match', () => {
  it('turns the reference to the mix level, within limits', () => {
    expect(matchGainDb(-14, -9)).toBeCloseTo(-5);
    expect(matchGainDb(-10, -16)).toBeCloseTo(6);
    expect(matchGainDb(-60, -8)).toBe(-REF_MATCH_LIMIT_DB);
    expect(matchGainDb(-8, -60)).toBe(REF_MATCH_LIMIT_DB);
  });

  it('leaves the level alone when either side is unmeasured', () => {
    expect(matchGainDb(-Infinity, -9)).toBe(0);
    expect(matchGainDb(-14, -Infinity)).toBe(0);
    expect(matchGainDb(NaN, -9)).toBe(0);
  });

  it('measures a decoded buffer with the same meter as the master', () => {
    const quiet = sine(0.1);
    const loud = sine(0.5);
    expect(bufferLufs(quiet)).toBeCloseTo(integratedLoudness([quiet.getChannelData(0), quiet.getChannelData(1)], 48000), 6);
    expect(bufferLufs(loud) - bufferLufs(quiet)).toBeCloseTo(20 * Math.log10(5), 1);
  });

  it('keeps the offset inside its range in tenths of a second', () => {
    expect(clampOffset(1.234)).toBe(1.2);
    expect(clampOffset(-999)).toBe(-REF_OFFSET_LIMIT_SEC);
    expect(clampOffset(NaN)).toBe(0);
  });
});

describe('ReferencePlayer', () => {
  it('switches between mix and reference by muting the other', () => {
    const { player, mixOut } = setup();
    player.loadBuffer('ref.wav', sine(0.2));
    player.setActive(true);
    expect(player.isActive()).toBe(true);
    expect(mixOut.gain.value).toBe(0);
    expect(player.out.gain.value).toBeCloseTo(1);
    player.setActive(false);
    expect(mixOut.gain.value).toBe(1);
    expect(player.out.gain.value).toBe(0);
  });

  it('ramps rather than jumping, so the switch does not click', () => {
    const { player, mixOut } = setup();
    player.loadBuffer('ref.wav', sine(0.2));
    player.setActive(true);
    expect(mixOut.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
  });

  it('will not switch to B with nothing loaded', () => {
    const { player, mixOut } = setup();
    player.setActive(true);
    expect(player.isActive()).toBe(false);
    expect(mixOut.gain.value).toBe(1);
  });

  it('applies the match gain once the mix is measured, and drops it when matching is off', () => {
    const { player } = setup();
    const info = player.loadBuffer('ref.wav', sine(0.5));
    player.setActive(true);
    expect(player.mixMeasured()).toBe(false);
    player.setMixLufs(info.lufs - 6);
    expect(player.gainDb()).toBeCloseTo(-6);
    expect(player.out.gain.value).toBeCloseTo(dbToGain(-6));
    player.setMixLufs(-Infinity);
    expect(player.gainDb()).toBeCloseTo(-6);
    player.setMatch(false);
    expect(player.gainDb()).toBe(0);
    expect(player.out.gain.value).toBeCloseTo(1);
  });

  it('starts under the song position plus the offset', () => {
    const { player, sources } = setup();
    player.loadBuffer('ref.wav', sine(0.2, 30));
    player.setOffset(2);
    player.start(11, 5);
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledWith(11, 7);
  });

  it('starts later in the song with a negative offset', () => {
    const { player, sources } = setup();
    player.loadBuffer('ref.wav', sine(0.2, 30));
    player.setOffset(-3);
    player.start(11, 1);
    expect(sources[0].start).toHaveBeenCalledWith(13, 0);
  });

  it('stays silent past the end of the reference', () => {
    const { player, sources } = setup();
    player.loadBuffer('ref.wav', sine(0.2, 4));
    player.start(11, 10);
    expect(sources).toHaveLength(0);
    expect(player.playing).toBe(false);
  });

  it('restarts only when it drifts from the song, as after a loop', () => {
    const { player, sources } = setup();
    player.loadBuffer('ref.wav', sine(0.2, 60));
    player.start(10, 8);
    expect(player.resync(12, 10.05)).toBe(false);
    expect(player.resync(12, 2)).toBe(true);
    expect(sources[0].stop).toHaveBeenCalled();
    expect(sources[1].start).toHaveBeenCalledWith(expect.closeTo(12.03, 5), expect.closeTo(2.03, 5));
  });

  it('stops and goes back to the mix when removed', () => {
    const { player, sources, mixOut } = setup();
    player.loadBuffer('ref.wav', sine(0.2, 30));
    player.setActive(true);
    player.start(10, 0);
    player.clear();
    expect(sources[0].stop).toHaveBeenCalled();
    expect(player.info()).toBeNull();
    expect(player.isActive()).toBe(false);
    expect(mixOut.gain.value).toBe(1);
  });
});

function fakeControl(over: Partial<ReferenceControl> = {}) {
  let info: ReferenceInfo | null = null;
  let active = false;
  let match = true;
  let offset = 0;
  const c: ReferenceControl = {
    load: vi.fn(async (name: string) => { info = { name, lufs: -9.3, durationSec: 185 }; return info; }),
    clear: vi.fn(() => { info = null; active = false; }),
    info: () => info,
    isActive: () => active,
    setActive: vi.fn((on: boolean) => { active = on && !!info; }),
    isMatch: () => match,
    setMatch: vi.fn((on: boolean) => { match = on; }),
    offset: () => offset,
    setOffset: vi.fn((s: number) => { offset = s; }),
    gainDb: () => (match ? -4.7 : 0),
    mixMeasured: () => true,
    ...over,
  };
  return c;
}

async function loadFile(name = 'Reference Song.wav') {
  const input = screen.getByLabelText('Load a reference track');
  Object.defineProperty(input, 'files', { value: [{ name, arrayBuffer: async () => new ArrayBuffer(16) }], configurable: true });
  await act(async () => { fireEvent.change(input); });
}

describe('ReferenceAB panel', () => {
  it('offers to load a reference and says it is never saved or exported', () => {
    render(<ReferenceAB control={fakeControl()} />);
    expect(screen.getByTestId('booth-reference-load')).toHaveTextContent('Load a reference track');
    expect(screen.getByTestId('booth-reference')).toHaveTextContent("isn't saved with the project or put in exports");
  });

  it('loads a file and shows its name, loudness and length', async () => {
    const c = fakeControl();
    render(<ReferenceAB control={c} />);
    await loadFile();
    expect(c.load).toHaveBeenCalledWith('Reference Song.wav', expect.any(ArrayBuffer));
    await waitFor(() => expect(screen.getByTestId('booth-reference-name')).toHaveTextContent('Reference Song.wav'));
    expect(screen.getByTestId('booth-reference-meta')).toHaveTextContent('-9.3 LUFS · 3:05');
  });

  it('switches A and B and marks which one is playing', async () => {
    const c = fakeControl();
    render(<ReferenceAB control={c} />);
    await loadFile();
    const a = await screen.findByRole('button', { name: 'A · Mix' });
    const b = screen.getByRole('button', { name: 'B · Reference' });
    expect(a).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(b);
    expect(c.setActive).toHaveBeenCalledWith(true);
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(a).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(a);
    expect(c.setActive).toHaveBeenLastCalledWith(false);
  });

  it('shows the match gain and turns matching off', async () => {
    const c = fakeControl();
    render(<ReferenceAB control={c} />);
    await loadFile();
    expect(await screen.findByTestId('booth-reference-gain')).toHaveTextContent('Turned down 4.7 dB to match your mix.');
    fireEvent.click(screen.getByLabelText('Match loudness'));
    expect(c.setMatch).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('booth-reference-gain')).toHaveTextContent('Plays at its own level.');
  });

  it('explains the match before the mix has been measured', () => {
    expect(matchLabel({ isMatch: () => true, mixMeasured: () => false, gainDb: () => 0 })).toMatch(/Play the song/);
    expect(matchLabel({ isMatch: () => true, mixMeasured: () => true, gainDb: () => 3 })).toBe('Turned up 3.0 dB to match your mix.');
  });

  it('sets the offset and removes the reference', async () => {
    const c = fakeControl();
    render(<ReferenceAB control={c} />);
    await loadFile();
    fireEvent.change(await screen.findByLabelText('Reference offset in seconds'), { target: { value: '1.5' } });
    expect(c.setOffset).toHaveBeenCalledWith(1.5);
    fireEvent.click(screen.getByTestId('booth-reference-clear'));
    expect(c.clear).toHaveBeenCalled();
    expect(screen.getByTestId('booth-reference-load')).toBeInTheDocument();
  });

  it('says so when a file cannot be decoded', async () => {
    const c = fakeControl({ load: vi.fn(async () => { throw new Error('EncodingError'); }) });
    render(<ReferenceAB control={c} />);
    await loadFile('notes.txt');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read as audio');
  });

  it('renders nothing when the engine has no reference player', () => {
    const { container } = render(<ReferenceAB />);
    expect(container).toBeEmptyDOMElement();
  });
});

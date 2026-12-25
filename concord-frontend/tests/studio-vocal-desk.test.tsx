/** The vocal desk and the reference master, as a person uses them. The sound work itself is covered in tests/lib. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => {
  const played: Array<{ stop: () => void; onended: null | (() => void) }> = [];
  const gains: Array<{ gain: { value: number; setTargetAtTime: (v: number) => void } }> = [];
  const node = () => { const n = { gain: { value: 1, setTargetAtTime(v: number) { n.gain.value = v; } }, connect: (t: unknown) => t, disconnect() {} }; gains.push(n); return n; };
  const ctx = {
    currentTime: 1, destination: {}, resume: async () => {},
    createGain: node,
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => { const s = { buffer: null, onended: null as null | (() => void), connect: (t: unknown) => t, start() {}, stop() {} }; played.push(s); return s; },
  };
  return { played, gains, engine: { ctx, stop: () => {} }, toast: [] as string[], finish: null as unknown, match: null as unknown };
});
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => h.engine }));
vi.mock('@/components/common/Toasts', () => ({ showToast: (_k: string, m: string) => { h.toast.push(m); } }));
vi.mock('@/lib/daw/vocal/finish', async (orig) => ({ ...(await orig() as object), finishVocal: (...a: unknown[]) => (h.finish as (...x: unknown[]) => unknown)(...a) }));
vi.mock('@/lib/daw/match-master', async (orig) => ({ ...(await orig() as object), matchMaster: (...a: unknown[]) => (h.match as (...x: unknown[]) => unknown)(...a) }));

import { FinishVocal } from '@/components/studio/booth/FinishVocal';
import { MatchMaster } from '@/components/studio/booth/MatchMaster';
import { ReferenceAB } from '@/components/studio/booth/ReferenceAB';
import { assetMeta, createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { PcmAudio } from '@/lib/daw/render';
import type { DAWProject } from '@/lib/daw/types';
import type { ReferenceControl } from '@/lib/daw/reference';

const SR = 16000;
const tone = () => Float32Array.from({ length: SR * 3 }, (_, i) => ((i / SR) % 0.7 < 0.4 ? 0.2 * Math.sin(i * (0.06 + 0.02 * Math.floor(i / SR / 0.7))) : 0));

function song(names: string[]): { project: DAWProject; audio: Map<string, PcmAudio> } {
  const project = createProject('Song', 120);
  const audio = new Map<string, PcmAudio>();
  project.audioAssets = {};
  project.tracks = names.map((name, i) => {
    const pcm = { channels: [tone()], sampleRate: SR };
    audio.set(`a${i}`, pcm);
    project.audioAssets![`a${i}`] = assetMeta(`a${i}`, name, pcm.channels, SR);
    const t = createTrack('audio', i, { name });
    t.clips = [{ ...createMidiClip(t, 0, 6), type: 'audio', midiNotes: undefined, looped: false, audioBufferId: `a${i}` }];
    return t;
  });
  return { project, audio };
}

const pcm = { channels: [new Float32Array(100)], sampleRate: SR };
beforeEach(() => { h.toast.length = 0; h.played.length = 0; h.gains.length = 0; });

function desk(names = ['Lead'], onMade = vi.fn(async () => true)) {
  const s = song(names);
  const view = render(<FinishVocal project={s.project} track={s.project.tracks.at(-1)!} getAudio={() => s.audio} onMade={onMade} />);
  return { ...s, onMade, ...view };
}

describe('Finish a vocal', () => {
  it('asks for a recorded track when none is picked', () => {
    const { project, audio } = song(['Lead']);
    render(<FinishVocal project={project} track={createTrack('instrument', 0)} getAudio={() => audio} onMade={vi.fn()} />);
    expect(screen.getByTestId('booth-vocal').textContent).toMatch(/Pick a recorded vocal track/);
  });

  it('runs with the choices on screen, shows what it did, and plays before against after', async () => {
    h.finish = vi.fn(async (p: DAWProject) => ({ project: p, made: [], notes: ['Tuned gently to C minor.'], before: pcm, after: pcm, beforeLufs: -14, afterLufs: -18 }));
    const { onMade } = desk();
    fireEvent.click(screen.getByTestId('booth-vocal-style-rap'));
    expect((screen.getByTestId('booth-vocal-tune') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('booth-vocal-doubles'));
    fireEvent.change(screen.getByTestId('booth-vocal-clean'), { target: { value: 'strong' } });
    fireEvent.click(screen.getByTestId('booth-vocal-finish'));
    await screen.findByText('Tuned gently to C minor.');
    expect((h.finish as ReturnType<typeof vi.fn>).mock.calls[0][3]).toMatchObject({ style: 'rap', tune: false, doubles: true, clean: 'strong' });
    expect(onMade).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('booth-vocal-ab-play'));
    expect(h.played).toHaveLength(2);
    // The louder one comes down to the quieter one.
    expect(h.gains[0].gain.value).toBeCloseTo(Math.pow(10, -4 / 20));
    fireEvent.click(screen.getByTestId('booth-vocal-ab-before'));
    expect([h.gains[1].gain.value, h.gains[3].gain.value]).toEqual([1, 0]);
    act(() => h.played[1].onended?.());
    expect(screen.getByTestId('booth-vocal-ab-play').getAttribute('aria-label')).toBe('Play the comparison');
  });

  it('can be stopped, and says why when it fails', async () => {
    let signal: AbortSignal | undefined;
    h.finish = (_p: unknown, _t: unknown, _a: unknown, _o: unknown, tools: { signal: AbortSignal; onProgress: (l: string, f: number) => void }) => { signal = tools.signal; tools.onProgress('Listening to the voice', 0.4); return new Promise((_r, no) => tools.signal.addEventListener('abort', () => no(new Error('Stopped')))); };
    const { onMade } = desk();
    fireEvent.click(screen.getByTestId('booth-vocal-finish'));
    await screen.findByText('Listening to the voice');
    fireEvent.click(screen.getByTestId('booth-vocal-stop'));
    await screen.findByTestId('booth-vocal-finish');
    expect(signal!.aborted).toBe(true);
    expect(h.toast).toEqual([]);
    h.finish = async () => { throw new Error('Flatten the comp first, then finish the vocal.'); };
    fireEvent.click(screen.getByTestId('booth-vocal-finish'));
    await waitFor(() => expect(h.toast).toEqual(['Flatten the comp first, then finish the vocal.']));
    expect(onMade).not.toHaveBeenCalled();
  });

  it('cleans on its own with the amounts on the sliders, then offers the first recording back', async () => {
    const onMade = vi.fn(async (_m: unknown, _p: DAWProject) => true);
    const { project, audio, rerender } = desk(['Lead'], onMade as never);
    fireEvent.click(screen.getByTestId('booth-vocal-steps'));
    fireEvent.change(screen.getByTestId('booth-vocal-knob-noise'), { target: { value: '100' } });
    fireEvent.click(screen.getByTestId('booth-vocal-clean-only'));
    await screen.findByText('Cleaned up');
    const next = onMade.mock.calls[0][1];
    expect(next.tracks[0].clips[0].audioBufferId).not.toBe('a0');
    rerender(<FinishVocal project={next} track={next.tracks[0]} getAudio={() => audio} onMade={onMade as never} />);
    fireEvent.click(screen.getByTestId('booth-vocal-original'));
    await screen.findByText('First recording is back');
    expect(onMade.mock.calls[1][1].tracks[0].clips[0].audioBufferId).toBe('a0');
    expect(project.tracks[0].clips[0].audioBufferId).toBe('a0');
  });

  it('makes doubles, and offers to line up only when there is a lead to follow', async () => {
    const { onMade, unmount } = desk();
    expect(screen.queryByTestId('booth-vocal-lineup')).toBeNull();
    fireEvent.click(screen.getByTestId('booth-vocal-double'));
    await screen.findByText('Doubles added');
    expect((onMade.mock.calls as unknown as Array<[unknown, DAWProject]>)[0][1].tracks).toHaveLength(3);
    unmount();
    desk(['Lead', 'Mine']);
    expect((screen.getByTestId('booth-vocal-lead') as HTMLSelectElement).selectedOptions[0].textContent).toBe('Lead');
    // This browser stand-in has no offline renderer, so it has to say so and change nothing.
    fireEvent.click(screen.getByTestId('booth-vocal-lineup'));
    await waitFor(() => expect(h.toast[0]).toMatch(/cannot render audio offline/));
  });

  it('shows nothing as done when the edit was refused', async () => {
    h.finish = async (p: DAWProject) => ({ project: p, made: [], notes: ['x'], before: pcm, after: pcm, beforeLufs: -14, afterLufs: -14 });
    desk(['Lead'], vi.fn(async () => false));
    fireEvent.click(screen.getByTestId('booth-vocal-finish'));
    await waitFor(() => expect(screen.queryByTestId('booth-vocal-busy')).toBeNull());
    expect(screen.queryByTestId('booth-vocal-report')).toBeNull();
  });
});

describe('Master to a reference', () => {
  const info = { name: 'Ref.mp3', lufs: -9, durationSec: 200 };
  const control = (over: Partial<ReferenceControl> = {}): ReferenceControl => ({
    load: async () => info, clear() {}, info: () => info, isActive: () => false, setActive() {}, isMatch: () => true, setMatch() {}, offset: () => 0, setOffset() {}, gainDb: () => 0, mixMeasured: () => true,
    audio: () => pcm, ...over,
  });

  it('shows up once a song is loaded', () => {
    const { rerender } = render(<ReferenceAB control={control({ info: () => null })}><span>match</span></ReferenceAB>);
    expect(screen.queryByText('match')).toBeNull();
    rerender(<ReferenceAB control={control()}><span>match</span></ReferenceAB>);
    expect(screen.getByText('match')).toBeTruthy();
  });

  it('applies the match and shows how near it got', async () => {
    const { project } = song(['Lead']);
    const flat = [0, 0, 0];
    h.match = vi.fn(async (p: DAWProject, _a: unknown, _r: unknown, o: { onProgress: (l: string, f: number) => void }) => { o.onProgress('Matching', 0.5); return { project: { ...p, title: 'mastered' }, hz: [1, 2, 3], mixTone: flat, refTone: [3, 0, -3], resultTone: [2, 0, -2], toneGapBefore: 2, toneGapAfter: 0.7, refLufs: -9, beforeLufs: -16, afterLufs: -9.1, afterPeakDbtp: -1, notes: ['Tone: more bass.'], before: pcm, after: pcm }; });
    const onProject = vi.fn();
    render(<MatchMaster project={project} control={control()} getAudio={() => new Map()} onProject={onProject} />);
    fireEvent.change(screen.getByTestId('booth-match-amount'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('booth-match-run'));
    await screen.findByTestId('booth-match-result');
    expect((h.match as ReturnType<typeof vi.fn>).mock.calls[0][3]).toMatchObject({ amount: 0.5 });
    expect(onProject.mock.calls[0][0].title).toBe('mastered');
    expect(screen.getByTestId('booth-match-tone').textContent).toBe('0.7 dB');
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/2.0 dB away from the reference and is now 0.7/);
  });

  it('says why when it cannot, and does nothing with no reference', async () => {
    const { project } = song(['Lead']);
    h.match = async () => { throw new Error('Your song is silent or too short to master yet.'); };
    const onProject = vi.fn();
    const { rerender } = render(<MatchMaster project={project} control={control()} getAudio={() => new Map()} onProject={onProject} />);
    fireEvent.click(screen.getByTestId('booth-match-run'));
    expect((await screen.findByTestId('booth-match-error')).textContent).toMatch(/too short/);
    rerender(<MatchMaster project={project} control={control({ audio: () => null })} getAudio={() => new Map()} onProject={onProject} />);
    fireEvent.click(screen.getByTestId('booth-match-run'));
    expect(onProject).not.toHaveBeenCalled();
  });
});


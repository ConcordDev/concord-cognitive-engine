/** The breakdown of a split song: hear it, move around it, lift parts out and build from them. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

const h = vi.hoisted(() => {
  const audio = new Map<string, { channels: Float32Array[]; sampleRate: number }>();
  const engine = { transportState: 'stopped', getBeat: () => 0, seek: vi.fn(), audioMap: () => audio, resume: vi.fn(async () => {}), ctx: {}, subscribe: () => () => {}, launchedClips: {} };
  return { audio, engine, toast: vi.fn(), saves: [] as unknown[][], heard: [] as Array<{ frames: number; end: () => void }>, stopped: 0, fail: '' };
});
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => h.engine }));
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: unknown[]) => h.toast(...a) }));
vi.mock('@/lib/daw/hear', () => ({
  hear: (_c: unknown, pcm: { channels: Float32Array[] }, end: () => void) => { h.heard.push({ frames: pcm.channels[0].length, end }); },
  stopHearing: () => { h.stopped++; h.heard[h.heard.length - 1]?.end(); },
}));
vi.mock('@/lib/daw/song-breakdown', async (orig) => ({ ...(await orig<object>()), savePcm: async (...a: unknown[]) => { if (h.fail) throw new Error(h.fail); h.saves.push(a); } }));

import { SongBreakdownPanel, sectionColour } from '@/components/studio/daw/SongBreakdownPanel';
import { lineUp, type SongBreakdown } from '@/lib/daw/song-breakdown';
import type { DAWProject } from '@/lib/daw/types';
import { breakdown, splitSession } from './lib/song-breakdown-fixture';

let latest: DAWProject;
const calls = { made: vi.fn(), lineUp: vi.fn(), play: vi.fn(), stop: vi.fn(), close: vi.fn() };
function Desk({ b, start }: { b: SongBreakdown; start: DAWProject }) {
  const [p, setP] = useState(start);
  latest = p;
  return <SongBreakdownPanel project={p} breakdown={b} name="Demons" onEdit={(fn) => setP(fn)} onMade={calls.made} onLineUp={calls.lineUp} onPlay={calls.play} onStop={calls.stop} onClose={calls.close} />;
}
const show = (b = breakdown(), start = lineUp(splitSession(), b)) => render(<Desk b={b} start={start} />);
const click = (id: string) => act(async () => { fireEvent.click(screen.getByTestId(id)); });

beforeEach(() => {
  h.audio.clear();
  for (const id of ['st_vocals', 'st_drums', 'st_bass', 'st_other']) h.audio.set(id, { channels: [new Float32Array(44100 * 20).fill(0.2)], sampleRate: 44100 });
  h.toast.mockClear(); h.engine.seek.mockClear(); h.saves = []; h.heard = []; h.fail = ''; h.engine.transportState = 'stopped';
  Object.values(calls).forEach((f) => f.mockClear());
});

describe('song breakdown', () => {
  it('shows what was read from the song', () => {
    show();
    expect(screen.getByTestId('anatomy-facts').textContent).toBe('100BPMAminor8bars0:20long');
    expect(screen.getAllByTestId('anatomy-section').map((e) => e.textContent)).toEqual(['Intro', 'Hook']);
    expect(screen.getByTestId('anatomy-loop').textContent).toMatch(/C\s+·\s+G\s+·\s+Am\s+·\s+F/);
    expect(screen.queryByTestId('anatomy-lineup')).toBeNull();
    expect(sectionColour('Hook')).toBe(sectionColour('Chorus'));
    expect(sectionColour('Something')).toMatch(/^#/);
  });

  it('jumps to a section, a chord or a point in a part', async () => {
    show();
    fireEvent.click(screen.getAllByTestId('anatomy-section')[1]);
    expect(h.engine.seek).toHaveBeenLastCalledWith(8);
    expect(calls.play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('Play from C, bar 3'));
    expect(h.engine.seek).toHaveBeenLastCalledWith(8);
    fireEvent.click(screen.getByTestId('anatomy-lane-drums'), { clientX: 0 });
    expect(h.engine.seek).toHaveBeenLastCalledWith(0);
    await click('anatomy-play');
    expect(calls.play).toHaveBeenCalledTimes(3);
  });

  it('solos and mutes the parts in the session itself', async () => {
    show();
    await click('anatomy-solo-drums');
    expect(latest.tracks[2].solo).toBe(true);
    await click('anatomy-mute-bass');
    expect(latest.tracks[3].mute).toBe(true);
    expect(screen.getByTestId('anatomy-solo-drums').getAttribute('aria-pressed')).toBe('true');
  });

  it('builds tracks, muting the part each one replaces', async () => {
    show();
    await click('anatomy-add-pads');
    expect(latest.tracks).toHaveLength(6);
    expect(latest.tracks[5].name).toBe('Drum pads');
    expect(latest.tracks[2].mute).toBe(true);
    expect(calls.made).toHaveBeenCalledWith(expect.objectContaining({ trackId: latest.tracks[5].id }));
    expect(h.toast).toHaveBeenLastCalledWith('success', expect.stringMatching(/original drums track is muted/));
    await click('anatomy-add-chords');
    expect(latest.tracks[4].mute).toBe(false);
    expect(h.toast).toHaveBeenLastCalledWith('success', 'Chords added on a new track.');
    fireEvent.click(screen.getByRole('button', { name: 'Drums', pressed: false }));
    for (const id of ['chops', 'bass', 'melody']) await click(`anatomy-add-${id}`);
    await click('anatomy-loop-other');
    expect(latest.tracks.map((t) => t.name).slice(7)).toEqual(['Drums chops', 'Bass notes', 'Vocal melody', 'Music loop']);
    // Nothing was read as music notes, so there is nothing to add.
    expect((screen.getByTestId('anatomy-add-music') as HTMLButtonElement).disabled).toBe(true);
  });

  it('plays a loop or a single hit, and stops the song first', async () => {
    h.engine.transportState = 'playing';
    show();
    await click('anatomy-hit-snare');
    expect(h.heard[0].frames).toBe(Math.round(0.4 * 44100));
    expect(calls.stop).toHaveBeenCalled();
    expect(screen.getByTestId('anatomy-hit-snare').getAttribute('aria-pressed')).toBe('true');
    await click('anatomy-hit-snare');
    expect(screen.getByTestId('anatomy-hit-snare').getAttribute('aria-pressed')).toBe('false');
    h.audio.delete('st_drums');
    await click('anatomy-hear-drums');
    expect(h.toast).toHaveBeenLastCalledWith('info', 'The drums are still loading.');
  });

  it('downloads a part, its loop, or everything', async () => {
    show();
    await click('anatomy-save-vocals-wav');
    expect(h.saves[0].slice(1, 3)).toEqual(['wav', 'Demons - parts']);
    await click('anatomy-save-drums-loop');
    const loop = (h.saves[1][0] as Array<{ name: string; pcm: { channels: Float32Array[] } }>)[0];
    expect(loop.name).toBe('Demons - Drums loop 100 BPM');
    expect(loop.pcm.channels[0]).toHaveLength(Math.round(9.6 * 44100));
    await click('anatomy-save-all-mp3');
    expect(h.saves[2][0]).toHaveLength(4);
    h.fail = 'disk full';
    await click('anatomy-save-bass-mp3');
    expect(h.toast).toHaveBeenLastCalledWith('error', 'Not saved: disk full');
    h.audio.set('st_bass', { channels: [new Float32Array(10)], sampleRate: 96000 });
    await click('anatomy-save-bass-mp3');
    expect(h.toast).toHaveBeenLastCalledWith('info', expect.stringMatching(/Take the WAV/));
    h.audio.delete('st_bass');
    await click('anatomy-save-bass-wav');
    expect(h.toast).toHaveBeenLastCalledWith('info', expect.stringMatching(/still loading/));
  });

  it('offers to match the session, counting the bars the way the person chose', () => {
    const b = breakdown({ grid: { bpm: 71, firstBar: 0, bars: 5, beatsPerBar: 4, steady: 0.8 } });
    show(b, splitSession());
    fireEvent.click(screen.getByTestId('anatomy-count'));
    expect(screen.getByTestId('anatomy-facts').textContent).toMatch(/^142BPM/);
    fireEvent.click(screen.getByText('Match the song'));
    expect(calls.lineUp.mock.calls[0][0].grid.bpm).toBe(142);
  });

  it('says so when there is no steady beat, and still hands over the parts', () => {
    show(breakdown({ grid: null, sections: [], chords: [], loops: [], key: null }));
    expect(screen.getByText(/doesn't keep a steady beat/)).toBeTruthy();
    expect(screen.queryByTestId('anatomy-hear-drums')).toBeNull();
    expect(screen.getByTestId('anatomy-save-drums-wav')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(calls.close).toHaveBeenCalled();
  });
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { isAudible, isStudioPath } from '@/lib/music/now-playing-visibility';
import { quietSiteMusic } from '@/lib/daw/quiet-music';
import { useMusicStore } from '@/lib/music/store';
import { spacePlaysFrom, isToggleControl } from '@/lib/daw/space-key';
import {
  instrumentName, isDefaultTrackName, patchForInstrumentChange, roleForInstrument, roleFromFileName, uniqueTrackName,
} from '@/lib/daw/track-naming';
import { createProject, createBus, createTrack } from '@/lib/daw/project';
import * as ops from '@/components/studio/daw/ops';
import { laneHint } from '@/components/studio/daw/ArrangeView';
import type { MusicTrack } from '@/lib/music/types';

describe('footer player in the studio', () => {
  it('knows the studio routes', () => {
    expect(isStudioPath('/lenses/studio')).toBe(true);
    expect(isStudioPath('/lenses/studio/abc')).toBe(true);
    expect(isStudioPath('/lenses/studios')).toBe(false);
    expect(isStudioPath('/lenses/music')).toBe(false);
    expect(isStudioPath(null)).toBe(false);
  });

  it('counts only sounding states as audible', () => {
    expect(isAudible('playing')).toBe(true);
    expect(isAudible('loading')).toBe(true);
    expect(isAudible('buffering')).toBe(true);
    expect(isAudible('paused')).toBe(false);
    expect(isAudible('stopped')).toBe(false);
  });

  beforeEach(() => {
    useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, track: { id: 't1', title: 'Old song' } as unknown as MusicTrack, playbackState: 'paused' } }));
  });

  it('leaves a paused player alone and never loads it', async () => {
    const load = vi.fn();
    expect(await quietSiteMusic(load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('pauses playing music when the studio starts', async () => {
    useMusicStore.getState().setPlaybackState('playing');
    const pause = vi.fn();
    expect(await quietSiteMusic(async () => ({ pause }))).toBe(true);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(useMusicStore.getState().nowPlaying.playbackState).toBe('paused');
  });

  it('still marks it paused if the player code fails to load', async () => {
    useMusicStore.getState().setPlaybackState('playing');
    expect(await quietSiteMusic(async () => { throw new Error('chunk failed'); })).toBe(true);
    expect(useMusicStore.getState().nowPlaying.playbackState).toBe('paused');
  });
});

describe('Space plays from a clicked checkbox', () => {
  const mk = (html: string) => { document.body.innerHTML = html; return document.body.firstElementChild as HTMLElement; };

  it('plays from buttons and plain page areas', () => {
    expect(spacePlaysFrom(mk('<button>Mute</button>'))).toBe(true);
    expect(spacePlaysFrom(document.body)).toBe(true);
    expect(spacePlaysFrom(null)).toBe(true);
  });

  it('never steals Space from text fields', () => {
    expect(spacePlaysFrom(mk('<input type="text">'))).toBe(false);
    expect(spacePlaysFrom(mk('<textarea></textarea>'))).toBe(false);
    expect(spacePlaysFrom(mk('<select><option>a</option></select>'))).toBe(false);
    expect(spacePlaysFrom(mk('<input type="number">'))).toBe(false);
  });

  it('plays from a checkbox focused by a click, keeps Space for one reached with Tab', () => {
    const box = mk('<input type="checkbox">');
    expect(isToggleControl(box)).toBe(true);
    const matches = vi.spyOn(box, 'matches');
    matches.mockReturnValue(false); // clicked: no visible focus ring
    expect(spacePlaysFrom(box)).toBe(true);
    matches.mockReturnValue(true); // tabbed to: focus ring shows
    expect(spacePlaysFrom(box)).toBe(false);
  });

  it('keeps Space for the control when the browser cannot tell', () => {
    const sw = mk('<div role="switch" tabindex="0"></div>');
    vi.spyOn(sw, 'matches').mockImplementation(() => { throw new Error('unsupported selector'); });
    expect(spacePlaysFrom(sw)).toBe(false);
  });
});

describe('new track names and roles', () => {
  it('names a track after its instrument and numbers repeats', () => {
    let p = createProject('t');
    const a = ops.addTrack(p, 'instrument', 'bass-808'); p = a.project;
    expect(a.track.name).toBe('808 Bass');
    expect(a.track.role).toBe('bass');
    const b = ops.addTrack(p, 'instrument', 'bass-808'); p = b.project;
    expect(b.track.name).toBe('808 Bass 2');
    const d = ops.addTrack(p, 'drums'); p = d.project;
    expect(d.track.name).toBe('808 Kit');
    expect(d.track.role).toBe('drums');
    const s = ops.addTrack(p, 'drums', 'drums:sampler'); p = s.project;
    expect(s.track.name).toBe('Sampler');
    expect(s.track.role).toBe('other');
    const au = ops.addTrack(p, 'audio'); p = au.project;
    const au2 = ops.addTrack(p, 'audio');
    expect([au.track.name, au2.track.name]).toEqual(['Audio', 'Audio 2']);
  });

  it('never gives two tracks the same name', () => {
    const p = { tracks: [{ name: 'Drums' }, { name: 'drums 2' }] } as never;
    expect(uniqueTrackName(p, 'Drums')).toBe('Drums 3');
    expect(uniqueTrackName(p, 'Keys')).toBe('Keys');
    expect(uniqueTrackName(p, '  ')).toBe('Track');
  });

  it('guesses an imported file’s role from its name', () => {
    expect(roleFromFileName('trap_drum_loop_140.wav')).toBe('drums');
    expect(roleFromFileName('Kick 01.wav')).toBe('kick');
    expect(roleFromFileName('808 slide.wav')).toBe('bass');
    expect(roleFromFileName('Hook vox dry.wav')).toBe('vocal');
    expect(roleFromFileName('Rhodes chords.wav')).toBe('keys');
    expect(roleFromFileName('take 3.wav')).toBe('other');
  });

  it('gives instruments roles from their category', () => {
    expect(roleForInstrument('bass-808')).toBe('bass');
    expect(roleForInstrument('keys-ep')).toBe('keys');
    expect(roleForInstrument('drums:acoustic')).toBe('drums');
    expect(roleForInstrument(null)).toBe('other');
    expect(instrumentName('drums:acoustic')).toBe('Studio Kit');
  });

  it('renames a studio-named track when its instrument changes, but not a typed name', () => {
    const drums = { ...createTrack('drums', 0, { name: 'Drums' }), id: 'd' };
    const mine = { ...createTrack('drums', 1, { name: 'My chops' }), id: 'm' };
    const p = { ...createProject('t'), tracks: [drums, mine] };
    expect(isDefaultTrackName('Drums', 'drums:808')).toBe(true);
    expect(isDefaultTrackName('808 Kit 2', 'drums:808')).toBe(true);
    expect(isDefaultTrackName('My chops', 'drums:808')).toBe(false);
    expect(patchForInstrumentChange(p, 'd', 'drums:sampler')).toEqual({ instrumentId: 'drums:sampler', name: 'Sampler', role: 'other' });
    expect(patchForInstrumentChange(p, 'm', 'drums:sampler')).toEqual({ instrumentId: 'drums:sampler', role: 'other' });
    expect(patchForInstrumentChange(p, 'd', 'drums:808')).toEqual({ instrumentId: 'drums:808' });
  });

  it('keeps a role the producer chose', () => {
    const t = { ...createTrack('instrument', 0, { instrumentId: 'keys-ep', role: 'guitar' }), id: 'k' };
    const p = { ...createProject('t'), tracks: [t] };
    expect(patchForInstrumentChange(p, 'k', 'bass-808').role).toBeUndefined();
  });
});

describe('clip placement and lanes', () => {
  const setup = () => {
    const keys = { ...createTrack('instrument', 0), id: 'k' };
    const ret = { ...createBus(1, 'Reverb'), id: 'r' };
    const vox = { ...createTrack('audio', 2), id: 'v' };
    return { ...createProject('t'), tracks: [keys, ret, vox] };
  };

  it('starts the first clip on a track at bar 1, later clips where you click', () => {
    const p = setup();
    expect(ops.newClipStart(p, 'k', 20)).toBe(0);
    const withClip = ops.addMidiClip(p, 'k', 0, 4).project;
    expect(ops.newClipStart(withClip, 'k', 20)).toBe(20);
  });

  it('ignores session-slot clips when deciding what counts as first', () => {
    const p = setup();
    const slotted = ops.addMidiClip(p, 'k', 0, 4, 2).project;
    expect(ops.newClipStart(slotted, 'k', 16)).toBe(0);
  });

  it('gives returns, buses and audio tracks no MIDI clips', () => {
    const p = setup();
    expect(ops.newClipStart(p, 'r', 8)).toBeNull();
    expect(ops.newClipStart(p, 'v', 8)).toBeNull();
    expect(ops.addMidiClip(p, 'r', 0, 4).clip).toBeNull();
    expect(laneHint('bus', false)).toMatch(/hold no clips/);
    expect(laneHint('midi', false)).toMatch(/bar 1/);
  });

  it('drops a clip selection from another track when a new track is picked', () => {
    const p = setup();
    const r = ops.addMidiClip(p, 'k', 0, 4);
    const id = r.clip!.id;
    expect(ops.clipOnTrack(r.project, id, 'k')).toBe(id);
    expect(ops.clipOnTrack(r.project, id, 'v')).toBeNull();
    expect(ops.clipOnTrack(r.project, null, 'k')).toBeNull();
  });
});

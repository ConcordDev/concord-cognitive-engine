// Pausing must silence the whole audio graph, not only the media element: a
// graph left running makes WebKit repeat the last block as a buzz.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

class Param { value = 0; setValueCurveAtTime() {} cancelScheduledValues() {} linearRampToValueAtTime() {} }
class Node_ {
  gain = new Param(); frequency = new Param(); Q = new Param();
  type = ''; fftSize = 0; frequencyBinCount = 8;
  connect(n: unknown) { return n; } disconnect() {}
}
const made: Ctx[] = [];
class Ctx {
  state = 'running'; currentTime = 0; destination = new Node_();
  constructor() { made.push(this); }
  createGain() { return new Node_(); } createBiquadFilter() { return new Node_(); }
  createAnalyser() { return new Node_(); } createChannelSplitter() { return new Node_(); }
  createMediaElementSource() { return new Node_(); }
  async suspend() { this.state = 'suspended'; }
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; }
}

const track = (id: string) => ({ id, title: id, artistName: 'a', audioUrl: `blob:${id}`, duration: 60 }) as never;
const playing = new WeakSet<HTMLMediaElement>();

describe('MusicPlayerEngine pause', () => {
  let eng: import('../../lib/music/player').MusicPlayerEngine;
  const decks = () => [...document.querySelectorAll<HTMLAudioElement>('#concord-music-player audio')];

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', Ctx);
    vi.stubGlobal('MediaMetadata', class {});
    const proto = HTMLMediaElement.prototype;
    vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) { return !playing.has(this); });
    vi.spyOn(proto, 'play').mockImplementation(async function (this: HTMLMediaElement) { playing.add(this); });
    vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      if (playing.delete(this)) this.dispatchEvent(new Event('pause'));
    });
    vi.spyOn(proto, 'load').mockImplementation(() => {});
    eng = (await import('../../lib/music/player')).MusicPlayerEngine.getInstance();
    await eng.primeAndPlay(track('one'));
  });
  afterEach(() => { eng.destroy(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

  it('suspends the graph on pause and resumes it on play', async () => {
    expect(made.at(-1)!.state).toBe('running');
    eng.pause();
    expect(made.at(-1)!.state).toBe('suspended');
    await eng.play();
    expect(made.at(-1)!.state).toBe('running');
  });

  it('suspends when the element is paused from outside, such as by the system', () => {
    decks()[0].pause();
    expect(made.at(-1)!.state).toBe('suspended');
  });

  it('stops both tracks when paused during a crossfade', async () => {
    await eng.crossfadeTo(track('two'), 4);
    expect(decks().filter((d) => !d.paused)).toHaveLength(2);
    eng.pause();
    expect(decks().filter((d) => !d.paused)).toHaveLength(0);
    expect(made.at(-1)!.state).toBe('suspended');
    expect(eng.isCrossfading()).toBe(false);
    await eng.play();
    vi.advanceTimersByTime(5000);
    expect(decks().filter((d) => !d.paused)).toHaveLength(1);
    expect(made.at(-1)!.state).toBe('running');
  });

  it('keeps the graph running when a crossfade finishes on its own', async () => {
    await eng.crossfadeTo(track('two'), 4);
    vi.advanceTimersByTime(4000);
    expect(decks().filter((d) => !d.paused)).toHaveLength(1);
    expect(made.at(-1)!.state).toBe('running');
  });
});

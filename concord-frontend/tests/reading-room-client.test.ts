// The Reading Room's own client code: words for refusals, shelf labels, where a
// video plays, and sending a lesson video up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorName, callNumber, cc, clock, isSignedOutError, minutes, pct, pub, registerWords, rx, uploadVideo, videoEmbed, type Post } from '@/components/education/reading/rr';
import { api } from '@/lib/api/client';

const net = vi.hoisted(() => ({ away: false }));
vi.mock('@/lib/airgap', async (o) => ({ ...(await o<typeof import('@/lib/airgap')>()), isAirgapEnabled: () => net.away }));
const answers = (data: unknown) => { api.defaults.adapter = async (config) => ({ data, status: 200, statusText: '', headers: {}, config }); };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); net.away = false; });

describe('answers from the server', () => {
  it('a refusal comes back as words, whichever level it sits at', async () => {
    answers({ ok: false, error: 'submission not found' });
    expect(await rx('register-return')).toEqual({ ok: false, result: null, error: 'That hand-in is no longer here — nothing was changed.' });
    answers({ ok: true, result: { ok: false, error: 'course not found' } });
    expect((await rx('register-board')).error).toBe('That course is no longer here — nothing was changed.');
    expect(registerWords('STATE unavailable')).toMatch(/nothing was changed/);
    answers({ ok: true, result: { n: 1 } });
    expect(await rx('x')).toEqual({ ok: true, result: { n: 1 }, error: null });
  });
  it('a public read says why it failed', async () => {
    answers({ ok: true, courses: [] });
    expect((await pub('/courses')).ok).toBe(true);
    answers({ ok: false, error: 'Not published.' });
    expect((await pub('/courses/1')).error).toBe('Not published.');
    api.defaults.adapter = async () => { throw Object.assign(new Error('x'), { response: { data: { error: 'Gone.' } } }); };
    expect((await pub('/courses/1')).error).toBe('Gone.');
  });
  it('knows a signed-out answer', () => {
    expect(isSignedOutError('Login required')).toBe(true);
    expect(isSignedOutError(null)).toBe(false);
  });
});

it('writes prices, times and shelf labels', () => {
  expect([cc(5), cc(2.5), minutes(45), minutes(60), minutes(95), clock(75), clock(null), pct(0.834), pct(null)])
    .toEqual(['5 CC', '2.50 CC', '45 min', '1 h', '1 h 35 min', '1:15', '0:00', '83%', '—']);
  expect(callNumber({ category: 'baking', level: 'beginner', lessons: 4 })).toBe('BAK · BEG · 04');
  expect(authorName({ author: { label: 'Classmate 2' } } as Post)).toBe('Classmate 2');
  expect(authorName({ author: {} } as Post)).toBe('A learner');
});

it('plays each video in the right place, and none from outside when air-gapped', () => {
  const yt = { kind: 'iframe', src: 'https://www.youtube-nocookie.com/embed/abc' };
  expect(videoEmbed('https://www.youtube.com/watch?v=abc')).toEqual(yt);
  expect(videoEmbed('https://youtube.com/embed/abc')).toEqual(yt);
  expect(videoEmbed('https://youtu.be/abc')).toEqual(yt);
  expect(videoEmbed('https://vimeo.com/123')).toEqual({ kind: 'iframe', src: 'https://player.vimeo.com/video/123' });
  expect(videoEmbed('/api/media/m1').kind).toBe('file');
  net.away = true;
  expect(videoEmbed('https://youtu.be/abc').kind).toBe('offline');
  expect(videoEmbed('/api/media/m1').kind).toBe('file');
});

describe('sending a lesson video', () => {
  const film = new File(['x'], 'loaf.mp4', { type: 'video/mp4' });
  const setup = (seconds: number | null, reply: () => Promise<unknown>) => {
    const sent: string[] = [];
    URL.createObjectURL = () => 'blob:film'; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement) {
      if (seconds === null) { this.onerror?.('bad'); return; }
      Object.defineProperty(this, 'duration', { value: seconds });
      this.onloadedmetadata?.(new Event('loadedmetadata'));
    });
    vi.stubGlobal('fetch', async (url: string) => { sent.push(url); return reply(); });
    return sent;
  };
  it('goes up private, with its length', async () => {
    const sent = setup(12.3456, async () => ({ ok: true, status: 200, json: async () => ({ mediaDTU: { id: 'm1' } }) }));
    expect(await uploadVideo(film, 'Loaf')).toEqual({ ok: true, mediaId: 'm1' });
    const q = new URLSearchParams(sent[0].split('?')[1]);
    expect([q.get('privacy'), q.get('duration'), q.get('title')]).toEqual(['private', '12.346', 'Loaf']);
  });
  it('explains what went wrong', async () => {
    expect(await uploadVideo(new File(['x'], 'a.txt', { type: 'text/plain' }), 'A')).toMatchObject({ ok: false, error: expect.stringMatching(/video file/) });
    setup(null, async () => ({ ok: false, status: 413, json: async () => { throw new Error('no body'); } }));
    expect(await uploadVideo(film, 'Loaf')).toEqual({ ok: false, error: 'That video is too large for one upload.' });
    setup(1, async () => { throw new Error('cut'); });
    expect(await uploadVideo(film, 'Loaf')).toMatchObject({ error: expect.stringMatching(/interrupted/) });
  });
});

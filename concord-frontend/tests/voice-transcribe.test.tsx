/**
 * Voice — record or upload a take, then Whisper fills the transcript.
 * Pins: timecodes only come from Whisper's own stamps; plain text stays
 * untimed; a server without Whisper says so and fills nothing; the audio
 * sent is 16 kHz mono WAV made from the real take.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { post: vi.fn(() => Promise.resolve({ data: {} })) } }));
vi.mock('@/lib/voice/audio-features', () => ({ captureVoiceFeatureVector: vi.fn(() => Promise.resolve(null)) }));

import Spectrograph, { whisperToLines } from '@/components/voice/Spectrograph';

const ok = (result: any) => Promise.resolve({ data: { ok: true, result: { ok: true, result } } });
const board = { recordings: [], sharedWithMe: [], liveSessions: [], meetings: [], voicePrints: [] };

const SAMPLES = 32000; // 2 s at 16 kHz
class FakeAudioContext {
  async decodeAudioData() {
    const data = new Float32Array(SAMPLES).map((_, i) => Math.sin(i / 10) * 0.5);
    return { duration: 2, getChannelData: () => data } as any;
  }
  close() { return Promise.resolve(); }
}
class FakeOfflineAudioContext {
  destination = {};
  constructor(public channels: number, public length: number, public sampleRate: number) {}
  createBufferSource() { return { buffer: null, connect() {}, start() {} }; }
  async startRendering() { return { getChannelData: () => new Float32Array(this.length) } as any; }
}

let sent: { url: string; type?: string; size?: number }[] = [];
function mockFetch(transcribeBody: any, status = 200) {
  sent = [];
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const u = String(url);
    sent.push({ url: u, type: init?.headers?.['Content-Type'], size: init?.body?.size });
    if (u.startsWith('/api/media/upload-raw')) {
      return new Response(JSON.stringify({ mediaDTU: { id: 'm9' } }), { status: 200 });
    }
    return new Response(JSON.stringify(transcribeBody), { status });
  }) as any;
}

async function uploadTake() {
  render(<Spectrograph />);
  fireEvent.click(await screen.findByRole('button', { name: 'Record', exact: true }));
  fireEvent.click(await screen.findByLabelText(/Everyone here knows we're recording/));
  const file = new File([new Uint8Array(64)], 'take.webm', { type: 'audio/webm' });
  fireEvent.change(screen.getByLabelText('Upload audio file'), { target: { files: [file] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Transcribe with Whisper' }));
}

beforeEach(() => {
  (window as any).AudioContext = FakeAudioContext;
  (window as any).OfflineAudioContext = FakeOfflineAudioContext;
  lensRun.mockReset();
  lensRun.mockImplementation((spec: any) => (spec.action === 'strip-board' ? ok(board) : ok({})));
});
afterEach(() => { delete (window as any).AudioContext; delete (window as any).OfflineAudioContext; });

describe('whisperToLines', () => {
  it('keeps Whisper timecodes as timed lines', () => {
    const r = whisperToLines('[00:00:00.000 --> 00:00:03.000]  We ship Friday.\n[00:01:05.120 --> 00:01:08.000]  I will check the feed.');
    expect(r).toEqual({ mode: 'timed', lines: '0:00 Speaker 1: We ship Friday.\n1:05 Speaker 1: I will check the feed.' });
  });
  it('plain text stays untimed, with no invented timecodes', () => {
    const r = whisperToLines('We ship Friday.\nI will check the feed.');
    expect(r).toEqual({ mode: 'untimed', lines: 'Speaker 1: We ship Friday.\nSpeaker 1: I will check the feed.' });
  });
});

describe('Transcribe with Whisper', () => {
  it('sends a 16 kHz WAV of the take and fills timed lines from the reply', async () => {
    mockFetch({ ok: true, transcript: '[00:00:00.000 --> 00:00:02.000]  Ship it Friday.' });
    await uploadTake();
    await waitFor(() => expect((screen.getByLabelText(/Transcript lines/) as HTMLTextAreaElement).value)
      .toBe('0:00 Speaker 1: Ship it Friday.'));
    expect((screen.getByLabelText('Timing mode') as HTMLSelectElement).value).toBe('timed');
    const tx = sent.find((s) => s.url === '/api/voice/transcribe-raw')!;
    expect(tx.type).toBe('audio/wav');
    expect(tx.size).toBe(44 + SAMPLES * 2);
    expect(screen.getByText(/its own timecodes/)).toBeTruthy();
  });

  it('a server without Whisper says so and fills nothing', async () => {
    mockFetch({ ok: false, error: 'Whisper not configured. Set WHISPER_CPP_BIN env var.' });
    await uploadTake();
    expect(await screen.findByText(/Transcription is not set up on this server yet/)).toBeTruthy();
    expect((screen.getByLabelText(/Transcript lines/) as HTMLTextAreaElement).value).toBe('');
  });
});

describe('deletes ask first, on the page', () => {
  it('strip delete needs a second press; Keep it cancels', async () => {
    const rec = {
      id: 'rec1', title: 'Planning', folder: 'All recordings', durationSec: null, createdAt: '2026-12-24T12:00:00Z',
      timing: { kind: 'untimed', source: 'untimed transcript entered by you' }, consent: { confirmed: true, at: '2026-12-24T12:00:00Z' },
      hasAudio: false, audio: null, stripNote: 'Untimed.', segments: [], summary: null, translations: [], talkTime: null, wordShare: [], share: null,
    };
    lensRun.mockImplementation((spec: any) => (spec.action === 'strip-board' ? ok({ ...board, recordings: [rec] }) : ok({})));
    render(<Spectrograph />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open strip Planning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete strip' }));
    expect(lensRun.mock.calls.some(([s]) => s.action === 'recording-delete')).toBe(false);
    const ask = screen.getByRole('alertdialog', { name: 'Delete Planning?' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(ask.isConnected).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete strip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete strip' }));
    await waitFor(() => expect(lensRun.mock.calls.some(([s]) => s.action === 'recording-delete')).toBe(true));
  });

  it('the audio picker is a real, focusable file input once consent is ticked', async () => {
    render(<Spectrograph />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record', exact: true }));
    const input = (await screen.findByLabelText('Upload audio file')) as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(input.className).toContain('sr-only');
    fireEvent.click(screen.getByLabelText(/Everyone here knows we're recording/));
    expect(input.disabled).toBe(false);
  });
});

describe('action items reach Productivity', () => {
  it('Add to Productivity files a from-voice to-do and links there', async () => {
    const rec = {
      id: 'rec1', title: 'Planning', folder: 'All recordings', durationSec: 60, createdAt: '2026-12-24T12:00:00Z',
      timing: { kind: 'timed', source: 'timecodes entered by you' }, consent: { confirmed: true, at: '2026-12-24T12:00:00Z' },
      hasAudio: false, audio: null, stripNote: 'Bands from stated timecodes.',
      segments: [{ id: 's1', speaker: 'Dana', text: 'I will book the van.', startSec: 0, highlighted: false, speakerSource: null, hasVector: false }],
      summary: { keyPoints: [], actionItems: [{ text: 'I will book the van.', speaker: 'Dana' }], speakers: ['Dana'], composedAt: '2026-12-24T12:05:00Z' },
      translations: [], talkTime: [{ speaker: 'Dana', seconds: 60, share: 100 }], wordShare: [], share: null,
    };
    lensRun.mockImplementation((spec: any) => (spec.action === 'strip-board' ? ok({ ...board, recordings: [rec] }) : ok({ task: { id: 't1' } })));
    render(<Spectrograph />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add “I will book the van.” to Productivity as a to-do' }));
    expect(await screen.findByRole('link', { name: 'Added to Productivity' })).toHaveAttribute('href', '/lenses/productivity');
    const call = lensRun.mock.calls.find(([s]) => s.action === 'task-add')![0];
    expect(call).toMatchObject({ domain: 'productivity', inlineError: true, input: { labels: ['from-voice'] } });
    expect(call.input.content).toContain('I will book the van.');
  });
});

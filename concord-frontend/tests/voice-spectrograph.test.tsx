/**
 * Voice — The Sound Spectrograph frontend pins (approved look
 * 2026-12-22 17:35 ET). Rooms once; strip only from stored peaks or
 * stated timecodes; untimed gets no strip; consent before record;
 * talk time reconciles; voiceprint consent words; sharing notifies
 * nobody; summary labelled deterministic vs AI opt-in.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({
  lensRun,
  api: { post: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('@/lib/voice/audio-features', () => ({
  captureVoiceFeatureVector: vi.fn(() => Promise.resolve(null)),
}));

import Spectrograph from '@/components/voice/Spectrograph';

const ok = (result: any, note?: string) =>
  Promise.resolve({ data: { ok: true, result: { ok: true, result, note } } });

const timed = {
  id: 'rec1', title: 'Planning — paper feed', folder: 'All recordings', durationSec: 100,
  createdAt: '2026-12-24T12:00:00Z',
  timing: { kind: 'timed', source: 'timecodes entered by you' },
  consent: { confirmed: true, at: '2026-12-24T12:00:00Z', note: "Everyone here knows we're recording" },
  hasAudio: true,
  audio: { mediaId: 'm1', waveform: [0.2, 0.9, 0.4, 0.3, 0.2, 0.1, 0.2, 0.3], durationSec: 100, mimeType: 'audio/wav', filename: 'take.wav' },
  stripNote: 'Strip drawn from stored audio peaks. Speaker bands from stated timecodes.',
  segments: [
    { id: 's1', speaker: 'Dana', text: 'We will ship the strip on Friday.', startSec: 0, highlighted: true, speakerSource: null, hasVector: false },
    { id: 's2', speaker: 'Jonas', text: 'I will check the paper feed.', startSec: 58, highlighted: false, speakerSource: null, hasVector: false },
  ],
  summary: {
    keyPoints: ['We will ship the strip on Friday.'],
    actionItems: [{ text: 'We will ship the strip on Friday.', speaker: 'Dana' }],
    speakers: ['Dana', 'Jonas'], composedAt: '2026-12-24T12:05:00Z',
  },
  translations: [],
  talkTime: [
    { speaker: 'Dana', seconds: 58, share: 58 },
    { speaker: 'Jonas', seconds: 42, share: 42 },
  ],
  wordShare: [
    { speaker: 'Dana', words: 7, share: 58.3 },
    { speaker: 'Jonas', words: 5, share: 41.7 },
  ],
  share: { collaborators: ['user_b'], commentCount: 1, comments: [{ id: 'c1', segmentId: 's1', body: 'Friday works.', createdAt: '2026-12-24T13:00:00Z' }] },
};
const untimed = {
  id: 'rec2', title: 'Field notes', folder: 'All recordings', durationSec: null,
  createdAt: '2026-12-23T12:00:00Z',
  timing: { kind: 'untimed', source: 'untimed transcript entered by you' },
  consent: { confirmed: true, at: '2026-12-23T12:00:00Z' },
  hasAudio: false, audio: null,
  stripNote: 'Untimed transcript — no strip, no timecodes invented.',
  segments: [
    { id: 's3', speaker: 'Dana', text: 'Four words spoken here today.', startSec: null, highlighted: false, speakerSource: null, hasVector: false },
    { id: 's4', speaker: 'Jonas', text: 'Two words.', startSec: null, highlighted: false, speakerSource: null, hasVector: false },
  ],
  summary: null, translations: [], talkTime: null,
  wordShare: [
    { speaker: 'Dana', words: 5, share: 71.4 },
    { speaker: 'Jonas', words: 2, share: 28.6 },
  ],
  share: null,
};
const board = {
  recordings: [timed, untimed],
  sharedWithMe: [{ recordingId: 'rec9', title: 'Shared planning', createdAt: '2026-12-22T12:00:00Z', segmentCount: 1, commentCount: 0, timing: { kind: 'timed' }, hasAudio: false }],
  liveSessions: [],
  meetings: [{ id: 'mt1', title: 'Planning review', startAt: '2026-12-29T15:00:00Z', durationMin: 30, botStatus: 'scheduled' }],
  voicePrints: [{ id: 'vp1', name: 'Dana', sampleCount: 2, dimensions: 5, createdAt: '2026-12-20T12:00:00Z', updatedAt: '2026-12-21T12:00:00Z', consent: { confirmed: true, at: '2026-12-20T12:00:00Z' } }],
  note: 'Strips are drawn only from stored audio peaks or stated timecodes.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((spec: any) => {
    const name = spec.action;
    if (name === 'strip-board') return ok(board);
    if (name === 'strip-shared-detail') return ok({
      recording: { ...timed, id: 'rec9', title: 'Shared planning', share: { collaborators: [], collaboratorCount: 1, commentCount: 0, comments: [] } },
      isOwner: false,
    });
    return ok({});
  });
});

describe('Voice Spectrograph', () => {
  it('rooms once; timed strip peaks + talk time 58/42 sums 100; summary labelled', async () => {
    render(<Spectrograph />);
    expect((await screen.findAllByText('Planning — paper feed')).length).toBeGreaterThanOrEqual(2);
    for (const label of ['Strips', 'Record', 'Shared with me (1)', 'Speakers']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.getByText(/Strip drawn from stored audio peaks/)).toBeTruthy();
    expect(screen.getByText(/0:58 · 58%/)).toBeTruthy();
    expect(screen.getByText(/0:42 · 42%/)).toBeTruthy();
    expect(screen.getByText(/Deterministic extractive summary/)).toBeTruthy();
    expect(screen.getByText(/owner not assigned by Concord/)).toBeTruthy();
    expect(screen.getByText(/Voiceprint — agreed/)).toBeTruthy();
    expect(screen.getByText(/not enrolled, never matched/)).toBeTruthy();
  });

  it('untimed strip: no strip, no timecodes, word share not talk time', async () => {
    render(<Spectrograph />);
    await screen.findAllByText('Planning — paper feed');
    fireEvent.click(screen.getByRole('button', { name: 'Open strip Field notes' }));
    expect(screen.getByText('Untimed — no audio / No strip')).toBeTruthy();
    expect(screen.getByText(/Word share — untimed, not talk time/)).toBeTruthy();
    expect(screen.getByText(/5 words · 71.4%/)).toBeTruthy();
    expect(screen.queryByText(/Talk time — segment spans/)).toBeNull();
  });

  it('record room: consent gate + Chrome/Google + server disclosure, bot honesty', async () => {
    render(<Spectrograph />);
    await screen.findAllByText('Planning — paper feed');
    fireEvent.click(screen.getByRole('button', { name: 'Record', exact: true }));
    expect(await screen.findByText(/Everyone here knows we're recording/)).toBeTruthy();
    expect(screen.getByText(/Chrome that can send speech to Google/)).toBeTruthy();
    expect(screen.getByText(/private media/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Record with microphone/ })).toBeDisabled();
    expect(screen.getByText(/No bot joins your external meeting/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Everyone here knows we're recording/));
    expect(screen.getByRole('button', { name: /Record with microphone/ })).not.toBeDisabled();
  });

  it('shared room opens collaborator strip; speakers consent + threshold honesty', async () => {
    render(<Spectrograph />);
    await screen.findAllByText('Planning — paper feed');
    fireEvent.click(screen.getByRole('button', { name: 'Shared with me (1)' }));
    expect(await screen.findByText(/Concord sent no invitation/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open shared strip Shared planning' }));
    expect(await screen.findByText(/you cannot edit the owner's transcript|Comment on selected line/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Speakers' }));
    expect(await screen.findByText(/nearest enrolled print within distance 0.35/)).toBeTruthy();
    expect(screen.getByText(/not identity proof/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Enroll voice/ })).toBeDisabled();
  });
  it('every call is an inlineError spec (refusals in words, no raw toast)', async () => {
    render(<Spectrograph />);
    await screen.findAllByText('Planning — paper feed');
    fireEvent.click(screen.getByRole('button', { name: 'Speakers' }));
    expect(lensRun.mock.calls.length).toBeGreaterThan(0);
    for (const [spec] of lensRun.mock.calls) {
      expect(spec).toMatchObject({ domain: 'voice', inlineError: true });
      expect(typeof spec.action).toBe('string');
    }
  });
});

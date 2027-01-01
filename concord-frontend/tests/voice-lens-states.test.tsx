/**
 * /lenses/voice — four-UX-state contract for the Voice Spectrograph
 * lens (approved 2026-12-22). Pins genuine loading / error (working
 * Retry) / empty (Record CTA) / populated states against its real
 * backend channel: lensRun('voice', 'strip-board'). A failed board
 * surfaces role=alert + Retry, never a blank "no strips" cabinet.
 * No fabricated data — states driven by mocked strip-board payloads
 * in the exact shape the macro returns.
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

const ok = (result: any) => Promise.resolve({ data: { ok: true, result: { ok: true, result } } });
const emptyBoard = { recordings: [], sharedWithMe: [], liveSessions: [], meetings: [], voicePrints: [] };
const populatedBoard = {
  ...emptyBoard,
  recordings: [{
    id: 'rec1', title: 'Planning — paper feed', folder: 'All recordings', durationSec: 100,
    createdAt: '2026-12-24T12:00:00Z',
    timing: { kind: 'timed', source: 'timecodes entered by you' },
    consent: { confirmed: true, at: '2026-12-24T12:00:00Z' },
    hasAudio: false, audio: null,
    stripNote: 'No stored audio — bands drawn from stated timecodes only, no spectrogram burn.',
    segments: [{ id: 's1', speaker: 'Dana', text: 'We will ship Friday.', startSec: 0, highlighted: false, speakerSource: null, hasVector: false }],
    summary: null, translations: [],
    talkTime: [{ speaker: 'Dana', seconds: 100, share: 100 }],
    wordShare: [{ speaker: 'Dana', words: 4, share: 100 }],
    share: null,
  }],
};

beforeEach(() => { lensRun.mockReset(); });

describe('voice spectrograph four states', () => {
  it('loading is role=status', () => {
    lensRun.mockImplementation(() => new Promise(() => {}));
    render(<Spectrograph />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByText(/Threading the paper strip/)).toBeTruthy();
  });

  it('error is role=alert with a working Retry', async () => {
    lensRun.mockRejectedValueOnce(new Error('board unavailable'));
    lensRun.mockImplementation((spec: any) =>
      spec.action === 'strip-board' ? ok(emptyBoard) : ok({}));
    render(<Spectrograph />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/board unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/The paper strip is blank/)).toBeTruthy();
  });

  it('empty state offers Record, claims no strips', async () => {
    lensRun.mockImplementation((spec: any) =>
      spec.action === 'strip-board' ? ok(emptyBoard) : ok({}));
    render(<Spectrograph />);
    expect(await screen.findByText(/The paper strip is blank/)).toBeTruthy();
    expect(screen.getByText(/No recordings yet/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/invented audio|honestly strip-less/);
    expect(screen.getAllByRole('button', { name: /Record/ }).length).toBeGreaterThanOrEqual(1);
  });

  it('populated state reads strip-board on the voice domain', async () => {
    lensRun.mockImplementation((spec: any) =>
      spec.action === 'strip-board' ? ok(populatedBoard) : ok({}));
    render(<Spectrograph />);
    expect((await screen.findAllByText('Planning — paper feed')).length).toBeGreaterThanOrEqual(2);
    expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'voice', action: 'strip-board', inlineError: true });
    expect(screen.getByText(/bands drawn from stated timecodes only/)).toBeTruthy();
  });

  it('one Record room owns recording — no floating Start recording button covers the strip', async () => {
    // Main's booth fix intent, Spectrograph form: the Record room is
    // the single recording entry; no second floating record control.
    lensRun.mockImplementation((spec: any) =>
      spec.action === 'strip-board' ? ok(populatedBoard) : ok({}));
    const { queryByTitle } = render(<Spectrograph />);
    await screen.findAllByText('Planning — paper feed');
    expect(queryByTitle('Start recording')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Record', exact: true })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Record', exact: true }));
    expect(queryByTitle('Start recording')).toBeNull();
  });
});


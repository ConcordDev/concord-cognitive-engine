/**
 * Record (fake MediaRecorder) → stop persists the media id on the take →
 * reload (new mount, session blob gone) → Play points an <audio> at
 * /api/media/:id/stream and advances currentTime.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const store = vi.hoisted(() => {
  const state: { items: Array<Record<string, unknown>> } = { items: [] };
  return {
    state,
    create: vi.fn(async (input: { title?: string; data?: Record<string, unknown> }) => {
      state.items = [{
        id: 'artifact-take-1',
        title: input.title || 'Take',
        data: input.data,
        meta: { tags: [], status: 'ready', visibility: 'private' },
        createdAt: '2026-10-11T00:00:00.000Z',
        updatedAt: '2026-10-11T00:00:00.000Z',
        version: 1,
      }];
      return {};
    }),
  };
});

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: store.state.items,
    total: store.state.items.length,
    isLoading: false,
    isError: false,
    error: null,
    isSeeding: false,
    refetch: vi.fn(),
    create: (input: { title?: string; data?: Record<string, unknown> }) => store.create(input),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/voice/VoiceRecorder', () => ({ VoiceRecorder: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('@/store/ui', () => ({
  useUIStore: { getState: () => ({ addToast: vi.fn() }) },
}));

import { api } from '@/lib/api/client';
import { VoiceBoothPanel } from '@/components/voice/VoiceBoothPanel';

class FakeMediaRecorder {
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {}
  stop() {
    const data = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: 'audio/webm' });
    this.ondataavailable?.({ data });
    this.onstop?.();
  }
}

const uploads: Array<Record<string, unknown>> = [];
let originalPlay: typeof HTMLMediaElement.prototype.play;

beforeEach(() => {
  store.state.items = [];
  store.create.mockClear();
  uploads.length = 0;
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      }),
    },
  });
  vi.spyOn(api, 'post').mockImplementation(async (url: string, body?: unknown) => {
    if (url === '/api/media/upload') {
      uploads.push((body || {}) as Record<string, unknown>);
      return { data: { ok: true, mediaDTU: { id: 'media-take-1' } } };
    }
    return { data: {} };
  });
  originalPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    Object.defineProperty(this, 'currentTime', { configurable: true, writable: true, value: 0.5 });
    Object.defineProperty(this, 'paused', { configurable: true, writable: true, value: false });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
});

afterEach(() => {
  cleanup();
  HTMLMediaElement.prototype.play = originalPlay;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('voice take playback after reload', () => {
  it('records fake media, reloads, and plays the owner stream', async () => {
    const first = render(<VoiceBoothPanel />);
    expect(screen.getAllByRole('button', { name: 'Record' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Record' })[0]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Stop' }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('button', { name: 'Stop' })[0]);

    await waitFor(() => expect(store.create).toHaveBeenCalled());
    const saved = store.create.mock.calls[0][0] as { data: { mediaId?: string } };
    expect(saved.data.mediaId).toBe('media-take-1');
    expect(uploads[0]?.privacy).toBe('private');
    expect(typeof uploads[0]?.data).toBe('string');
    expect(String(uploads[0]?.data).length).toBeGreaterThan(0);

    first.unmount();
    render(<VoiceBoothPanel />);
    expect(await screen.findByText('Take 1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const audio = document.querySelector('audio');
    expect(audio).toBeTruthy();
    expect(audio!.getAttribute('src') || audio!.src).toContain('/api/media/media-take-1/stream');
    expect(audio!.currentTime).toBeGreaterThan(0);
  });
  it('a preset sets the whole chain, one effect can be switched on its own, and a take can be renamed and marked best', async () => {
    store.state.items = [{ id: 'take-9', title: 'Rough', data: { number: 1, name: 'Rough', duration: 3, waveformHeights: [0.2, 0.6, 0.4], transcript: null, isBest: false, starred: false, createdAt: '2026-10-11T00:00:00.000Z' }, meta: { tags: [], status: 'ready', visibility: 'private' }, createdAt: '2026-10-11T00:00:00.000Z', updatedAt: '2026-10-11T00:00:00.000Z', version: 1 }];
    render(<VoiceBoothPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'raw' }));
    const chain = () => screen.getAllByRole('button', { name: /effect — / });
    expect(chain().every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    fireEvent.click(chain()[0]);
    expect(chain().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', ...chain().slice(1).map(() => 'false')]);
    fireEvent.click(screen.getByRole('button', { name: 'broadcast' }));
    expect(chain().some((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('Rough'), { target: { value: 'Chorus' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getAllByText('Chorus').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Award' }));
    expect(screen.getByText('Best')).toBeInTheDocument();
  });
});

describe('microphone picker', () => {
  it('shows "Allow microphone" until permission, then the real devices, and records from the one picked', async () => {
    let allowed = false;
    const getUserMedia = vi.fn(async () => { allowed = true; return { getTracks: () => [{ stop: vi.fn() }] }; });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia,
        enumerateDevices: vi.fn(async () => (allowed
          ? [{ kind: 'audioinput', deviceId: 'usb-1', label: 'USB Mic' }, { kind: 'audioinput', deviceId: 'int-1', label: 'MacBook Microphone' }]
          : [{ kind: 'audioinput', deviceId: '', label: '' }])),
      },
    });
    render(<VoiceBoothPanel />);
    const allow = await screen.findByTestId('voice-allow-mic');
    expect(allow.textContent).toBe('Allow microphone');
    expect(screen.queryByText('Built-in Microphone')).toBeNull();
    fireEvent.click(allow);
    const picker = await screen.findByRole('combobox', { name: 'Microphone' });
    expect(Array.from((picker as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(['USB Mic', 'MacBook Microphone']);
    fireEvent.change(picker, { target: { value: 'int-1' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Record' })[0]);
    await waitFor(() => expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'int-1' } } }));
  });
});

describe('upload a recording', () => {
  it('turns an audio file into a private take named after the file, and refuses a non-audio file', async () => {
    render(<VoiceBoothPanel />);
    const input = await screen.findByTestId('voice-upload-input');
    expect((input as HTMLInputElement).accept).toBe('audio/*');
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' })] } });
    expect(store.create).not.toHaveBeenCalled();
    const file = new File([Uint8Array.from([1, 2, 3, 4])], 'Podcast intro.m4a', { type: 'audio/mp4' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(store.create).toHaveBeenCalled());
    const saved = store.create.mock.calls[0][0] as { title: string; data: { mediaId?: string; name: string } };
    expect(saved.title).toBe('Podcast intro');
    expect(saved.data.mediaId).toBe('media-take-1');
    expect(uploads[0]?.privacy).toBe('private');
    expect(uploads[0]?.mimeType).toBe('audio/mp4');
    expect(uploads[0]?.originalFilename).toBe('Podcast intro.m4a');
  });
});

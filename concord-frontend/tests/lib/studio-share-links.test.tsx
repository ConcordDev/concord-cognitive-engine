import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api, lensRun: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/common/Toasts', () => ({ showToast: toast }));

import {
  createSoundLink, fetchSharedSound, formatDuration, formatSize, listSoundLinks, soundLinkUrl, stopSoundLink,
} from '@/lib/daw/share-links';
import { LibraryRow } from '@/components/studio/daw/BrowserPanel';
import SharedSoundView from '@/components/share/SharedSoundView';

const TOKEN = 'MX97CmVooaSxzJdRUsiNL7tf';
const item = { id: 'dtu_beat', title: 'Night Drive', kind: 'audio', bpm: 92, key: null, url: '/api/artifact/dtu_beat/download' };

function res(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => { api.post.mockReset(); api.get.mockReset(); api.delete.mockReset(); toast.mockReset(); });

describe('share link client', () => {
  it('builds the public page address', () => {
    expect(soundLinkUrl(TOKEN, 'https://concord-os.org')).toBe(`https://concord-os.org/share/sound/${TOKEN}`);
  });

  it('makes, lists and stops links through the studio routes', async () => {
    api.post.mockResolvedValue({ data: { ok: true, token: TOKEN, createdAt: '2026-12-11T12:00:00.000Z' } });
    expect(await createSoundLink('dtu_beat')).toEqual({ token: TOKEN, dtuId: 'dtu_beat', createdAt: '2026-12-11T12:00:00.000Z' });
    expect(api.post).toHaveBeenCalledWith('/api/studio/shares', { dtuId: 'dtu_beat' });

    api.get.mockResolvedValue({ data: { ok: true, links: [{ token: TOKEN, dtuId: 'dtu_beat', createdAt: 'x' }] } });
    expect((await listSoundLinks()).get('dtu_beat')?.token).toBe(TOKEN);
    api.get.mockRejectedValue(new Error('401'));
    expect((await listSoundLinks()).size).toBe(0);

    api.delete.mockResolvedValue({ data: { ok: true } });
    await stopSoundLink(TOKEN);
    expect(api.delete).toHaveBeenCalledWith(`/api/studio/shares/${TOKEN}`);
  });

  it('passes on the server’s reason when a link can’t be made', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('409'), { response: { data: { error: 'for_sale', message: 'This sound is for sale, so share its store page instead of a free link.' } } }));
    await expect(createSoundLink('dtu_beat')).rejects.toThrow('This sound is for sale');
  });

  it('reads a link without the session and tells a stopped link from a wrong one', async () => {
    const sound = { title: 'Night Drive', audioUrl: `/api/studio/shared/${TOKEN}/audio` };
    const ok = vi.fn().mockResolvedValue(res(200, { ok: true, sound }));
    expect(await fetchSharedSound(TOKEN, ok)).toEqual({ ok: true, sound });
    expect(ok).toHaveBeenCalledWith(`/api/studio/shared/${TOKEN}`, { credentials: 'omit' });
    expect(await fetchSharedSound(TOKEN, vi.fn().mockResolvedValue(res(410, { ok: false })))).toEqual({ ok: false, reason: 'gone' });
    expect(await fetchSharedSound(TOKEN, vi.fn().mockResolvedValue(res(404, { ok: false })))).toEqual({ ok: false, reason: 'missing' });
    expect(await fetchSharedSound(TOKEN, vi.fn().mockRejectedValue(new TypeError('offline')))).toEqual({ ok: false, reason: 'network' });
  });

  it('formats length and size for the page', () => {
    expect(formatDuration(187.4)).toBe('3:07');
    expect(formatDuration(null)).toBeNull();
    expect(formatSize(4_404_019)).toBe('4.2 MB');
    expect(formatSize(2048)).toBe('2 KB');
  });
});

describe('library row link button', () => {
  it('makes a link, copies it and shows it with a way to stop sharing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.post.mockResolvedValue({ data: { ok: true, token: TOKEN, createdAt: 'x' } });
    api.delete.mockResolvedValue({ data: { ok: true } });
    const changes: unknown[] = [];
    const { rerender } = render(<LibraryRow item={item} onPlace={() => {}} link={null} onLinkChange={(l) => changes.push(l)} />);
    const btn = screen.getByRole('button', { name: 'Public link for Night Drive' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    await act(async () => { fireEvent.click(btn); });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/share/sound/${TOKEN}`));
    expect(changes[0]).toEqual({ token: TOKEN, dtuId: 'dtu_beat', createdAt: 'x' });
    expect(toast).toHaveBeenCalledWith('success', expect.stringContaining('Anyone with it can listen'));

    rerender(<LibraryRow item={item} onPlace={() => {}} link={changes[0] as never} onLinkChange={(l) => changes.push(l)} />);
    expect(screen.getByRole('button', { name: 'Public link for Night Drive' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('textbox', { name: 'Link for Night Drive' }) as HTMLInputElement).value).toContain(`/share/sound/${TOKEN}`);
    await act(async () => { fireEvent.click(screen.getByTestId('studio-library-link-stop')); });
    expect(api.delete).toHaveBeenCalledWith(`/api/studio/shares/${TOKEN}`);
    expect(changes.at(-1)).toBeNull();
  });

  it('shows the server’s reason when a sound can’t be shared', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('409'), { response: { data: { message: 'Only audio and MIDI files can be shared this way.' } } }));
    render(<LibraryRow item={item} onPlace={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Public link for Night Drive' })); });
    expect(toast).toHaveBeenCalledWith('error', 'Only audio and MIDI files can be shared this way.');
    expect(screen.queryByTestId('studio-library-link-panel')).toBeNull();
  });
});

describe('public sound page', () => {
  it('plays and downloads the shared sound', async () => {
    const sound = {
      title: 'Night Drive', mimeType: 'audio/mpeg', sizeBytes: 4_404_019, durationSec: 187, bpm: 92, key: 'A minor', tags: [],
      sharedAt: 'x', audioUrl: `/api/studio/shared/${TOKEN}/audio`, downloadUrl: `/api/studio/shared/${TOKEN}/audio?download=1`,
    };
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(res(200, { ok: true, sound }));
    try {
      render(<SharedSoundView token={TOKEN} />);
      expect(await screen.findByRole('heading', { name: 'Night Drive' })).toBeTruthy();
      expect(screen.getByText('92 BPM · A minor · 3:07 · 4.2 MB')).toBeTruthy();
      expect(screen.getByLabelText('Play Night Drive').getAttribute('src')).toBe(sound.audioUrl);
      expect(screen.getByTestId('shared-sound-download').getAttribute('href')).toBe(sound.downloadUrl);
    } finally {
      spy.mockRestore();
    }
  });

  it('says plainly when the owner stopped sharing', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(res(410, { ok: false, error: 'link_revoked' }));
    try {
      render(<SharedSoundView token={TOKEN} />);
      expect((await screen.findByTestId('shared-sound-error')).textContent).toContain('stopped sharing');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('middleware', () => {
  it('lets a visitor with no account open a sound link', async () => {
    const redirect = vi.fn((url: URL) => ({ type: 'redirect', url: url.toString(), headers: { set: () => {} } }));
    const next = vi.fn(() => ({ type: 'next', headers: { set: () => {}, get: () => undefined } }));
    vi.doMock('next/server', () => ({ NextResponse: { redirect, next } }));
    vi.resetModules();
    const { middleware } = await import('@/middleware');
    const path = `/share/sound/${TOKEN}`;
    (middleware as unknown as (r: unknown) => unknown)({
      nextUrl: { pathname: path, search: '', clone: () => new URL(`http://localhost:3000${path}`) },
      url: `http://localhost:3000${path}`,
      headers: new Headers(),
      cookies: { has: () => false, get: () => undefined },
    });
    expect(redirect.mock.calls.some(([u]) => (u as URL).pathname === '/login')).toBe(false);
    expect(next).toHaveBeenCalled();
    vi.doUnmock('next/server');
  });
});

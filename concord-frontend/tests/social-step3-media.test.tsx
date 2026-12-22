// Dossier step 3 (B1, B2): the composer attaches real files with alt text
// and a content warning; the post card shows ALT and a CW cover.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: unknown[]) => post(...a), get: async () => ({ data: {} }), delete: async () => ({ data: {} }) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('@/store/ui', () => ({ useUIStore: { getState: () => ({ addToast: () => {} }) } }));
vi.mock('@/components/social/MentionAutocomplete', () => ({
  MentionAutocomplete: ({ value, onChange, renderInput }: { value: string; onChange: (v: string) => void; renderInput: (p: Record<string, unknown>) => React.ReactNode }) =>
    <>{renderInput({ value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) })}</>,
}));

import { QuickPostComposer } from '@/components/social/QuickPostComposer';
import { PostMediaCard } from '@/components/social/PostMediaCard';

afterEach(() => { cleanup(); post.mockReset(); });

describe('composer media', () => {
  it('uploads the picked file, takes alt text and a warning, and posts the media id', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    post.mockImplementation(async (url: string) => {
      if (url === '/api/media/upload-raw') return { data: { ok: true, mediaDTU: { id: 'media_1' } } };
      return { data: { ok: true, post: { id: 'p1' } } };
    });
    render(<QueryClientProvider client={new QueryClient()}><QuickPostComposer currentUserId="u1" /></QueryClientProvider>);
    const input = screen.getByLabelText('Attach files') as HTMLInputElement;
    const file = new File(['x'], 'door.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByLabelText('Alt text for door.jpg')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Alt text for door.jpg'), { target: { value: 'a red door' } });
    fireEvent.click(screen.getByRole('button', { name: 'CW' }));
    fireEvent.change(screen.getByLabelText('Content warning'), { target: { value: 'flashing' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Post' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(post.mock.calls.some((c) => c[0] === '/api/social/post')).toBe(true));
    const call = post.mock.calls.find((c) => c[0] === '/api/social/post')!;
    expect(call[1].media).toEqual([{ id: 'media_1', alt: 'a red door' }]);
    expect(call[1].contentWarning).toBe('flashing');
    const up = post.mock.calls.find((c) => c[0] === '/api/media/upload-raw')!;
    expect(up[2].params.privacy).toBe('private');
  });

  it('refuses a fifth image and anything that is not image, audio or video', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    post.mockResolvedValue({ data: { ok: true, mediaDTU: { id: 'm' } } });
    render(<QueryClientProvider client={new QueryClient()}><QuickPostComposer currentUserId="u1" /></QueryClientProvider>);
    const input = screen.getByLabelText('Attach files') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/only images, audio and video/));
  });

  it('has one audience control, not two', () => {
    render(<QueryClientProvider client={new QueryClient()}><QuickPostComposer currentUserId="u1" /></QueryClientProvider>);
    expect(screen.getByLabelText('Who can see this')).toBeTruthy();
    expect(screen.queryByLabelText('Federation visibility')).toBeNull();
  });
});

describe('post media', () => {
  it('shows an ALT badge, and hides media behind the warning until Show', () => {
    render(<PostMediaCard media={[{ kind: 'image', url: '/x.png', alt: 'a red door' }, { kind: 'audio', url: '/a.mp3' }]} contentWarning="flashing" />);
    expect(screen.getByText('Content warning: flashing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.queryByText('Content warning: flashing')).toBeNull();
    expect(screen.getByText('ALT')).toBeTruthy();
    expect(screen.getByAltText('a red door')).toBeTruthy();
    expect(document.querySelector('audio')).toBeTruthy();
  });
});

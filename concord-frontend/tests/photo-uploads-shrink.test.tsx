/** Every ordinary place a photo goes in sends the smaller copy, not the camera file. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.fn(), post = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: (...a: unknown[]) => post(...a), get: async () => ({ data: {} }), delete: async () => ({ data: {} }) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/lib/media/shrink-photo', () => ({ compressImageBeforeUpload: async (f: File) => new File(['small'], f.name.replace('.jpg', '.webp'), { type: 'image/webp' }) }));

import { CardBack } from '@/components/board/wall/CardBack';
import { PhotoGallery } from '@/components/home-improvement/PhotoGallery';
import { MessageStream } from '@/components/message/MessageStream';
import { QuickPostComposer } from '@/components/social/QuickPostComposer';

const photo = () => new File(['x'.repeat(5000)], 'door.jpg', { type: 'image/jpeg' });
const SMALL = btoa('small');
const ok = (result: unknown) => ({ data: { ok: true, result } });
/** lensRun is called both as (domain, action, input) and as ({ domain, action, input }). */
const call = (a: unknown[]) => (typeof a[0] === 'string' ? { action: a[1] as string, input: a[2] as Record<string, unknown> } : (a[0] as { action: string; input: Record<string, unknown> }));
const sent = (action: string) => lensRun.mock.calls.map(call).filter((c) => c.action === action).map((c) => c.input);
function serve(answers: Record<string, unknown>) { lensRun.mockImplementation(async (...a: unknown[]) => ok(answers[call(a).action] ?? {})); }

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  post.mockResolvedValue({ data: { ok: true, mediaDTU: { id: 'm1' } } });
});
afterEach(() => { cleanup(); lensRun.mockReset(); post.mockReset(); });

describe('photos go in smaller', () => {
  it('in a post', async () => {
    render(<QueryClientProvider client={new QueryClient()}><QuickPostComposer currentUserId="u1" /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [photo()] } });
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [url, body, opts] = post.mock.calls[0];
    expect([url, body.size, opts.params.filename, opts.headers['Content-Type']]).toEqual(['/api/media/upload-raw', 5, 'door.webp', 'image/webp']);
    expect(await screen.findByLabelText('Alt text for door.jpg')).toBeTruthy();
  });

  it('on a board card', async () => {
    serve({ 'card-detail': { card: { id: 'k1', columnId: 'c1', title: 'Paint', description: '', labels: [], dueDate: null, assignee: null, checklist: [], position: 0, createdAt: '2026-11-01', comments: [], attachments: [], activity: [] } } });
    const board = { id: 'b1', name: 'Launch', columns: [{ id: 'c1', name: 'To Do' }], cards: [], labelDefs: [], automations: [], templates: [], ownerId: 'me', createdAt: '2026-11-01' };
    render(<CardBack board={board} cardId="k1" role="owner" members={[]} me="me" onClose={() => {}} onChanged={() => {}} onToast={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Upload a file'), { target: { files: [photo()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/media/upload', expect.objectContaining({ mimeType: 'image/webp', fileSize: 5, originalFilename: 'door.webp', data: SMALL })));
  });

  it('in a conversation', async () => {
    serve({ 'file-upload': { file: { id: 'f1', name: 'door.webp', fileKind: 'image', sizeBytes: 5 } } });
    render(<MessageStream channel={{ id: 'c1', name: 'general', kind: 'channel', unread: 0 } as never} onOpenThread={() => {}} />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [photo()] } });
    await waitFor(() => expect(sent('file-upload')).toEqual([{ channelId: 'c1', name: 'door.webp', sizeBytes: 5, mimeType: 'image/webp', dataUrl: `data:image/webp;base64,${SMALL}` }]));
    expect(await screen.findByText(/door\.webp/)).toBeTruthy();
  });

  it('in the before and after gallery, which shows, flips and deletes them', async () => {
    serve({ 'gallery-list': { entries: [{ id: 'g1', room: 'hall', title: 'New door', caption: 'red', beforeImage: 'data:,a', afterImage: 'data:,b', createdAt: '2026-11-01' }] } });
    render(<PhotoGallery />);
    expect((await screen.findByAltText('hall after')).getAttribute('src')).toBe('data:,b');
    fireEvent.click(screen.getByRole('button', { name: 'See before' }));
    expect(screen.getByAltText('hall before').getAttribute('src')).toBe('data:,a');
    fireEvent.click(screen.getByRole('button', { name: /Add photos/ }));
    fireEvent.change(screen.getByLabelText('After photo'), { target: { files: [photo()] } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save Gallery Entry' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Save Gallery Entry' }));
    await waitFor(() => expect(sent('gallery-add')[0]).toMatchObject({ room: 'kitchen', beforeImage: '', afterImage: `data:image/webp;base64,${SMALL}` }));
    await waitFor(() => expect(screen.queryByLabelText('After photo')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(sent('gallery-delete')).toEqual([{ id: 'g1' }]));
  });
});

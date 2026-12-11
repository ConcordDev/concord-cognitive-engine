// FIX-board-006: a task's detail carries a Files section with a file-upload
// input; choosing a file uploads it through the platform media path and
// attaches the returned media DTU with kind "file". Pristine has no file
// input anywhere in the task detail.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
const apiPost = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: (...a: unknown[]) => apiPost(...a), get: vi.fn() } }));

import { CardBack } from '@/components/board/wall/CardBack';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
const calls = (a: string) => lensRun.mock.calls.filter((c) => c[1] === a).map((c) => c[2]);
let attachments: { id: string; url: string; name?: string; kind?: string }[] = [];
const CARD = () => ({
  id: 'k1', columnId: 'c1', title: 'Write the brief', description: '', labels: [],
  dueDate: null, assignee: null, checklist: [], position: 0, createdAt: '2026-11-01',
  comments: [], attachments, activity: [],
});
const BOARD = {
  id: 'b1', name: 'Launch', columns: [{ id: 'c1', name: 'To Do' }],
  cards: [], labelDefs: [], automations: [], templates: [], ownerId: 'u-ada', createdAt: '2026-11-01',
};
const MEMBERS = [{ userId: 'u-ada', name: 'ada', role: 'owner' as const }];
function server() {
  lensRun.mockImplementation((_d: string, a: string, i: Record<string, unknown>) => {
    if (a === 'card-detail') return ok({ card: CARD() });
    if (a === 'card-attachment-add') {
      attachments = [...attachments, { id: 'att1', url: String(i.url), name: String(i.name), kind: String(i.kind) }];
      return ok({ attachment: attachments[attachments.length - 1], attachmentCount: attachments.length });
    }
    return ok({});
  });
}
const renderCard = (role: 'owner' | 'viewer' = 'owner', onToast = vi.fn()) => render(
  <CardBack board={BOARD} cardId="k1" role={role} members={MEMBERS} me="u-ada"
    onClose={() => {}} onChanged={() => {}} onToast={onToast} />
);
beforeEach(() => { lensRun.mockReset(); apiPost.mockReset(); attachments = []; });

describe('FIX-board-006 files section', () => {
  it('the task detail carries a Files section with a file-upload input', async () => {
    server();
    renderCard();
    await screen.findByTestId('cw-cardback');
    expect(screen.getByText('Files')).toBeTruthy();
    expect(screen.getByLabelText('Upload a file')).toBeTruthy();
    expect(screen.getByTestId('cw-files')).toBeTruthy();
  });
  it('choosing a file uploads it and attaches the media DTU with kind file', async () => {
    server();
    apiPost.mockResolvedValue({ data: { ok: true, mediaDTU: { id: 'm123' } } });
    const onToast = vi.fn();
    renderCard('owner', onToast);
    await screen.findByTestId('cw-cardback');
    const input = screen.getByLabelText('Upload a file') as HTMLInputElement;
    const file = new File(['hello'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith(
      '/api/media/upload', expect.objectContaining({ originalFilename: 'brief.pdf', mimeType: 'application/pdf', data: expect.any(String) })
    ));
    await waitFor(() => expect(calls('card-attachment-add')[0]).toEqual(
      { boardId: 'b1', cardId: 'k1', url: '/api/media/m123/stream', name: 'brief.pdf', kind: 'file' }
    ));
    expect(await screen.findByTestId('cw-files')).toHaveTextContent('brief.pdf');
    expect(onToast).toHaveBeenCalledWith('File attached.');
  });
  it('a failed upload toasts and attaches nothing', async () => {
    server();
    apiPost.mockRejectedValue(new Error('boom'));
    const onToast = vi.fn();
    renderCard('owner', onToast);
    await screen.findByTestId('cw-cardback');
    const input = screen.getByLabelText('Upload a file') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Upload failed — try again.'));
    expect(calls('card-attachment-add')).toHaveLength(0);
  });
  it('a viewer gets no upload control', async () => {
    server();
    renderCard('viewer');
    await screen.findByTestId('cw-cardback');
    expect(screen.queryByLabelText('Upload a file')).toBeNull();
  });
});

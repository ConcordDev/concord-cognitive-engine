import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => name === 'file-get'
    ? { data: { ok: true, result: { file: { dataUrl: 'data:image/png;base64,AAAA' } } } }
    : { data: { ok: true, result: {} } }),
}));

import { AttachmentCard, fmtBytes } from '@/components/message/tube/Attachments';

describe('Messages files and DTUs in a conversation (step 13)', () => {
  it('a file card keeps the original name and shows its size', () => {
    render(<AttachmentCard channelId="c1" a={{ kind: 'file', id: 'f1', name: 'Trip budget.xlsx', fileKind: 'document', sizeBytes: 2048 }} />);
    expect(screen.getByText('Trip budget.xlsx')).toBeTruthy();
    expect(screen.getByText('2.0 KB')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Trip budget.xlsx' })).toBeTruthy();
  });
  it('an image shows a preview', async () => {
    render(<AttachmentCard channelId="c1" a={{ kind: 'file', id: 'f2', name: 'cat.png', fileKind: 'image', sizeBytes: 900 }} />);
    await waitFor(() => expect(screen.getByAltText('cat.png')).toBeTruthy());
  });
  it('a DTU card opens the DTU', () => {
    render(<AttachmentCard channelId="c1" a={{ kind: 'dtu', id: 'd9', title: 'Launch plan' }} />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/dtu/d9');
  });
  it('sizes read plainly', () => { expect(fmtBytes(5 * 1024 * 1024)).toBe('5.0 MB'); });
});

describe('voice notes play back (step 14)', () => {
  it('an audio file shows a player once its content loads', async () => {
    const { container } = render(<AttachmentCard channelId="c1" a={{ kind: 'file', id: 'v1', name: 'Voice note.webm', fileKind: 'audio', sizeBytes: 900 }} />);
    await waitFor(() => expect(container.querySelector('audio')).toBeTruthy());
  });
});

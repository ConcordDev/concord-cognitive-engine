import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: vi.fn(), post: vi.fn() } }));

import { snapshotLabel, downloadBase64 } from '@/lib/writing/snapshot-label';
import { CwCompilePanel } from '@/components/creative-writing/CwCompilePanel';

beforeEach(() => { lensRun.mockReset(); });

describe('snapshotLabel', () => {
  it('shows local time for default names and keeps custom ones', () => {
    const at = '2026-12-17T12:53:00.000Z';
    const label = snapshotLabel({ title: 'Snapshot 2026-12-17T12:53', takenAt: at }, 'en-US');
    expect(label.startsWith('Snapshot · ')).toBe(true);
    expect(label).not.toContain('2026-12-17T');
    expect(snapshotLabel({ title: 'Before the rewrite', takenAt: at })).toBe('Before the rewrite');
    expect(snapshotLabel({ title: 'Snapshot' })).toBe('Snapshot');
  });
});

describe('downloadBase64', () => {
  it('saves the decoded bytes under the given file name', () => {
    const urls: Blob[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b) => { urls.push(b); return 'blob:x'; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    downloadBase64(btoa('%PDF'), 'application/pdf', 'a.pdf');
    expect(click).toHaveBeenCalled();
    expect(urls[0].size).toBe(4);
    expect(urls[0].type).toBe('application/pdf');
  });
});

describe('CwCompilePanel', () => {
  it('offers DOCX, EPUB and PDF, compiles and downloads a binary file', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { format: 'docx', preset: 'manuscript', mime: 'application/zip', fileName: 'book.docx', extension: 'docx', encoding: 'base64', body: btoa('PK'), wordCount: 12, sceneCount: 2, chapters: [{ heading: 'One', scenes: 2 }], substituted: 0 } } });
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:x';
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<CwCompilePanel projectId="p1" />);
    expect(screen.getByText('Word (.docx)')).toBeTruthy();
    expect(screen.getByText('E-book (.epub)')).toBeTruthy();
    expect(screen.getByText('PDF')).toBeTruthy();
    fireEvent.click(screen.getByText('Compile manuscript'));
    await waitFor(() => expect(screen.getByText('book.docx')).toBeTruthy());
    expect(lensRun.mock.calls[0][2]).toMatchObject({ format: 'docx', projectId: 'p1' });
    fireEvent.click(screen.getByText('Download'));
    expect(click).toHaveBeenCalled();
  });

  it('shows the server message when there is nothing to compile', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'nothing_to_compile', message: 'No scenes to compile yet.' } });
    render(<CwCompilePanel projectId="p1" />);
    fireEvent.click(screen.getByText('Compile manuscript'));
    await waitFor(() => expect(screen.getByText('No scenes to compile yet.')).toBeTruthy());
  });

  it('XHTML page still asks for the epub text format', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { format: 'epub', preset: 'manuscript', mime: 'application/xhtml+xml', fileName: 'b.xhtml', extension: 'xhtml', body: '<html/>', wordCount: 1, sceneCount: 1, chapters: [] } } });
    render(<CwCompilePanel projectId="p1" />);
    fireEvent.click(screen.getByText('XHTML page'));
    fireEvent.click(screen.getByText('Compile manuscript'));
    await waitFor(() => expect(lensRun).toHaveBeenCalled());
    expect(lensRun.mock.calls[0][2].format).toBe('epub');
  });
});

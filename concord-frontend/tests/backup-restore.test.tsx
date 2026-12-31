/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { get, post, lensRun } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post }, lensRun }));
import { BackupRestore } from '@/components/import/BackupRestore';

const pick = (content: BlobPart, name: string) => act(async () => {
  const file = new File([content], name);
  Object.defineProperty(file, 'arrayBuffer', { value: async () => (typeof content === 'string' ? new TextEncoder().encode(content).buffer : (content as Uint8Array).buffer) });
  fireEvent.change(screen.getByLabelText('Choose a backup to restore'), { target: { files: [file] } });
});
const click = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const gz = new Uint8Array([0x1f, 0x8b, 1, 2]);

beforeEach(() => { get.mockReset(); post.mockReset(); lensRun.mockReset(); });

describe('backup and restore', () => {
  it('checks a downloaded backup first, then restores and reports the real counts', async () => {
    post.mockResolvedValueOnce({ data: { ok: true, total: 3, imported: 2, skipped: 1 } }).mockResolvedValueOnce({ data: { ok: true, total: 3, imported: 2, skipped: 1 } });
    const onRestored = vi.fn();
    render(<BackupRestore onRestored={onRestored} />);
    await pick(gz, 'mine.gz');
    expect(await screen.findByText(/3 records in this backup/)).toHaveTextContent('1 already here');
    expect(post.mock.calls[0][0]).toBe('/api/substrate/import?check=1');
    expect(post.mock.calls[0][2].headers['Content-Type']).toBe('application/gzip');
    expect(onRestored).not.toHaveBeenCalled();
    await click(/Restore 2 records/);
    expect(post.mock.calls[1][0]).toBe('/api/substrate/import');
    expect(await screen.findByRole('status')).toHaveTextContent('2 records restored, 1 left as they were');
    expect(onRestored).toHaveBeenCalledWith('mine.gz', { total: 3, imported: 2, skipped: 1 });
  });

  it('has nothing to press when every record is already here, and can be cancelled', async () => {
    post.mockResolvedValue({ data: { ok: true, total: 1, imported: 0, skipped: 1 } });
    render(<BackupRestore />);
    await pick('{"dtus":[{"id":"a"}]}', 'mine.json');
    expect(await screen.findByRole('button', { name: 'Nothing to restore' })).toBeDisabled();
    await click(/Cancel/);
    expect(screen.queryByText('mine.json')).toBeNull();
  });

  it('verifies a record pack before it can be restored', async () => {
    const pack = JSON.stringify({ spec: 'x', hashes: {}, dtus: [] });
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'dtu_hash_mismatch' } });
    render(<BackupRestore />);
    await pick(pack, 'pack.json');
    expect(await screen.findByRole('alert')).toHaveTextContent('damaged or was changed');
    lensRun.mockResolvedValueOnce({ data: { ok: true, result: { dtuCount: 4 } } });
    await pick(pack, 'pack.json');
    lensRun.mockResolvedValueOnce({ data: { ok: true, result: { dtuCount: 4 } } }).mockResolvedValueOnce({ data: { ok: true, result: { imported: { dtus: 3, skipped: 1 } } } });
    await click(/Restore 4 records/);
    expect(await screen.findByRole('status')).toHaveTextContent('3 records restored, 1 left as they were');
    expect(post).not.toHaveBeenCalled();
  });

  it('says why a file or a restore was refused, and records nothing', async () => {
    const onRestored = vi.fn();
    render(<BackupRestore onRestored={onRestored} />);
    await pick('hello', 'a.json');
    expect(await screen.findByRole('alert')).toHaveTextContent('isn’t a Concord backup');
    await pick('{"rows":[]}', 'b.json');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('no Concord records'));
    post.mockRejectedValue({ response: { data: { error: 'invalid gzip substrate' } } });
    await pick(gz, 'c.gz');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('invalid gzip substrate'));
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('downloads the backup as a file', async () => {
    get.mockResolvedValue({ data: new ArrayBuffer(2) });
    const made = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() }));
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<BackupRestore />);
    await click(/Download my backup/);
    expect(get).toHaveBeenCalledWith('/api/substrate/export', { responseType: 'arraybuffer' });
    expect(saved).toHaveBeenCalledOnce();
    saved.mockRestore();
  });
});

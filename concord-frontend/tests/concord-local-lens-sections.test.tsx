import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CodeLocalSection, ConKayLocalSection, WatchInvalidationBanner, WritingLocalSection, type LensRunFn } from '@/components/concord-local/LensLocalSections';

const bound = (lensId: string, over: Record<string, unknown> = {}) => (async () => ({
  ok: true, status: 200,
  json: async () => ({
    ok: true, needs: [{ lensId, label: lensId, maxMode: 'read+write', execAllowed: true, description: '' }], available: [],
    bindings: [{ lensId, tier: 'tier2', grantId: 'g1', grantName: 'repo', deviceId: 'd1', deviceName: 'MacBook', mode: 'read+write', exec: true, liveLabel: 'online', ...over }],
  }),
})) as unknown as typeof fetch;

const runner = (answers: Record<string, unknown>) => vi.fn(async (_d: string, action: string) => {
  const a = answers[action];
  if (a instanceof Error) throw a;
  if (typeof a === 'string') return { data: { ok: false, result: null, error: 'refused', message: a } };
  return { data: { ok: true, result: a ?? {}, error: null } };
}) as unknown as LensRunFn & ReturnType<typeof vi.fn>;
const press = async (name: string | RegExp) => {
  const b = await screen.findByRole('button', { name });
  await waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(b);
};
afterEach(() => vi.useRealTimers());

describe('Code in a bound repo', () => {
  it('reads a file into the editor and proposes the edit without claiming it was written', async () => {
    const run = runner({ 'local-read': { content: 'const a = 1;' }, 'local-propose': { proposalId: 'p9' } });
    render(<CodeLocalSection fetchFn={bound('code')} runFn={run} />);
    fireEvent.change(await screen.findByLabelText('File path in the bound repo'), { target: { value: ' src/a.ts ' } });
    await press('Read file');
    const box = await screen.findByLabelText('Proposed content for src/a.ts') as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe('const a = 1;'));
    fireEvent.change(box, { target: { value: 'const a = 2;' } });
    await press(/Propose change/);
    expect(await screen.findByText(/Proposal p9 is waiting for your approval — nothing has been written yet/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith('code', 'local-propose', { path: 'src/a.ts', content: 'const a = 2;' });
  });

  it('lists, searches and runs, showing what came back', async () => {
    const run = runner({
      'local-status': { status: 'On branch main' }, 'local-tree': { files: ['a.ts', { path: 'b.ts' }] },
      'local-search': { matches: [{ path: 'b.ts', line: 4, text: 'needle' }] },
      'local-exec': { stdout: 'ok 12', stderr: 'a warning', exitCode: 1 },
    });
    render(<CodeLocalSection fetchFn={bound('code')} runFn={run} />);
    await press('Git status');
    expect(await screen.findByText('On branch main')).toBeTruthy();
    await press('File tree');
    expect((await screen.findByText(/a\.ts/)).textContent).toBe('a.ts\nb.ts');
    fireEvent.change(screen.getByLabelText('Search text in the bound repo'), { target: { value: 'needle' } });
    await press('Search');
    expect(await screen.findByText('b.ts:4 — needle')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Command to run in the bound repo'), { target: { value: 'npm run lint' } });
    await press(/Run \(needs approval\)/);
    expect((await screen.findByText(/ok 12/)).textContent).toBe('ok 12\na warning\nexit code 1');
  });

  it('shows a refusal and a dropped connection as errors', async () => {
    render(<CodeLocalSection fetchFn={bound('code')} runFn={runner({ 'local-status': 'The device is offline.', 'local-tree': new Error('Connection lost') })} />);
    await press('Git status');
    expect((await screen.findByRole('alert')).textContent).toBe('The device is offline.');
    await press('File tree');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Connection lost'));
  });

  it('a read-only folder without commands cannot propose or run, and says why', async () => {
    render(<CodeLocalSection fetchFn={bound('code', { mode: 'read', exec: false })} runFn={runner({})} />);
    fireEvent.change(await screen.findByLabelText('File path in the bound repo'), { target: { value: 'a.ts' } });
    expect((screen.getByRole('button', { name: /Propose change/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Run \(needs approval\)/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/read-only, so changes cannot be proposed/)).toBeTruthy();
    expect(screen.getByText(/Commands need a paired-device binding/)).toBeTruthy();
  });
});

describe('Writing and ConKay', () => {
  it('lists, reads and proposes a manuscript edit', async () => {
    const run = runner({ 'local-list': { files: ['ch1.md'] }, 'local-read': { content: 'Once' }, 'local-propose': {} });
    render(<WritingLocalSection fetchFn={bound('creative-writing')} runFn={run} />);
    await press('List manuscript files');
    expect(await screen.findByText('ch1.md')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Manuscript file path'), { target: { value: 'ch1.md' } });
    await press('Read file');
    const box = screen.getByLabelText('Proposed text for ch1.md') as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe('Once'));
    fireEvent.change(box, { target: { value: 'Once upon' } });
    await press(/Propose edit/);
    expect(await screen.findByText(/nothing has been written yet\. Approve the exact change/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith('creative-writing', 'local-propose', { path: 'ch1.md', content: 'Once upon' });
  });

  it('exports the open design, and warns when none is open', async () => {
    const run = runner({ 'export-local': { proposalId: 'x1' } });
    const { rerender } = render(<ConKayLocalSection fetchFn={bound('conkay_design')} runFn={run} />);
    expect(await screen.findByText(/Open a design first/)).toBeTruthy();
    rerender(<ConKayLocalSection fetchFn={bound('conkay_design')} runFn={run} designId="d7" />);
    await press(/Export design to local folder/);
    expect(await screen.findByText(/Proposal x1 is waiting/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith('conkay_design', 'export-local', { designId: 'd7' });
  });
});

describe('files changed on disk', () => {
  it('names them, asks only for newer ones next time, and can be dismissed', async () => {
    vi.useFakeTimers();
    const run = runner({ 'local-changes': { seq: 5, invalidations: [{ seq: 5, path: 'a.ts', kind: 'modified' }, { seq: 4 }] } });
    render(<WatchInvalidationBanner domain="code" runFn={run} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByTestId('watch-invalidation-banner').textContent).toContain('a.ts (modified)');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss change notice' }));
    expect(screen.queryByTestId('watch-invalidation-banner')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(run).toHaveBeenLastCalledWith('code', 'local-changes', { since: 5 });
  });
});

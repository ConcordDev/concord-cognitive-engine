/**
 * The Problems tab loads the project's diagnostics when it opens and whenever
 * the code changes. A reply that lands after the project (or the code) has
 * moved on must be dropped: before, a slow scan of the previous project could
 * arrive last and replace the current project's problems.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: async (...a: unknown[]) => ({ data: await lensRun(...a) }) }));

import { Dock } from '@/components/code/proof/Dock';

const scan = (path: string) => ({ ok: true, result: { engine: 'typescript', filesScanned: 1, problems: [{ path, line: 1, severity: 'error', message: `bad in ${path}` }] } });
const dock = (projectId: string, fingerprint: string) => (
  <Dock projectId={projectId} tab="problems" setTab={() => {}} onClose={() => {}} onReveal={() => {}} fingerprint={fingerprint} output={null} tests={null} refs={null} blame={null} />
);

beforeEach(() => { lensRun.mockReset(); });

describe('Problems tab', () => {
  it('keeps the current project’s problems when an older scan answers last', async () => {
    let answerOld: (v: unknown) => void = () => {};
    lensRun.mockImplementation((_d: string, action: string, input: { projectId: string }) => {
      expect(action).toBe('diagnostics');
      if (input.projectId === 'old') return new Promise((r) => { answerOld = r; });
      return Promise.resolve(scan('new.ts'));
    });
    const view = render(dock('old', 'f1'));
    view.rerender(dock('new', 'f2'));
    expect(await screen.findByText(/bad in new\.ts/)).toBeTruthy();
    await act(async () => { answerOld(scan('old.ts')); await Promise.resolve(); });
    expect(screen.queryByText(/bad in old\.ts/)).toBeNull();
    expect(screen.getByText(/bad in new\.ts/)).toBeTruthy();
  });

  it('scans again when the code changes', async () => {
    lensRun.mockResolvedValueOnce(scan('a.ts')).mockResolvedValueOnce(scan('b.ts'));
    const view = render(dock('p', 'f1'));
    expect(await screen.findByText(/bad in a\.ts/)).toBeTruthy();
    view.rerender(dock('p', 'f2'));
    expect(await screen.findByText(/bad in b\.ts/)).toBeTruthy();
    expect(lensRun).toHaveBeenCalledTimes(2);
  });
});

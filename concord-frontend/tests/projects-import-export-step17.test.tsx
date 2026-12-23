import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
const saved = vi.hoisted(() => vi.fn());
vi.mock('@/components/projects/download', () => ({ saveServerFile: saved }));

import { PjSettingsPanel } from '@/components/projects/PjSettingsPanel';

function mount() {
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'issues-export') return Promise.resolve({ data: { ok: true, result: { fileName: 'PX-issues.csv', mime: 'text/csv', text: 'a' } } });
    if (action === 'issues-import') return Promise.resolve({ data: { ok: true, result: { created: 2, skipped: [{ row: 4, reason: 'no title' }], note: 'Assignees are not imported.' } } });
    return Promise.resolve({ data: { ok: true, result: { templates: [], labels: [], customFields: [], automations: [], integrations: [], rules: [] } } });
  });
  saved.mockReturnValue(true);
  render(<PjSettingsPanel projectId="p1" project={null} onProjectSaved={async () => {}} onChange={() => {}} />);
}

describe('issue import and export (step 17)', () => {
  beforeEach(() => { lensRun.mockReset(); saved.mockReset(); });

  it('exports the issue CSV through the download helper', async () => {
    mount();
    fireEvent.click(await screen.findByText('Export issues as CSV'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(lensRun).toHaveBeenCalledWith('projects', 'issues-export', { projectId: 'p1' });
    expect(await screen.findByText('File saved to your downloads.')).toBeTruthy();
  });

  it('imports a CSV file, says how many came in and names the skipped rows', async () => {
    mount();
    const input = await screen.findByLabelText('Import issues from CSV');
    const file = new File(['Title\nOne\nTwo\n'], 'issues.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: async () => 'Title\nOne\nTwo\n' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText(/Imported 2 issues; 1 row skipped/)).toBeTruthy();
    expect(screen.getByText('Row 4: no title')).toBeTruthy();
    expect(lensRun).toHaveBeenCalledWith('projects', 'issues-import', { projectId: 'p1', csv: 'Title\nOne\nTwo\n' });
  });
});

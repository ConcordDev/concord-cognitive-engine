/**
 * Upload boxes open the file picker from anywhere on the box.
 *
 * People reported that the upload box looked broken: only the two words
 * "choose files" / "browse files" opened the picker, so a click on the box
 * itself did nothing. Each drop box is now the <label> for its file input,
 * so a click or tap anywhere on it opens the picker, and the input stays
 * focusable (sr-only, never display:none) so Tab + Space works too.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ok({})),
  api: {
    get: vi.fn(async () => ({ data: { ok: true, result: {} } })),
    post: vi.fn(async () => ({ data: { ok: true, result: {} } })),
    delete: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ok({})) } },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/common/VisionAnalyzeButton', () => ({ VisionAnalyzeButton: () => null }));
vi.mock('@/components/common/Toasts', () => ({ showToast: vi.fn() }));
vi.mock('@/components/viz', () => ({ TimelineView: () => null, ChartKit: () => null }));
vi.mock('@/lib/creative/dashboard-bus', () => ({ notifyCreativeDashboardDirty: () => {} }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], total: 0, isLoading: false, isError: false, error: null,
    isSeeding: false, refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  }),
}));
vi.mock('@/components/import/UniversalImport', () => ({ UniversalImport: () => null }));

import { ArtifactUploader } from '@/components/artifact/ArtifactUploader';
import { WorkbenchPanel } from '@/components/ingest/WorkbenchPanel';
import { ProductionSuite } from '@/components/creative/ProductionSuite';
import { ImportDeskPanel } from '@/components/import/ImportDeskPanel';

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

/** The drop box is the input's label, the input is reachable by keyboard,
 *  and a click on a part of the box that is not the old link reaches the input. */
function expectWholeBoxOpensPicker(box: HTMLElement, input: HTMLInputElement, clickOn: HTMLElement) {
  expect(box.tagName).toBe('LABEL');
  expect(box.contains(input)).toBe(true);
  expect(input.type).toBe('file');
  expect(input.className.split(/\s+/)).toContain('sr-only');
  expect(input.className.split(/\s+/)).not.toContain('hidden');
  expect(input.tabIndex).not.toBe(-1);
  // No nested button or label: one target, so nothing inside competes for the click.
  expect(box.querySelector('button')).toBeNull();
  expect(box.querySelector('label')).toBeNull();
  const opened = vi.fn();
  input.addEventListener('click', opened);
  fireEvent.click(clickOn);
  expect(opened).toHaveBeenCalledTimes(1);
}

afterEach(() => cleanup());

describe('upload boxes open the picker from anywhere on the box', () => {
  it('ArtifactUploader', () => {
    render(<ArtifactUploader lens="test" onUploadComplete={() => {}} />);
    const box = screen.getByTestId('artifact-drop');
    expectWholeBoxOpensPicker(box, screen.getByLabelText('Files to upload') as HTMLInputElement, screen.getByText('Drop files here or'));
  });

  it('Ingest workbench', () => {
    wrap(<WorkbenchPanel />);
    const box = screen.getByTestId('ingest-drop');
    expectWholeBoxOpensPicker(box, screen.getByLabelText('Text file to ingest') as HTMLInputElement, screen.getByText('Drag & drop a text file here'));
  });

  it('Creative production new asset', async () => {
    render(<ProductionSuite />);
    fireEvent.click(await screen.findByRole('button', { name: /^new$/i }));
    const box = await screen.findByTestId('production-asset-drop');
    expectWholeBoxOpensPicker(box, screen.getByLabelText('Video or image file') as HTMLInputElement, screen.getByText(/Drop a video or image here/));
  });

  it('Import desk structured data', async () => {
    wrap(<ImportDeskPanel />);
    const box = await screen.findByTestId('import-structured-drop');
    expectWholeBoxOpensPicker(box, screen.getByLabelText('Choose a backup or data file') as HTMLInputElement, screen.getByText(/Drop backup or data files here/));
  });
});

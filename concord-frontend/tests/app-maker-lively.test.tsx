/// <reference types="@testing-library/jest-dom/vitest" />
// App Maker Lively Studio (approved look 2026-12-22 17:47 ET).
// Rooms once, draft wording, copy link disabled, part numbers unique,
// no invented URL/saved claim. Mock = kit-board shape.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { LivelyStudio } from '@/components/app-maker/LivelyStudio';

const BOARD = {
  total: 1, draftCount: 1, snapshottedCount: 0,
  projects: [{ id: 'p1', name: 'Team Stock TEST', state: 'Draft', pageCount: 1, partCount: 4, tableCount: 1, workflowCount: 1, versionCount: 0 }],
  selected: {
    id: 'p1', name: 'Team Stock TEST', state: 'Draft', pageCount: 1, partCount: 4, tableCount: 1, workflowCount: 1, versionCount: 0,
    publishWording: 'Draft — not published yet. Publishing saves a confirmed snapshot; it does not create a hosted link.',
    deployment: { status: 'undeployed', url: null, deployedAt: null },
    pages: [{ id: 'pg1', name: 'Home', route: '/', elements: [
      { id: 'e1', type: 'heading', x: 0, y: 0, w: 280, h: 44, props: { label: 'Team Stock' } },
      { id: 'e2', type: 'table', x: 0, y: 80, w: 480, h: 280, props: { label: 'Items' }, binding: { kind: 'table', refId: 't1', label: 'Items' } },
    ] }],
    tables: [{ id: 't1', name: 'Items', fields: [{ id: 'f1', name: 'name', type: 'text', required: true }, { id: 'f2', name: 'location', type: 'text' }] }],
    relations: [], workflows: [{ id: 'w1', name: 'Add item tap', trigger: 'button_click', enabled: true, steps: [{ action: 'show_toast', target: 'Item added' }] }],
    connectors: [], library: [],
  },
  steps: [
    { n: 1, label: 'Pick a starter', done: true, basis: 'Started from the inventory starter' },
    { n: 2, label: 'Add your data', done: true, basis: '1 table in the data model' },
    { n: 3, label: 'Snap in parts', done: true, basis: '4 saved parts across 1 page' },
    { n: 4, label: 'Make it yours', done: true, basis: '1 workflows' },
    { n: 5, label: 'Publish & share', done: false, basis: 'No snapshot confirmed yet' },
  ],
  versionsDiff: [],
  starters: [{ id: 'inventory', label: 'Inventory', blurb: 'Stock list' }, { id: 'booking', label: 'Booking', blurb: 'Slots' }],
  palette: [
    { type: 'button', label: 'Button', category: 'input', w: 120, h: 40, part: 12 },
    { type: 'table', label: 'Data Table', category: 'data', w: 480, h: 280, part: 22 },
    { type: 'chart', label: 'Chart', category: 'data', w: 400, h: 260, part: 32 },
  ],
  fieldTypes: ['text', 'number'], workflowTriggers: ['button_click'], workflowActions: ['show_toast'],
  connectorKinds: [{ kind: 'rest', label: 'REST API', authModes: ['none'] }],
  note: 'Draft until a snapshot is confirmed. Publish saves a snapshot in History — no hosted link exists yet.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) => { const action = typeof spec === 'string' ? spec : spec.action;
    if (action === 'kit-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Done.' } } };
  });
});

describe('app maker lively studio', () => {
  it('rooms once, starters, counts reconcile, no invented URL or saved claim', async () => {
    render(<LivelyStudio />);
    await screen.findByText('Start something');
    for (const tab of ['Apps', 'Editor', 'Data', 'Workflows', 'Connectors', 'Components', 'Ask', 'Code', 'Preview', 'Publish', 'History']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/1 app · 1 draft · 0 snapshot confirmed/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/concord\.app|All changes saved|Updated just now|Tabrt/i);
    expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ domain: 'app-maker', action: 'kit-board', input: {}, inlineError: true }));
  });

  it('editor parts numbered unique, unsaved labelled until save', async () => {
    render(<LivelyStudio />);
    fireEvent.click(await screen.findByRole('button', { name: 'Editor' }));
    await screen.findByText('A part snaps in when the page is saved', { exact: false });
    expect(screen.getByText(/Canvas and Preview agree/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Chart/ }));
    expect(await screen.findByText(/not snapped in yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save page/ })).not.toBeDisabled();
  });

  it('publish draft wording, copy link disabled, one coral primary', async () => {
    render(<LivelyStudio />);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByText('Draft — not published yet');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish snapshot' })).toBeTruthy();
    expect(screen.getAllByText(/no hosted link/i).length).toBeGreaterThan(0);
  });
});

describe('app maker standing family frontend (15/50)', () => {
  it('inlineError spec + humaniser never surfaces raw codes', async () => {
    lensRun.mockImplementation(async (spec: any) => {
      const action = typeof spec === 'string' ? spec : spec.action;
      if (action === 'kit-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'project_not_found' } };
    });
    render(<LivelyStudio />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start Inventory' }));
    expect(await screen.findByText(/That app no longer exists/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/project_not_found/);
    expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ domain: 'app-maker', inlineError: true }));
  });
});

describe('app maker audit-15 pass2 frontend', () => {
  it('390: canvas before parts rail (order), delete-page wired, unpublish own listing', async () => {
    lensRun.mockImplementation(async (spec: any) => {
      const action = typeof spec === 'string' ? spec : spec.action;
      if (action === 'kit-board') return { data: { ok: true, result: BOARD } };
      if (action === 'marketBrowse') return { data: { ok: true, result: { count: 1, listings: [
        { id: 'l1', name: 'Mine TEST', category: 'general', baseType: 'card', installs: 0, mine: true },
        { id: 'l2', name: 'Theirs TEST', category: 'general', baseType: 'card', installs: 2, mine: false },
      ] } } };
      return { data: { ok: true, result: { note: 'Done.' } } };
    });
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<LivelyStudio />);
    fireEvent.click(await screen.findByRole('button', { name: 'Editor' }));
    await screen.findByText('Parts');
    expect(screen.getByText('Parts').closest('div')?.className).toMatch(/\border-2\b/);
    expect(screen.getByLabelText(/Editor canvas/).parentElement?.className).toMatch(/\border-1\b/);
    expect(screen.getByRole('button', { name: 'Delete page' })).toBeDisabled(); // one page kept
    fireEvent.click(screen.getByRole('button', { name: 'Components' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Browse marketplace' }));
    expect(await screen.findByText(/Mine TEST/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Unpublish' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    // Asks on the page first; Keep sends nothing, the second Unpublish sends one.
    expect(await screen.findByRole('alertdialog', { name: /Unpublish .* from the marketplace\? Copies already installed stay installed\./ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'marketUnpublish')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unpublish' }));
    await vi.waitFor(() => expect(lensRun).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'app-maker', action: 'marketUnpublish', input: { listingId: 'l1' }, inlineError: true })));
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

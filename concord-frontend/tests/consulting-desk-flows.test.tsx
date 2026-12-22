import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { ClientPortal } from '@/components/consulting/ClientPortal';
import { EngagementTracker } from '@/components/consulting/EngagementTracker';
import { InvoiceManager } from '@/components/consulting/InvoiceManager';
import { ProposalBuilder } from '@/components/consulting/ProposalBuilder';

const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
const refuse = (error: string) => ({ data: { ok: false, error, result: null } });
let replies: Record<string, unknown>;
const sent = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const mount = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const copied = vi.fn(async () => {});
let downloads: { name: string; blob: Blob }[];
beforeEach(() => {
  lensRun.mockReset(); copied.mockClear(); replies = {}; downloads = [];
  lensRun.mockImplementation(async (_d: string, action: string) => replies[action] ?? ok({}));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
  let last: Blob;
  URL.createObjectURL = vi.fn((b: Blob) => { last = b; return 'blob:x'; }) as never;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push({ name: this.download, blob: last }); });
});

describe('EngagementTracker', () => {
  const eng = { id: 'e1', name: 'Audit', client: 'Acme', rate: 100, budgetHours: 10, status: 'active', timeEntries: [{ id: 't1', hours: 2, note: 'Kickoff', date: '2026-12-01' }], loggedHours: 2, unbilled: 200, invoiced: 0, utilizationPct: 20 };
  beforeEach(() => { replies['engagement-list'] = ok({ engagements: [eng] }); replies['consulting-dashboard'] = ok({ engagements: 1, active: 1, loggedHours: 2, billed: 0 }); });

  it('checks the rate, and keeps the form when the server refuses', async () => {
    mount(<EngagementTracker />);
    type(await screen.findByLabelText('New engagement name'), 'Strategy');
    type(screen.getByPlaceholderText('$/hr'), '-5');
    const add = screen.getByPlaceholderText('budget h').parentElement!.querySelector('button')!;
    fireEvent.click(add);
    expect(await screen.findByRole('alert')).toHaveTextContent("Rate can't be negative.");
    expect(sent('engagement-create')).toEqual([]);
    type(screen.getByPlaceholderText('$/hr'), '150');
    replies['engagement-create'] = refuse('limit reached');
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('limit reached'));
    expect(screen.getByLabelText('New engagement name')).toHaveValue('Strategy');
    replies['engagement-create'] = ok({});
    fireEvent.click(add);
    await waitFor(() => expect(screen.getByLabelText('New engagement name')).toHaveValue(''));
    expect(sent('engagement-create').at(-1)).toEqual({ name: 'Strategy', client: '', rate: 150, budgetHours: 0 });
  });

  it('logs time only when it is a number, and edits the engagement', async () => {
    mount(<EngagementTracker />);
    fireEvent.click(await screen.findByText('Audit'));
    expect(screen.getByText(/Kickoff/)).toBeInTheDocument();
    type(screen.getByPlaceholderText('hours'), 'two');
    click('Log');
    expect(await screen.findByRole('alert')).toHaveTextContent('Hours must be a number.');
    expect(sent('time-log')).toEqual([]);
    type(screen.getByPlaceholderText('hours'), '1.5');
    click('Log');
    await waitFor(() => expect(sent('time-log')).toEqual([{ engagementId: 'e1', hours: 1.5, note: '' }]));
    click('Edit Audit');
    type(screen.getByLabelText('Engagement status'), 'on_hold');
    click('Save');
    await waitFor(() => expect(sent('engagement-update')).toEqual([{ id: 'e1', rate: 100, budgetHours: 10, status: 'on_hold' }]));
    await waitFor(() => expect(screen.queryByLabelText('Engagement status')).not.toBeInTheDocument());
  });
});

describe('ClientPortal', () => {
  const share = { id: 's1', title: 'Report', engagementId: null, engagementName: '', client: 'Acme', summary: '', link: '', shareToken: 'tok', approvalStatus: 'awaiting', approvalNote: '', approvedBy: '', approvedAt: null };

  it('says the link is still live when a revoke is refused', async () => {
    replies['portal-list'] = ok({ shares: [share], awaiting: 1, approved: 0 });
    replies['portal-revoke'] = refuse('store busy');
    mount(<ClientPortal engagements={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy client link' }));
    await waitFor(() => expect(copied).toHaveBeenCalledWith(`${window.location.origin}/portal/tok`));
    click('Revoke link');
    expect(await screen.findByRole('alert')).toHaveTextContent('The link is still live: store busy');
  });

  it('shares a deliverable against an engagement', async () => {
    replies['portal-list'] = ok({ shares: [] });
    mount(<ClientPortal engagements={[{ id: 'e1', name: 'Audit' }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share Deliverable' }));
    click('Share');
    expect(await screen.findByText('Title required')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Deliverable title'), ' Final report ');
    type(screen.getByLabelText('Engagement'), 'e1');
    click('Share');
    await waitFor(() => expect(sent('portal-share')).toEqual([{ title: 'Final report', engagementId: 'e1', client: '', summary: '', link: '' }]));
    await waitFor(() => expect(screen.queryByPlaceholderText('Deliverable title')).not.toBeInTheDocument());
  });
});

describe('InvoiceManager', () => {
  const inv = (over: object) => ({ id: 'i1', number: 'INV-1', engagementId: 'e1', engagementName: 'Audit', client: 'Acme', lineItems: [], subtotal: 100, taxRate: 0, tax: 0, total: 100, status: 'draft', issuedAt: '', dueDate: '', paidAt: null, ...over });

  it('generates with tax as a fraction, and issues only after confirming', async () => {
    replies['invoice-list'] = ok({ invoices: [inv({})], outstanding: 0, overdue: 0, collected: 0 });
    mount(<InvoiceManager engagements={[{ id: 'e1', name: 'Audit' }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('Pick an engagement')).toBeInTheDocument();
    type(screen.getByLabelText('Engagement'), 'e1');
    type(screen.getByPlaceholderText('0'), '20');
    click('Generate');
    await waitFor(() => expect(sent('invoice-create')).toEqual([{ engagementId: 'e1', taxRate: 0.2, dueInDays: 30 }]));
    click('Issue');
    expect(sent('invoice-issue')).toEqual([]);
    click('Keep as draft');
    click('Issue');
    click('Issue invoice');
    await waitFor(() => expect(sent('invoice-issue')).toEqual([{ id: 'i1' }]));
  });

  it('reports a refused payment mark, and downloads what the server built', async () => {
    replies['invoice-list'] = ok({ invoices: [inv({ status: 'issued', issuedAt: '2026-12-01', dueDate: '2026-12-31' })] });
    replies['invoice-mark-paid'] = refuse('already void');
    replies['invoice-pdf'] = refuse('no font');
    replies['invoice-export'] = ok({ document: 'INVOICE TEXT' });
    mount(<InvoiceManager engagements={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark paid' }));
    expect(await screen.findByText('already void')).toBeInTheDocument();
    click('Download PDF for INV-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not make the PDF for INV-1.');
    replies['invoice-pdf'] = ok({ fileName: 'INV-1.pdf', mime: 'application/pdf', base64: btoa('%PDF') });
    click('Download PDF for INV-1');
    await waitFor(() => expect(downloads.map((d) => d.name)).toEqual(['INV-1.pdf']));
    expect(downloads[0].blob.type).toBe('application/pdf');
    expect(downloads[0].blob.size).toBe(4);
    click('Export');
    expect(await screen.findByText('INVOICE TEXT')).toBeInTheDocument();
    click('Download');
    expect(downloads[1].name).toBe('INV-1.txt');
  });
});

describe('ProposalBuilder', () => {
  const p = { id: 'p1', title: 'Growth plan', client: 'Acme', value: 5000, sections: [{ key: 'scope', prompt: 'What is in?', content: 'Old' }], status: 'draft', signature: null, completeness: 50 };
  beforeEach(() => { replies['proposal-list'] = ok({ proposals: [p] }); replies['proposal-templates'] = ok({ sections: [{ key: 'scope', prompt: '' }, { key: 'pricing-terms', prompt: '' }] }); });

  it('creates with the picked sections, and keeps the form open on a refusal', async () => {
    replies['proposal-create'] = refuse('title taken');
    mount(<ProposalBuilder />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Proposal' }));
    type(screen.getByPlaceholderText('Proposal title'), 'Growth plan');
    fireEvent.click(screen.getByLabelText('pricing terms'));
    click('Create');
    expect(await screen.findByRole('alert')).toHaveTextContent('title taken');
    expect(screen.getByPlaceholderText('Proposal title')).toHaveValue('Growth plan');
    expect(sent('proposal-create')).toEqual([{ title: 'Growth plan', client: '', value: 0, sections: ['scope'] }]);
  });

  it('saves an edited section, sends the client link and downloads the document', async () => {
    replies['proposal-send'] = ok({ proposal: { ...p, signToken: 'sig' } });
    replies['proposal-generate'] = ok({ document: '# Growth', filename: 'growth.md' });
    mount(<ProposalBuilder />);
    fireEvent.click(await screen.findByText('Growth plan'));
    const box = screen.getByPlaceholderText('Write this section…');
    fireEvent.blur(box);
    expect(sent('proposal-update-section')).toEqual([]);
    type(box, 'New scope');
    fireEvent.blur(box);
    await waitFor(() => expect(sent('proposal-update-section')).toEqual([{ id: 'p1', sectionKey: 'scope', content: 'New scope' }]));
    click('Send to client');
    await waitFor(() => expect(copied).toHaveBeenCalledWith(`${window.location.origin}/portal/proposal/sig`));
    click('Generate proposal Growth plan');
    await waitFor(() => expect(downloads.map((d) => d.name)).toEqual(['growth.md']));
  });
});

// What the job tools add is saved to the job, a refusal is shown, and an estimate becomes a job.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  create: vi.fn(), update: vi.fn(), lensRun: vi.fn(), toast: vi.fn(), shrink: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));
const row = (id: string, type: string, extra = {}) => ({
  id, title: `${type} one`, createdAt: '', updatedAt: '', version: 1, meta: { tags: [], status: 'quoted', visibility: 'private' },
  data: { name: `${type} one`, type, status: 'quoted', description: '', client: 'Acme', address: '', phone: '', value: 1000, startDate: '', endDate: '', notes: '', ...extra },
});
const lists: Record<string, unknown[]> = {};
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({ items: lists[type] || [], isLoading: false, isError: false, error: null, refetch: vi.fn(), create: h.create, update: h.update, remove: vi.fn() }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/lib/api/client', () => ({ apiHelpers: { economy: {} }, lensRun: h.lensRun }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));
vi.mock('@/lib/media/shrink-photo', () => ({ shrinkPhoto: h.shrink }));

import ProjectDeskPanel from '@/components/trades/ProjectDeskPanel';
import { useJobDesk } from '@/components/trades/useJobDesk';

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByPlaceholderText(label), { target: { value } });
const tool = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const calls = (action: string) => h.lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const domainJob = { id: 'job-1', number: 'JOB-00001', customerName: 'Bo', description: 'Fix sink', status: 'on-site', scheduledFor: null, desk: { value: 300, changeOrders: [{ id: 'c1', description: 'Second tap', costImpact: 40, status: 'approved', dateSubmitted: '2026-01-01' }] } };

beforeEach(() => {
  Object.values(h).forEach((m) => m.mockReset());
  h.shrink.mockResolvedValue('data:image/jpeg;base64,AAAA');
  h.update.mockResolvedValue({ ok: true });
  h.lensRun.mockImplementation(async (_d: string, action: string) => ({ data: { ok: true, result: action === 'job-list' ? { jobs: [] } : action === 'job-photos-add' ? { photo: { id: 'p1' } } : {} } }));
  lists.Job = [row('art-1', 'Job')];
  lists.Estimate = [row('est-1', 'Estimate', { estimateLineItems: [{ id: 'l1', description: 'Oak', category: 'materials', qty: 2, unitCost: 100, markupPct: 0 }], estimateTaxRate: 0 })];
});

describe('saving the job tools', () => {
  it('saves a change order to the job and says so', async () => {
    render(<ProjectDeskPanel />);
    tool('Detail'); tool('Change Orders');
    type('Client requested additional outlet...', 'Extra outlet'); type('0.00', '500'); tool('Add CO');
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('art-1', { data: { changeOrders: [expect.objectContaining({ description: 'Extra outlet', costImpact: 500 })] } }));
    expect(await screen.findByText('Saved to this job')).toBeInTheDocument();
  });

  it('keeps the entry and offers another try when the server refuses', async () => {
    h.update.mockRejectedValueOnce(new Error('No connection'));
    render(<ProjectDeskPanel />);
    tool('Detail'); tool('Change Orders');
    type('Client requested additional outlet...', 'Extra outlet'); tool('Add CO');
    expect(await screen.findByText(/Not saved: No connection/)).toBeInTheDocument();
    expect(screen.getByText('Extra outlet')).toBeInTheDocument();
    tool('Try again');
    expect(await screen.findByText('Saved to this job')).toBeInTheDocument();
  });

  it('asks which job before a tool is used', () => {
    render(<ProjectDeskPanel />);
    tool('Timeline');
    expect(screen.getByText('Which job is this for?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Job one' }));
    expect(screen.getByPlaceholderText('e.g. Rough Framing')).toBeInTheDocument();
  });

  it('counts a night shift past midnight', () => {
    const { container } = render(<ProjectDeskPanel />);
    tool('Detail'); tool('Time Tracking'); type('Name', 'Ana');
    const set = (t: string, i: number, value: string) => fireEvent.change(container.querySelectorAll(`input[type="${t}"]`)[i], { target: { value } });
    set('date', 0, '2026-01-06'); set('time', 0, '22:00'); set('time', 1, '02:00'); tool('Log Time');
    expect(screen.getAllByText(/^4(\.0+)?h?$/).length).toBeGreaterThan(0);
  });
});

describe('a job from the Workbench', () => {
  beforeEach(() => {
    lists.Job = [];
    h.lensRun.mockImplementation(async (_d: string, action: string) => ({ data: { ok: true, result: action === 'job-list' ? { jobs: [domainJob] } : {} } }));
  });

  it('shows what was saved on it and saves back to it', async () => {
    render(<ProjectDeskPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Detail' }));
    tool('Change Orders');
    expect(screen.getByText('Second tap')).toBeInTheDocument();
    type('Client requested additional outlet...', 'New trap'); tool('Add CO');
    await waitFor(() => expect(calls('job-desk-save')).toEqual([{ id: 'job-1', desk: { changeOrders: [expect.anything(), expect.objectContaining({ description: 'New trap' })] } }]));
    expect(h.update).not.toHaveBeenCalled();
  });

  it('saves its editor to the Workbench job, and shows a refusal', async () => {
    render(<ProjectDeskPanel />);
    fireEvent.click(await screen.findByText(/JOB-00001/));
    type('Street address', '9 Hill St');
    h.lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'description too long' } });
    tool(/^(Update|Save)/);
    expect(await screen.findByText(/Not saved. description too long/)).toBeInTheDocument();
    tool(/^(Update|Save)/);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls('job-desk-save').at(-1)).toMatchObject({ id: 'job-1', desk: { address: '9 Hill St', value: 300 } });
  });
});

describe('estimates', () => {
  it('turns an estimate into a job with its price and lines', async () => {
    h.create.mockResolvedValue({ ok: true, artifact: row('art-9', 'Job') });
    render(<ProjectDeskPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Estimates' }));
    tool('Detail'); tool('Estimate Builder'); tool('Convert to Job');
    await waitFor(() => expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'Job', data: expect.objectContaining({ type: 'Job', value: 200, client: 'Acme', status: 'approved' }) })));
    expect(h.toast).toHaveBeenCalledWith('success', expect.stringContaining('$200.00'));
  });

  it('says so when no job was created', async () => {
    h.create.mockResolvedValue({ ok: false, error: 'validation_failed' });
    render(<ProjectDeskPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Estimates' }));
    tool('Detail'); tool('Estimate Builder'); tool('Convert to Job');
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'No job was created. validation_failed'));
  });

  it('sets a job price from the builder', async () => {
    lists.Job = [row('art-1', 'Job', { estimateLineItems: [{ id: 'l1', description: 'Oak', category: 'materials', qty: 1, unitCost: 250, markupPct: 0 }], estimateTaxRate: 0 })];
    render(<ProjectDeskPanel />);
    tool('Detail'); tool('Estimate Builder'); tool('Use as Job Price');
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('art-1', { data: { value: 250 } }));
  });
});

describe('photos', () => {
  it('stores the picture, shows it, and deletes it', async () => {
    render(<ProjectDeskPanel />);
    tool('Detail'); tool('Photos');
    type('e.g. Kitchen', 'Pantry');
    fireEvent.change(screen.getByLabelText('Picture'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    tool('Log Entry');
    expect(await screen.findByAltText('Before: Pantry')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA');
    expect(calls('job-photos-add')[0]).toMatchObject({ jobId: 'art-1', kind: 'before' });
    tool('Delete');
    await waitFor(() => expect(screen.queryByAltText('Before: Pantry')).toBeNull());
    expect(calls('job-photos-delete')).toEqual([{ id: 'p1' }]);
  });

  it('shows why a picture was not saved', async () => {
    h.shrink.mockRejectedValueOnce(new Error('Choose a picture file.'));
    render(<ProjectDeskPanel />);
    tool('Detail'); tool('Photos');
    fireEvent.change(screen.getByLabelText('Picture'), { target: { files: [new File(['x'], 'a.txt')] } });
    tool('Log Entry');
    expect(await screen.findByText('Choose a picture file.')).toBeInTheDocument();
  });
});

describe('useJobDesk', () => {
  const EMPTY = { a: [] as number[], b: 0 };
  it('groups quick edits, and an old list never brings back older values', async () => {
    const store = vi.fn(async () => {});
    const { result } = renderHook(() => useJobDesk(EMPTY, store));
    act(() => { result.current.edit('b', () => 1); });
    expect(store).not.toHaveBeenCalled();
    act(() => { result.current.open('j1', { a: [1] }); });
    act(() => { result.current.edit('a', (p) => [...p, 2]); result.current.edit('b', () => 5); });
    await waitFor(() => expect(result.current.save).toBe('saved'));
    expect(store.mock.calls).toEqual([['j1', { a: [1, 2], b: 5 }]]);
    act(() => { result.current.open('j2', {}); result.current.open('j1', { a: [1] }); });
    expect(result.current.fields).toEqual({ a: [1, 2], b: 5 });
  });

  it('saves what is pending when the desk closes', async () => {
    const store = vi.fn(async () => {});
    const { result, unmount } = renderHook(() => useJobDesk(EMPTY, store));
    act(() => { result.current.open('j1', {}); result.current.edit('b', () => 7); });
    unmount();
    await waitFor(() => expect(store).toHaveBeenCalledWith('j1', { b: 7 }));
  });
});

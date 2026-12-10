// §6-flagged fixer-authored gate for FIX-welding-012 (B6).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { actionOf } from './helpers/exercise';

const lensRunMock = vi.fn();
const fetchMock = vi.fn();
const JOB = { id: 'job_1', title: 'Frame weld', client: 'Acme' };

vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => <div>chart</div> }));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

beforeEach(() => {
  lensRunMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, dtuId: 'dtu_photo1' }) });
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const action = actionOf(a);
    if (action === 'ops-summary') return { data: { ok: true, result: { activeJobs: 1, completedJobs: 0, pipelineValue: 0, outstanding: 0, collected: 0, overdueInvoices: 0, certAtRisk: 0 } } };
    if (action === 'calendar') return { data: { ok: true, result: { days: [{ date: '2026-03-10', jobs: [JOB] }], unscheduled: [], crewLoad: {}, scheduledCount: 1 } } };
    if (action === 'job-list') return { data: { ok: true, result: { jobs: [JOB] } } };
    if (action === 'photo-list') return { data: { ok: true, result: { photos: [], byStage: {} } } };
    if (action === 'photo-attach') return { data: { ok: true, result: { photo: { id: 'ph_1', url: (a[2] as { url: string }).url }, photoCount: 1 } } };
    return { data: { ok: true, result: {} } };
  });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
});

describe('FIX-welding-012 field photo upload', () => {
  it('uploads a photo file and attaches its stream URL to the job', async () => {
    const { WeldingOperations } = await import('@/components/welding/WeldingOperations');
    render(<WeldingOperations />);
    await settle();
    const tab = screen.getAllByRole('button').find((x) => (x.textContent || '').trim() === 'Photos');
    expect(tab).toBeTruthy();
    await act(async () => { fireEvent.click(tab!); await new Promise((r) => setTimeout(r, 25)); });
    const select = screen.getByDisplayValue('Select a job to document…') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'job_1' } });
    await screen.findByLabelText('Upload a field photo');
    const input = screen.getByLabelText('Upload a field photo') as HTMLInputElement;
    const file = new File(['fake-bytes'], 'root-pass.jpg', { type: 'image/jpeg' });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); await new Promise((r) => setTimeout(r, 30)); });
    expect(fetchMock).toHaveBeenCalledWith('/api/artifact/upload', expect.objectContaining({ method: 'POST' }));
    const attach = lensRunMock.mock.calls.find((c) => actionOf(c) === 'photo-attach');
    expect(attach).toBeTruthy();
    expect((attach![2] as { url: string }).url).toContain('/api/artifact/dtu_photo1/stream');
  });
});

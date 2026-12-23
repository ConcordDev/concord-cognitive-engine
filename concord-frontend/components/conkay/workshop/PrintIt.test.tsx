/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as show, screen } from '@testing-library/react';

const lensRun = vi.fn();
const fetchApprovals = vi.fn();
const decideApproval = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/concord-local/model', () => ({ fetchApprovals: (...a: unknown[]) => fetchApprovals(...a), decideApproval: (...a: unknown[]) => decideApproval(...a) }));
import { PrintIt } from './PrintIt';

const render = (ui: React.ReactElement) => show(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const voron = { id: 'prn_1', name: 'Voron', computer: 'Shop PC', materials: ['ABS', 'PLA'], canSlice: true, tested: false, reachable: true, why: null };
const at = (state: string, more = {}) => ({ state, file: null, progress: null, secondsLeft: null, nozzle: { now: 21, target: 0 }, bed: null, message: null, ...more });
const printing = at('printing', { file: 'clip.gcode', progress: 0.25, secondsLeft: 5400, nozzle: { now: 209.6, target: 210 } });
let world: { printers: unknown[]; parts: unknown[]; jobs: Record<string, unknown>[]; status: unknown; refuse: Record<string, { message: string; error?: string }> };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  world = { printers: [voron], parts: [{ name: 'clip', qty: 1, size: '40 mm', material: 'PLA (3D-print)' }], jobs: [], status: at('idle'), refuse: {} };
  lensRun.mockReset(); fetchApprovals.mockReset(); decideApproval.mockReset();
  fetchApprovals.mockResolvedValue([]); decideApproval.mockResolvedValue(undefined);
  lensRun.mockImplementation(async ({ action, input }: { action: string; input: Record<string, unknown> }) => {
    const no = world.refuse[action];
    if (no && !(action === 'print' && input.otherMaterial)) return { data: { ok: false, ...no } };
    const job = { id: 'j1', printerId: 'prn_1', state: 'waiting', message: null };
    if (action === 'print' || action === 'resume') world.jobs = [job];
    const results: Record<string, unknown> = { list: { printers: world.printers }, parts: { parts: world.parts }, jobs: { jobs: world.jobs }, status: { status: world.status }, print: { job }, resume: { job }, pause: { done: true }, stop: { done: false, message: 'Voron has not said it stopped.' } };
    return { data: { ok: true, result: results[action] } };
  });
});
afterEach(() => { vi.useRealTimers(); });
const called = (action: string) => lensRun.mock.calls.map(([c]) => c).filter((c) => c.action === action);
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('PrintIt', () => {
  it('sends the part in the material it was checked in, asks, then shows what the printer says', async () => {
    render(<PrintIt buildId="bld_1" />);
    expect(await screen.findByText(/Voron: Ready/)).toBeInTheDocument();
    expect(screen.getByLabelText('Material')).toHaveValue('PLA');
    expect(screen.getByText(/has not been tried on a real one yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(await screen.findByText(/Shop PC is preparing the print/)).toBeInTheDocument();
    expect(called('print')[0].input).toEqual({ printerId: 'prn_1', buildId: 'bld_1', part: 'clip', material: 'PLA' });

    fetchApprovals.mockResolvedValue([{ id: 'other', kind: 'file_write', workspaceId: 'prn_1', summary: 'Write notes' }, { id: 'a1', kind: 'printer_print', workspaceId: 'prn_1', summary: 'Print "clip" in PLA on Voron (about 42m)', warning: 'Check that the plate is empty.' }]);
    await pass(2_500);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Print "clip" in PLA on Voron (about 42m)');
    fireEvent.click(screen.getByRole('button', { name: 'Yes, start' }));
    await pass(50);
    expect(decideApproval.mock.calls[0].slice(1)).toEqual(['a1', 'approved']);
    expect(screen.queryByText(/It will ask you/)).toBeNull();

    fetchApprovals.mockResolvedValue([]);
    world.jobs = [{ ...world.jobs[0], state: 'sent' }]; world.status = printing;
    await pass(2_500);
    expect(screen.getByTestId('printer-status')).toHaveTextContent('Voron: Printing');
    expect(screen.getByTestId('printer-status')).toHaveTextContent('25% · about 1 h 30 min left · nozzle 210 of 210 °C');
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
    world.status = at('finished');
    await pass(10_500);
    expect(screen.getByTestId('printer-status')).toHaveTextContent('Finished');
  });

  it('pauses at once, asks twice before stopping, and says when the printer did not confirm', async () => {
    world.status = printing;
    render(<PrintIt buildId="bld_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await pass(50);
    expect(called('pause')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(called('stop')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Stop for good' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('has not said it stopped');
  });

  it('resuming waits for a yes, and a no is reported', async () => {
    world.status = at('paused', { progress: 0.5 });
    render(<PrintIt buildId="bld_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    await pass(50);
    fetchApprovals.mockResolvedValue([{ id: 'a2', kind: 'printer_print', workspaceId: 'prn_1', summary: 'Resume on Voron', warning: null }]);
    await pass(2_500);
    decideApproval.mockRejectedValueOnce(new Error('No signing key is set up on this server.'));
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No signing key');
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    world.jobs = [{ ...world.jobs[0], state: 'refused', message: 'You said no.' }];
    await pass(2_500);
    expect(screen.getByRole('alert')).toHaveTextContent('You said no.');
  });

  it('another material than the one checked has to be chosen', async () => {
    world.refuse.print = { error: 'other_material', message: 'This part was checked in PLA.' };
    render(<PrintIt buildId="bld_1" />);
    fireEvent.change(await screen.findByLabelText('Material'), { target: { value: 'ABS' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Print it in ABS anyway' }));
    await pass(50);
    expect(called('print')[1].input).toMatchObject({ material: 'ABS', otherMaterial: true });
  });

  it('with no printer it explains how to add one; offline or not set up, it says so; with nothing to print it stays away', async () => {
    world.printers = [];
    const a = render(<PrintIt buildId="b" />);
    expect(await screen.findByTestId('printer-setup')).toHaveTextContent('nothing prints until you say yes');
    a.unmount();
    world.printers = [{ ...voron, reachable: false, why: 'Concord Local is not running on Shop PC.' }];
    const b = render(<PrintIt buildId="b" />);
    expect(await screen.findByText('Concord Local is not running on Shop PC.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();
    expect(called('status')).toHaveLength(0);
    b.unmount();
    world.printers = [{ ...voron, materials: [] }];
    const c = render(<PrintIt buildId="b" />);
    expect(await screen.findByText(/Set up its slicer on Shop PC/)).toBeInTheDocument();
    c.unmount();
    world.parts = [];
    const d = render(<PrintIt buildId="b" />);
    await pass(50);
    expect(d.container).toBeEmptyDOMElement();
  });

  it('says so when the printers cannot be read, or stop answering', async () => {
    world.refuse.list = { message: 'Sign in to use your printers.' };
    const a = render(<PrintIt buildId="b" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in');
    a.unmount();
    world.refuse = { status: { message: 'Could not reach the printer.' } };
    render(<PrintIt buildId="b" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the printer.');
  });
});

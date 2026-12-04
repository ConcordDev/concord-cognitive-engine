import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { pinTicket, type Send } from '@/components/code/pipeline/pipelineApi';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import type { PinRunner } from '@/components/code/pinProtocol';

/**
 * CC-RV-01 from the board, browser half. The server is a fake `send` that answers
 * like routes/concord-code.js; the runner is a fake that reports counts. What this
 * pins: the browser runs the SERVER's copies, hands back the job's patch hash and
 * the counts it saw, and shows only the server's answer (label, receipt, status).
 */
afterEach(cleanup);

const PRISTINE = 'export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n';
const FIXED = 'export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n';
const PIN = "test('qty', () => {});\n";
const HASH = 'sha256:' + 'a'.repeat(64);
const DIGEST = 'b'.repeat(64);

/** A runner that fails the pristine leg and passes the fix, recording what it was given. */
function runner(pristineFails = true) {
  const seen: string[] = [];
  const r: PinRunner = async ({ sourceCode }) => {
    seen.push(sourceCode);
    const failing = sourceCode === PRISTINE && pristineFails;
    return {
      outcome: { ranLocally: true, timedOut: false, elapsedMs: 5, result: { stdout: '', stderr: '' } },
      summary: { total: 1, passed: failing ? 0 : 1, failed: failing ? 1 : 0, failures: [] },
    } as unknown as Awaited<ReturnType<PinRunner>>;
  };
  return { r, seen };
}

function server(over: Partial<Record<'job' | 'redeem' | 'receipt', { status: number; body: Record<string, unknown> | null }>> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const send: Send = async (method, url, body) => {
    calls.push({ method, url, body });
    if (url.endsWith('/pin-job')) return over.job ?? { status: 200, body: { ok: true, job: { id: 'J1' }, token: 'tok', patchHash: HASH, gate: {} } };
    if (url.endsWith('/redeem')) return over.redeem ?? { status: 200, body: { ok: true, job: { id: 'J1', payload: { kind: 'pin', path: 'src/total.js', pinPath: 'src/total.pin.test.js', language: 'javascript', pristine: PRISTINE, fixed: FIXED, pinTest: PIN } } } };
    if (url.endsWith('/receipt')) {
      const d = (body as { device: { patchHash: string; pristine: { failed: number }; fixed: { failed: number } } }).device;
      const held = d.pristine.failed > 0 && d.fixed.failed === 0;
      return over.receipt ?? { status: 200, body: { ok: true, receipt: { execution: d.patchHash === HASH ? 'DEVICE_EXECUTED' : 'NOT_EXECUTED', deviceRefused: d.patchHash === HASH ? null : 'patch_mismatch', signature: { digest: DIGEST } }, ticket: { id: 'T-1', status: held ? 'VERIFIED' : 'OPEN' } } };
    }
    return { status: 404, body: null };
  };
  return { send, calls };
}

describe('pinTicket', () => {
  it('runs the server copies on this device and reports the counts with the job patch hash', async () => {
    const { send, calls } = server();
    const { r, seen } = runner();
    const out = await pinTicket({ ticketId: 'T-1', projectId: 'P1', path: 'src/total.js', pinPath: 'src/total.pin.test.js' }, send, r);
    expect(calls.map((c) => c.url)).toEqual([
      '/api/concord-code/tickets/T-1/pin-job', '/api/concord-code/jobs/J1/redeem', '/api/concord-code/jobs/J1/receipt',
    ]);
    expect(calls[0].body).toEqual({ projectId: 'P1', path: 'src/total.js', pinPath: 'src/total.pin.test.js' });
    expect(calls[1].body).toEqual({ token: 'tok' });
    expect(seen).toEqual([PRISTINE, FIXED]);
    const device = (calls[2].body as { device: Record<string, unknown> }).device;
    expect(device).toMatchObject({
      execution: 'DEVICE_EXECUTED', runner: 'browser', language: 'javascript', pinPath: 'src/total.pin.test.js', patchHash: HASH,
      pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 },
    });
    expect(out).toMatchObject({ ok: true, execution: 'DEVICE_EXECUTED', receiptId: DIGEST, ticketStatus: 'VERIFIED', refused: null });
  });
  it('a pin that passes on the committed code stops after one leg; the status is whatever the server says', async () => {
    const { send, calls } = server();
    const { r, seen } = runner(false);
    const out = await pinTicket({ ticketId: 'T-1', projectId: 'P1', path: 'src/total.js', pinPath: 'src/total.pin.test.js' }, send, r);
    expect(seen).toEqual([PRISTINE]);
    expect((calls[2].body as { device: { fixed: unknown } }).device.fixed).toEqual({ ran: false, total: 0, passed: 0, failed: 0 });
    expect(out).toMatchObject({ ok: true, ticketStatus: 'OPEN' });
    if (out.ok) expect(out.verdict.reason).toBe('pin_not_failing');
  });
  it('server refusals come back with their stage and the server reason; nothing runs', async () => {
    const { r, seen } = runner();
    const a = await pinTicket({ ticketId: 'T-1', projectId: 'P1', path: 'a.js', pinPath: 'b.js' }, server({ job: { status: 409, body: { ok: false, error: 'no_commit' } } }).send, r);
    expect(a).toEqual({ ok: false, stage: 'job', error: 'no_commit' });
    const b = await pinTicket({ ticketId: 'T-1', projectId: 'P1', path: 'a.js', pinPath: 'b.js' }, server({ redeem: { status: 409, body: { ok: false, error: 'job_expired' } } }).send, r);
    expect(b).toEqual({ ok: false, stage: 'redeem', error: 'job_expired' });
    const c = await pinTicket({ ticketId: 'T-1', projectId: 'P1', path: 'a.js', pinPath: 'b.js' }, async () => ({ status: 0, body: null }), r);
    expect(c).toEqual({ ok: false, stage: 'job', error: 'unreachable' });
    expect(seen).toEqual([]);
  });
});

describe('board', () => {
  const EV: TicketEvent[] = [
    { ticketId: 'T-1', seq: 1, kind: 'opened', data: { title: 'qty ignored', status: 'OPEN' } },
    { ticketId: 'T-2', seq: 2, kind: 'opened', data: { title: 'rounding', status: 'OPEN' } },
    { ticketId: 'T-2', seq: 3, kind: 'pin', data: { pin: { held: false, execution: 'DEVICE_EXECUTED', refused: null, path: 'a.js', pin_path: 'b.js', receipt_digest: 'c'.repeat(64) } } },
    { ticketId: 'T-3', seq: 4, kind: 'opened', data: { title: 'tax', status: 'OPEN' } },
    { ticketId: 'T-3', seq: 5, kind: 'pin', data: { pin: { held: true, execution: 'DEVICE_EXECUTED', refused: null, path: 'a.js', pin_path: 'b.js', receipt_digest: DIGEST } } },
    { ticketId: 'T-3', seq: 6, kind: 'status', data: { status: 'FIXED_PENDING_VERIFY' } },
    { ticketId: 'T-3', seq: 7, kind: 'receipt', data: { status: 'VERIFIED', verification: 'DEVICE_EXECUTED', receipt_id: DIGEST } },
  ];
  it('folds the pin and receipt events the server writes', () => {
    const t = Object.fromEntries(foldBoard(EV).map((x) => [x.id, x]));
    expect(t['T-2'].pin).toMatchObject({ held: false, pinPath: 'b.js' });
    expect(t['T-2'].receiptId).toBeUndefined();
    expect(t['T-3']).toMatchObject({ status: 'VERIFIED', verification: 'DEVICE_EXECUTED', receiptId: DIGEST });
  });
  it('shows the pin control only on pinnable tickets and only when a pin handler is given', () => {
    const tickets = foldBoard(EV);
    const { rerender } = render(<TicketBoard tickets={tickets} />);
    expect(screen.queryByText('Run pin on this device')).toBeNull();
    rerender(<TicketBoard tickets={tickets} paths={['a.js', 'b.js']} onPin={async () => ({ ok: false, stage: 'job', error: 'x' })} />);
    expect(screen.getByTestId('pf-pin-open-T-1')).toBeTruthy();
    expect(screen.queryByTestId('pf-pin-open-T-3')).toBeNull();
    expect(screen.getByTestId('pf-proof-T-3').textContent).toContain('ran on your device');
    expect(screen.getByTestId('pf-proof-T-2').textContent).toContain('did not hold');
  });
  it('runs the pin with the picked files and shows the server receipt', async () => {
    const onPin = vi.fn(async () => ({ ok: true as const, verdict: { holds: true, reason: null } as never, execution: 'DEVICE_EXECUTED', receiptId: DIGEST, refused: null, ticketStatus: 'VERIFIED' }));
    render(<TicketBoard tickets={foldBoard(EV.slice(0, 1))} paths={['src/total.js', 'src/total.pin.test.js']} onPin={onPin} />);
    fireEvent.click(screen.getByTestId('pf-pin-open-T-1'));
    const run = screen.getByText('Run pin on the fix') as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Changed file'), { target: { value: 'src/total.js' } });
    fireEvent.change(screen.getByLabelText('Pin test'), { target: { value: 'src/total.pin.test.js' } });
    fireEvent.click(run);
    await waitFor(() => expect(screen.getByTestId('pf-pin-result')).toBeTruthy());
    expect(onPin).toHaveBeenCalledWith({ ticketId: 'T-1', path: 'src/total.js', pinPath: 'src/total.pin.test.js' });
    expect(screen.getByTestId('pf-pin-label').textContent).toBe('Ran on your device');
    expect(screen.getByTestId('pf-pin-receipt').textContent).toBe(DIGEST.slice(0, 16));
  });
  it('a DEVICE_EXECUTED answer without a receipt id is not shown as run on the device', async () => {
    render(<TicketBoard tickets={foldBoard(EV.slice(0, 1))} paths={['a.js', 'b.js']} onPin={async () => ({ ok: true, verdict: { holds: true, reason: null } as never, execution: 'DEVICE_EXECUTED', receiptId: null, refused: null, ticketStatus: 'OPEN' })} />);
    fireEvent.click(screen.getByTestId('pf-pin-open-T-1'));
    fireEvent.change(screen.getByLabelText('Changed file'), { target: { value: 'a.js' } });
    fireEvent.change(screen.getByLabelText('Pin test'), { target: { value: 'b.js' } });
    fireEvent.click(screen.getByText('Run pin on the fix'));
    await waitFor(() => expect(screen.getByTestId('pf-pin-label').textContent).toBe('Not executed'));
  });
});

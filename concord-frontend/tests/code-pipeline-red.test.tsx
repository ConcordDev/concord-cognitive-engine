import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { pinRedCheck, type Send } from '@/components/code/pipeline/pipelineApi';
import { runPinRed, type PinRunner } from '@/components/code/pinProtocol';
import { foldBoard } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';

/**
 * The red check from the board: the pin runs once, on this device, against the
 * committed code the SERVER hands out. It should fail. The result is recorded on
 * the ticket by the server; nothing here verifies a ticket.
 */
afterEach(cleanup);

const OLD = 'export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n';
const PIN = "test('qty', () => {});\n";
const HASH = 'sha256:' + 'c'.repeat(64);
const runner = (failed: number, ran = true): { r: PinRunner; seen: string[] } => {
  const seen: string[] = [];
  return {
    seen,
    r: async ({ sourceCode }) => {
      seen.push(sourceCode);
      return { outcome: { ranLocally: ran, timedOut: false, elapsedMs: 3, result: { stdout: '', stderr: ran ? '' : 'boom' } }, summary: ran ? { total: 1, passed: 1 - failed, failed, failures: [] } : null } as unknown as Awaited<ReturnType<PinRunner>>;
    },
  };
};

function server(reply?: { status: number; body: Record<string, unknown> }) {
  const calls: { url: string; body: unknown }[] = [];
  const send: Send = async (_m, url, body) => {
    calls.push({ url, body });
    if (url.endsWith('/pin-red-job')) return { status: 200, body: { ok: true, job: { id: 'R1' }, token: 't', patchHash: HASH } };
    if (url.endsWith('/redeem')) return { status: 200, body: { ok: true, job: { id: 'R1', payload: { kind: 'pin_red', path: 'src/total.js', pinPath: 'src/total.pin.test.js', language: 'javascript', pristine: OLD, pinTest: PIN } } } };
    if (url.endsWith('/red-report')) return reply ?? { status: 200, body: { ok: true, red: {}, ticket: { id: 'T-1', status: 'OPEN' } } };
    return { status: 404, body: null };
  };
  return { send, calls };
}

describe('runPinRed', () => {
  it('fails on the committed code: fails = true; passing or not running is never "fails"', async () => {
    expect((await runPinRed({ pristineSource: OLD, pinTest: PIN, language: 'javascript' }, runner(1).r)).fails).toBe(true);
    const pass = await runPinRed({ pristineSource: OLD, pinTest: PIN, language: 'javascript' }, runner(0).r);
    expect([pass.fails, pass.reason]).toEqual([false, 'pin_not_failing']);
    const crash = await runPinRed({ pristineSource: OLD, pinTest: PIN, language: 'javascript' }, runner(0, false).r);
    expect([crash.fails, crash.reason]).toEqual([false, 'pin_did_not_run']);
    expect((await runPinRed({ pristineSource: OLD, pinTest: PIN, language: 'rust' }, runner(1).r)).reason).toBe('unsupported_language');
  });
});

describe('pinRedCheck', () => {
  it('runs the server copy of the committed file once and reports its counts with the job hash', async () => {
    const { send, calls } = server();
    const { r, seen } = runner(1);
    const out = await pinRedCheck({ ticketId: 'T-1', projectId: 'P1', path: 'src/total.js', pinPath: 'src/total.pin.test.js' }, send, r);
    expect(calls.map((c) => c.url)).toEqual(['/api/concord-code/tickets/T-1/pin-red-job', '/api/concord-code/jobs/R1/redeem', '/api/concord-code/jobs/R1/red-report']);
    expect(seen).toEqual([OLD]);
    expect((calls[2].body as { device: unknown }).device).toMatchObject({ execution: 'DEVICE_EXECUTED', runner: 'browser', patchHash: HASH, pinPath: 'src/total.pin.test.js', pristine: { ran: true, total: 1, passed: 0, failed: 1 } });
    expect(out).toMatchObject({ ok: true, ticketStatus: 'OPEN' });
  });
  it('a refused report is not shown as recorded', async () => {
    const out = await pinRedCheck({ ticketId: 'T-1', projectId: 'P1', path: 'a.js', pinPath: 'b.js' }, server({ status: 409, body: { ok: false, error: 'patch_mismatch' } }).send, runner(1).r);
    expect(out).toMatchObject({ ok: false, stage: 'receipt', error: 'patch_mismatch' });
  });
});

describe('board', () => {
  it('folds the pin_red event and shows it until a pin on the fix is recorded', () => {
    const t = foldBoard([
      { ticketId: 'T-1', seq: 1, kind: 'opened', data: { title: 'qty', status: 'OPEN' } },
      { ticketId: 'T-1', seq: 2, kind: 'pin_red', data: { pin_red: { fails: true, total: 1, failed: 1, path: 'a.js', pin_path: 'b.js' } } },
    ]);
    expect(t[0].red).toEqual({ fails: true, total: 1, failed: 1, path: 'a.js', pinPath: 'b.js' });
    render(<TicketBoard tickets={t} />);
    expect(screen.getByTestId('pf-proof-T-1').textContent).toContain('Pin fails on the old code (1 of 1), ran on your device. No fix verified yet.');
  });
  it('the red button runs the red check with the picked files and says what to do next', async () => {
    const onRed = vi.fn(async () => ({ ok: true as const, result: { fails: true, reason: null, leg: { ran: true, timedOut: false, total: 1, passed: 0, failed: 1, failures: [], elapsedMs: 1 }, language: 'javascript' as const, execution: 'DEVICE_EXECUTED' as const, label: 'ran on your device' as const }, recorded: true, ticketStatus: 'OPEN' }));
    const tickets = foldBoard([{ ticketId: 'T-1', seq: 1, kind: 'opened', data: { title: 'qty', status: 'OPEN' } }]);
    render(<TicketBoard tickets={tickets} paths={['a.js', 'b.js']} onPin={async () => ({ ok: false, stage: 'job', error: 'x' })} onRed={onRed} />);
    fireEvent.click(screen.getByTestId('pf-pin-open-T-1'));
    fireEvent.change(screen.getByLabelText('Changed file'), { target: { value: 'a.js' } });
    fireEvent.change(screen.getByLabelText('Pin test'), { target: { value: 'b.js' } });
    fireEvent.click(screen.getByText('Check it fails on the old code'));
    await waitFor(() => expect(screen.getByTestId('pf-red-result').textContent).toContain('fails on the committed code (1 of 1 failed)'));
    expect(onRed).toHaveBeenCalledWith({ ticketId: 'T-1', path: 'a.js', pinPath: 'b.js' });
  });
});

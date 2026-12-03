import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { foldBoard, columns, verificationLabel, releaseState, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import { ChangeCard } from '@/components/code/pipeline/ChangeCard';
import { BatchBar } from '@/components/code/pipeline/BatchBar';

/** CC-UI-03/05/06 pins. A fixture event stream, not a server: these are component checks only. */
afterEach(cleanup);
let seq = 0;
const ev = (ticketId: string, kind: string, data: Record<string, unknown>): TicketEvent => ({ ticketId, seq: ++seq, kind, data });
const STREAM: TicketEvent[] = [
  ev('FIX-a-001', 'opened', { title: 'Cart total wrong', status: 'OPEN', root_cause_group: 'cart-math', tier: 'CHEAP', batch_id: 'b1' }),
  ev('FIX-a-002', 'opened', { title: 'Cart tax wrong', status: 'open', root_cause_group: 'cart-math', tier: 'MID', batch_id: 'b1' }),
  ev('FIX-b-001', 'opened', { title: 'Spinner stuck', status: 'OPEN', tier: 'STRONG' }),
  ev('FIX-a-001', 'status', { status: 'FIXED_PENDING_VERIFY' }),
  ev('FIX-a-001', 'status', { status: 'VERIFIED' }),
  ev('FIX-b-001', 'kickback', { by: 'haiku-lane', reason: 'needs a repro' }),
  ev('FIX-a-002', 'status', { status: 'SOMETHING_ELSE' }),
];

describe('foldBoard / columns', () => {
  it('folds the stream: later events override, unknown statuses are ignored, kickback shown', () => {
    const t = Object.fromEntries(foldBoard(STREAM).map((x) => [x.id, x]));
    expect(t['FIX-a-001'].status).toBe('VERIFIED');
    expect(t['FIX-a-002'].status).toBe('OPEN');
    expect(t['FIX-b-001'].kickback).toEqual({ by: 'haiku-lane', reason: 'needs a repro' });
    expect(foldBoard([...STREAM].reverse())).toEqual(foldBoard(STREAM));
  });
  it('columns are in status order and grouped by root cause, ungrouped last', () => {
    const open = columns(foldBoard(STREAM)).find((c) => c.status === 'OPEN')!;
    expect(open.groups.map((g) => [g.group, g.tickets.map((x) => x.id)])).toEqual([['cart-math', ['FIX-a-002']], [null, ['FIX-b-001']]]);
  });
});

describe('TicketBoard', () => {
  it('renders columns, tier badges and the hand-back note; empty says so', () => {
    const onOpen = vi.fn();
    render(<TicketBoard tickets={foldBoard(STREAM)} onOpen={onOpen} />);
    expect(screen.getByTestId('pf-col-VERIFIED').textContent).toContain('Cart total wrong');
    expect(screen.getByTestId('pf-ticket-FIX-b-001').textContent).toContain('STRONG');
    expect(screen.getByTestId('pf-col-OPEN').textContent).toContain('Handed back by haiku-lane: needs a repro');
    fireEvent.click(screen.getByTestId('pf-ticket-FIX-a-002'));
    expect(onOpen).toHaveBeenCalledWith('FIX-a-002');
    cleanup();
    render(<TicketBoard tickets={[]} />);
    expect(screen.getByTestId('pf-board-empty')).toBeTruthy();
  });
});

describe('verification label (server field only)', () => {
  it('"Ran on your device" only with a receipt id; server EXECUTED never renders as executed', () => {
    expect(verificationLabel({ verification: 'DEVICE_EXECUTED', receiptId: 'rcpt_1' })).toMatchObject({ label: 'DEVICE_EXECUTED', text: 'Ran on your device' });
    expect(verificationLabel({ verification: 'DEVICE_EXECUTED' })).toMatchObject({ label: 'NOT_EXECUTED', note: 'No receipt for this run.' });
    expect(verificationLabel({ verification: 'DEVICE_EXECUTED', receiptId: '  ' }).label).toBe('NOT_EXECUTED');
    expect(verificationLabel({ verification: 'EXECUTED', receiptId: 'rcpt_1' })).toMatchObject({ label: 'NOT_EXECUTED', receiptId: null });
    expect(verificationLabel({ verification: 'TYPECHECKED' })).toMatchObject({ label: 'TYPECHECKED', text: 'Typechecked, not executed' });
    expect(verificationLabel({}).label).toBe('NOT_EXECUTED');
  });
  it('ChangeCard never shows "executed" text without a receipt, and opens the receipt drawer', () => {
    render(<ChangeCard change={{ ticketId: 'T1', summary: 'Guard null cart', files: ['lib/cart.ts'], verification: 'EXECUTED' }} />);
    expect(screen.getByTestId('pf-verification').dataset.label).toBe('NOT_EXECUTED');
    expect(screen.queryByText(/Ran on your device/)).toBeNull();
    expect(screen.queryByText(/Receipt/)).toBeNull();
    cleanup();
    render(<ChangeCard change={{ ticketId: 'T2', summary: 's', files: [], verification: 'DEVICE_EXECUTED', receiptId: 'rcpt_abcdef123456789', receipt: { execution: 'DEVICE_EXECUTED' } }} />);
    expect(screen.getByText('Ran on your device')).toBeTruthy();
    fireEvent.click(screen.getByText(/Receipt rcpt_abcdef1/));
    expect(screen.getByTestId('pf-receipt').textContent).toContain('DEVICE_EXECUTED');
  });
});

describe('BatchBar', () => {
  it('release is disabled while any ticket in the batch is not fixed or verified', () => {
    const tickets = foldBoard(STREAM).filter((t) => t.batchId === 'b1');
    expect(releaseState(tickets).blocking.map((t) => t.id)).toEqual(['FIX-a-002']);
    const onRelease = vi.fn();
    render(<BatchBar batchId="b1" tickets={tickets} held onHold={() => {}} onRelease={onRelease} />);
    const btn = screen.getByTestId('pf-release') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toContain('FIX-a-002 (Open)');
    cleanup();
    const ready = tickets.map((t) => ({ ...t, status: 'FIXED_PENDING_VERIFY' as const }));
    render(<BatchBar batchId="b1" tickets={ready} held onHold={() => {}} onRelease={onRelease} />);
    fireEvent.click(screen.getByTestId('pf-release'));
    expect(onRelease).toHaveBeenCalledOnce();
    expect(releaseState([]).canRelease).toBe(false);
  });
});

import { act as flush, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ guest: false }));
vi.mock('@/lib/guest', () => ({ useGuest: () => h.guest }));
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import { appPieces } from '@/components/lens/app-pieces';
import { appRun, useAppBoard, type BoardPlan, type Run } from '@/lib/app-board';

interface Board { thing: { id: string } | null; n: number }
interface Sent { action: string; input: Record<string, unknown>; answer: (r: unknown) => Promise<void>; refuse: (m: string) => Promise<void> }
let sent: Sent[];
const run: Run = <T,>(action: string, input: Record<string, unknown> = {}) => new Promise<T>((ok, no) => {
  sent.push({ action, input: structuredClone(input), answer: (r) => flush(async () => { ok(r as T); }), refuse: (m) => flush(async () => { no(new Error(m)); }) });
});
const PLAN: BoardPlan<Board> = {
  run, name: 'the shed', read: 'board', sample: 'try', idKey: 'thingId', idOf: (b) => b.thing?.id,
  made: (r, action) => (action === 'new' ? (r.thing as { id: string }).id : undefined), gone: (a) => a === 'bin', together: (a) => a === 'paint', watch: true,
};
const board = (id: string | null, n = 0): Board => ({ thing: id ? { id } : null, n });
const at = (i: number) => sent.at(i)!;
const open = async (start: string | null = null) => { const r = renderHook(() => useAppBoard(PLAN, start)); await at(-1).answer(h.guest ? { board: board('a') } : board('a')); return r.result; };
beforeEach(() => { sent = []; h.guest = false; });
afterEach(cleanup);

describe('one app, one board', () => {
  it('reads the board again after a save, then says what happened', async () => {
    const r = await open(); let got: unknown;
    flush(() => { void r.current.act('edit', { x: 1 }).then((v) => { got = v; }); });
    expect(at(-1)).toMatchObject({ action: 'edit', input: { x: 1 } }); expect(r.current.busy).toBe(true);
    await at(-1).answer({ note: 'Edited.' }); expect(r.current.said).toBeNull(); expect(at(-1).action).toBe('board');
    await at(-1).answer(board('a', 2)); expect(r.current).toMatchObject({ busy: false, stamp: 1, said: { text: 'Edited.' }, b: { n: 2 } }); expect(got).toEqual({ note: 'Edited.' });
  });
  it('shows a refusal in the server’s words, or hands it to the form that asked', async () => {
    const r = await open(), onRefuse = vi.fn();
    flush(() => { void r.current.act('edit', { x: 1 }); }); await at(-1).refuse('No room left.'); expect(r.current.said).toEqual({ text: 'No room left.', bad: true });
    flush(() => { void r.current.act('edit', { x: 2, onRefuse }); }); expect(at(-1).input).toEqual({ x: 2 }); await at(-1).refuse('Still no.'); expect(onRefuse).toHaveBeenCalledWith('Still no.'); expect(r.current.said).toBeNull();
  });
  it('never calls a save that landed a failure', async () => {
    const r = await open(); flush(() => { void r.current.act('edit'); }); await at(-1).answer({}); await at(-1).refuse('offline');
    expect(r.current.said).toEqual({ text: 'Saved, but the shed would not refresh. Reload to see it.', bad: true });
  });
  it('sends the same press once and keeps a different one waiting its turn', async () => {
    const r = await open(), before = sent.length;
    flush(() => { void r.current.act('edit', { x: 1 }); void r.current.act('edit', { x: 1 }); void r.current.act('edit', { x: 2 }); });
    expect(sent.slice(before).map((s) => s.input)).toEqual([{ x: 1 }]);
    await at(-1).answer({}); await at(-1).answer(board('a')); expect(at(-1).input).toEqual({ x: 2 });
    await at(-1).answer({}); await at(-1).answer(board('a')); expect(sent.filter((s) => s.action === 'edit')).toHaveLength(2);
  });
  it('does not let a slow old answer cover a newer one', async () => {
    const r = await open('a'); flush(() => r.current.choose('b')); const slow = at(-1); flush(() => r.current.choose('c')); const quick = at(-1);
    await quick.answer(board('c', 3)); await slow.answer(board('b', 2)); expect(r.current.b).toEqual(board('c', 3));
  });
  it('moves to what was just made, once, and lets go of what was removed', async () => {
    const r = await open('a'); flush(() => { void r.current.act('new'); }); await at(-1).answer({ thing: { id: 'z' } }); expect(at(-1).input).toEqual({ thingId: 'z' });
    const n = sent.length; await at(-1).answer(board('z')); expect(r.current.id).toBe('z'); expect(sent).toHaveLength(n);
    flush(() => { void r.current.act('bin', { id: 'z' }); }); await at(-1).answer({}); expect(at(-1).input).toEqual({ thingId: null }); await at(-1).answer(board(null)); expect(r.current.id).toBeNull();
  });
  it('offers another go when the board would not open', async () => {
    const { result: r } = renderHook(() => useAppBoard(PLAN)); await at(-1).refuse('offline'); expect(r.current).toMatchObject({ failed: 'offline', b: null });
    flush(() => r.current.retry()); await at(-1).answer(board('a')); expect(r.current).toMatchObject({ failed: '', b: { thing: { id: 'a' } } });
  });
  it('looks again when the person comes back', async () => {
    await open(); const n = sent.length; flush(() => { document.dispatchEvent(new Event('visibilitychange')); }); expect(sent).toHaveLength(n + 1);
  });
});

describe('the sample', () => {
  it('replays a visitor’s steps, joins the ones that belong together and saves nothing', async () => {
    h.guest = true; const r = await open(); expect(at(-1)).toMatchObject({ action: 'try', input: { steps: [] } });
    const go = async (action: string, input: Record<string, unknown>) => { flush(() => { void r.current.act(action, input); }); await at(-1).answer({ board: board('a'), result: {} }); };
    await go('paint', { colour: 'red' }); await go('paint', { colour: 'blue' }); await go('edit', { x: 1 });
    expect(at(-1).input.steps).toEqual([{ action: 'paint', input: { colour: 'blue' } }, { action: 'edit', input: { x: 1 } }]); expect(sent.every((s) => s.action === 'try')).toBe(true);
  });
  it('drops a refused step, so the next one still works', async () => {
    h.guest = true; const r = await open(); flush(() => { void r.current.act('edit', { bad: 1 }); }); await at(-1).refuse('No.');
    flush(() => { void r.current.act('edit', { x: 1 }); }); expect(at(-1).input.steps).toEqual([{ action: 'edit', input: { x: 1 } }]);
  });
  it('keeps the sample and a person’s own work apart', async () => {
    const r = await open('mine'); flush(() => r.current.swap(true)); expect(r.current).toMatchObject({ b: null, id: null, sample: true }); expect(at(-1)).toMatchObject({ action: 'try', input: { steps: [], thingId: null } });
    const late = at(-1); flush(() => r.current.swap(false)); expect(at(-1).action).toBe('board'); await at(-1).answer(board('mine')); await late.answer({ board: board('made-up') }); expect(r.current.b).toEqual(board('mine'));
  });
});

describe('the pieces', () => {
  const { Slip, Fold, Remove, Copy } = appPieces({ slip: 'mine' });
  it('clears a form only once it saved', async () => {
    const onSave = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({}); render(<Slip label="Add" onSave={onSave}><input name="what" aria-label="What" /></Slip>);
    const box = screen.getByLabelText<HTMLInputElement>('What'), form = screen.getByRole('form', { name: 'Add' }); expect(form.className).toBe('mine'); fireEvent.change(box, { target: { value: 'nails' } });
    await flush(async () => { fireEvent.submit(form); }); expect(box.value).toBe('nails'); await flush(async () => { fireEvent.submit(form); }); expect(box.value).toBe('');
  });
  it('asks before removing', () => {
    const onYes = vi.fn(); render(<Remove what="the shed" busy={false} onYes={onYes} />); fireEvent.click(screen.getByRole('button', { name: 'Remove the shed' })); expect(onYes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Keep')); fireEvent.click(screen.getByRole('button', { name: 'Remove the shed' })); fireEvent.click(screen.getByRole('button', { name: 'Yes, remove the shed' })); expect(onYes).toHaveBeenCalledOnce();
  });
  it('folds away, and only says copied when it was', async () => {
    render(<Fold title="More">{(close) => <button type="button" onClick={close}>Done</button>}</Fold>); fireEvent.click(screen.getByText('More')); fireEvent.click(screen.getByText('Done')); expect(screen.queryByText('Done')).toBeNull();
    const writeText = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText } }); render(<Copy text="x" />);
    await flush(async () => { fireEvent.click(screen.getByText('Copy the link')); }); expect(screen.queryByText('Copied')).toBeNull(); await flush(async () => { fireEvent.click(screen.getByText('Copy the link')); }); expect(screen.getByText('Copied')).toBeTruthy();
  });
});

describe('appRun', () => {
  it('sends the person’s own day and throws the server’s words', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: true, result: { a: 1 } } }).mockResolvedValueOnce({ data: { ok: false, message: 'Not yours.' } });
    await expect(appRun('shed')('look')).resolves.toEqual({ a: 1 }); expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'shed', action: 'look', input: { today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } });
    await expect(appRun('shed')('look')).rejects.toThrow('Not yours.');
  });
});

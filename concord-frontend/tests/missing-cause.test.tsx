// "What's missing?": reading a table, asking about it, and saying only what the server found.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import { MissingCause, sayMissing, type MissingAnswer } from '@/components/missing-cause/MissingCause';
import { sampleTable } from '@/components/missing-cause/sample';
import { numberColumns, readTable } from '@/lib/table-text';

const base: MissingAnswer = { verdict: 'found', measured: 'strength', causes: ['cure_hours'], explained: 0.61, ordered: true, bent: null, checked: ['room_humidity', 'clamp_force'], notChecked: [], rows: 3, skipped: 0, typicalMiss: 2,
  candidates: [{ column: 'room_humidity', gain: 0.35, withIt: 0.96, leftover: [0.1, -0.1, 0] }], leftover: [{ row: 1, value: 3 }, { row: 2, value: -3 }, { row: 3, value: 1 }] };
const reply = (result: unknown) => lensRun.mockResolvedValue({ data: { ok: true, result } });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(() => { lensRun.mockReset(); });
afterEach(cleanup);

describe('reading a table', () => {
  it('takes commas, tabs, semicolons and quotes, and keeps two columns of one name apart', () => {
    expect(readTable('a,b\n1,"2,5"\n\n3,"say ""hi"""\r\n').rows).toEqual([{ a: '1', b: '2,5' }, { a: '3', b: 'say "hi"' }]);
    expect(readTable('a\tb\n1\t2').columns).toEqual(['a', 'b']);
    expect(readTable('x;x;\n1;2;3').columns).toEqual(['x', 'x (2)', 'Column 3']);
    expect(readTable('')).toEqual({ columns: [], rows: [] });
  });
  it('knows which columns are numbers that change', () => {
    const t = readTable('n,name,same,gaps\n"1,000",a,5,\n2,b,5,1\n3,c,5,2');
    expect(numberColumns(t.rows, t.columns)).toEqual(['n']);
  });
  it('has a sample it can read', () => {
    const t = readTable(sampleTable());
    expect([t.rows.length, numberColumns(t.rows, t.columns)]).toEqual([48, ['joint', 'cure_hours', 'clamp_force', 'room_humidity', 'strength']]);
  });
});

describe('what’s missing', () => {
  it('checks the sample, names what was left out, and moves the dots only when asked', async () => {
    reply(base);
    render(<MissingCause />);
    await press('Try a sample');
    expect(screen.getByText(/a made-up table/)).toBeInTheDocument();
    await press('Find what’s missing');
    expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'rnd', action: 'missing_cause', input: { result: 'strength', causes: ['cure_hours'], ordered: true } });
    expect(lensRun.mock.calls[0][0].input.rows).toHaveLength(48);
    expect(await screen.findByText('You’re missing room_humidity.')).toBeInTheDocument();
    expect(screen.getByText('cure_hours explains 61% of the change in strength. With room_humidity too, it’s 96%.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '61% explained' })).toBeInTheDocument();
    await press(/Add room_humidity and watch/);
    expect(screen.getByRole('img', { name: '96% explained' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /with room_humidity added/ })).toBeInTheDocument();
    // Another pick is another question, so the old answer goes.
    fireEvent.click(screen.getByRole('button', { name: 'clamp_force' }));
    expect(screen.queryByText('You’re missing room_humidity.')).toBeNull();
  });

  it('passes on the plain reason, and drops an answer that comes back too late', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, message: 'This needs at least 24 rows with every number filled in.' } });
    render(<MissingCause />);
    fireEvent.change(screen.getByLabelText(/Paste a table/), { target: { value: 'a,b\n1,2\n2,4\n3,7' } });
    fireEvent.change(screen.getByLabelText('What did you measure?'), { target: { value: 'b' } });
    expect(screen.getByRole('button', { name: 'Find what’s missing' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'a' }));
    await press('Find what’s missing');
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 24 rows');

    let answer!: (v: unknown) => void;
    lensRun.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await press('Find what’s missing');
    fireEvent.click(screen.getByLabelText(/in the order I measured them/));
    await act(async () => { answer({ data: { ok: true, result: base } }); });
    expect(screen.queryByText(/You’re missing/)).toBeNull();

    lensRun.mockRejectedValueOnce(new Error('offline'));
    await press('Find what’s missing');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be reached');
  });

  it('uses a table the app already has, and offers to keep the answer there', async () => {
    reply(base);
    const keep = vi.fn((title: string) => <span>Keep: {title}</span>);
    render(<MissingCause look="light" keep={keep} files={[{ id: 'f', name: 'Glue.csv', columns: ['cure_hours', 'strength', '_row'], rows: [{ cure_hours: 1, strength: 3, _row: 1 }, { cure_hours: 2, strength: 4, _row: 2 }] }]} />);
    fireEvent.change(screen.getByLabelText('Your files'), { target: { value: 'f' } });
    expect(within(screen.getByLabelText('What did you measure?')).queryByText('_row')).toBeNull();
    fireEvent.change(screen.getByLabelText('What did you measure?'), { target: { value: 'strength' } });
    fireEvent.click(screen.getByRole('button', { name: 'cure_hours' }));
    await press('Find what’s missing');
    expect(await screen.findByText('Keep: You’re missing room_humidity.')).toBeInTheDocument();
    expect(keep.mock.calls[0]).toHaveLength(2);
  });

  it('never says more than was found', () => {
    const say = (more: Partial<MissingAnswer>) => { const s = sayMissing({ ...base, candidates: [], ...more }); return `${s.title} ${s.text} ${s.more}`; };
    expect(say({ verdict: 'missing' })).toMatch(/isn’t in this table/);
    expect(say({ verdict: 'explained', explained: 0.9996 })).toMatch(/Nothing looks to be missing.*100%/);
    expect(say({ verdict: 'explained', explained: 0.996 })).toMatch(/99%/);
    expect(say({ verdict: 'shape', bent: 'cure_hours' })).toMatch(/too soon to say.*still follows cure_hours/);
    expect(say({ verdict: 'scatter', ordered: false })).toMatch(/like chance.*tick that box/);
    expect(sayMissing(base).more).toMatch(/To know if room_humidity is the cause, change it on purpose/);
  });
});

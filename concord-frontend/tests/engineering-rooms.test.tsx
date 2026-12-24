/**
 * The Calc Pad's rooms against the real server actions: parts and cost,
 * tolerance stacks, robots, units, the frame drawing, and what a finished
 * sheet can be sent on to.
 */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Row = Record<string, unknown>;
type Handler = (ctx: Row, artifact: Row, params: Row) => unknown;
const actions = new Map<string, Handler>();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/viz', () => ({ ChartKit: ({ data }: { data: unknown }) => <p>chart {JSON.stringify(data)}</p> }));
// The real guard needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));
vi.mock('../../server/lib/email-service.js', () => ({ sendEmail: async () => { throw new Error('this test must not send mail'); } }));
vi.mock('@/lib/api/client', () => ({
  lensRun: async (spec: string | { domain: string; name?: string; action?: string; input?: Row }, name?: string, input?: Row) => {
    const s = typeof spec === 'string' ? { domain: spec, name, input } : { domain: spec.domain, name: spec.name ?? spec.action, input: spec.input };
    const fn = actions.get(`${s.domain}.${s.name}`);
    if (!fn) return { data: { ok: false, error: `No action called ${s.domain}.${s.name}`, result: null } };
    return { data: JSON.parse(JSON.stringify(await fn({ actor: { userId: 'ann' }, userId: 'ann' }, { id: null, data: s.input ?? {}, meta: {} }, s.input ?? {}))) };
  },
}));

import { BomPanel } from '@/components/engineering/BomPanel';
import { CalcPad } from '@/components/engineering/CalcPad';
import { EngineeringFeaProvider, useEngineeringFea } from '@/components/engineering/EngineeringFeaProvider';
import { FrameDrawing, StackDrawing } from '@/components/engineering/pad/Drawings';
import { FeaReceipts, RobotsRoom, UnitStrip } from '@/components/engineering/Rooms';
import { TolerancePanel } from '@/components/engineering/TolerancePanel';

const press = async (name: string | RegExp, el: HTMLElement = document.body) => { await act(async () => { fireEvent.click(within(el).getAllByRole('button', { name })[0]); }); };
const type = (label: string | RegExp, value: string, i = 0) => fireEvent.change(screen.getAllByLabelText(label)[i], { target: { value } });
const says = (t: string | RegExp) => waitFor(() => expect(document.body.textContent).toMatch(t));

beforeAll(async () => {
  const add = (d: string, n: string, f: Handler) => { actions.set(`${d}.${n}`, f); };
  for (const m of [await import('../../server/domains/engineering.js'), await import('../../server/domains/robotics.js'), await import('../../server/domains/calendar.js')]) (m as unknown as { default: (r: typeof add) => void }).default(add);
});
beforeEach(() => { (globalThis as unknown as Row)._concordSTATE = { dtus: new Map() }; (globalThis as unknown as Row)._concordSaveStateDebounced = () => {}; push.mockClear(); });

describe('parts and cost', () => {
  it('adds up a list, marks the total too low while a price is missing, and old once the list changes', async () => {
    const first = render(<BomPanel />); await says('No parts on the list yet');
    await press('Item'); await press('Item');
    type('Part number', 'B-1'); type('Description', 'Bolt'); type('Quantity', '10'); type('Unit cost', '2'); type('Supplier', 'Acme'); type('Lead time in days', '14');
    type('Part number', 'P-1', 1);
    type('Overhead rate', '0.1'); type('Build quantity', '2');
    await press('Add up the cost');
    // 10 bolts at $2, twice over, plus 10%.
    await says(/Material Cost\$40/); await says(/Total Cost\$44/); await says(/Cost \/ Unit\$22/); await says(/1 of 2 parts have no price yet/); await says(/14 day lead/);
    expect(screen.getAllByRole('link', { name: /grainger/ })[0]).toHaveAttribute('href', expect.stringContaining('B-1'));
    type('Quantity', '11'); expect(screen.getByRole('alert')).toHaveTextContent(/Stale/);
    await waitFor(() => expect(screen.getByTestId('bom-save')).toHaveAttribute('data-state', 'saved'), { timeout: 3000 });
    first.unmount(); render(<BomPanel />);
    await waitFor(() => expect(screen.getAllByLabelText('Part number')[0]).toHaveValue('B-1'));
    await press('Delete item'); expect(screen.getAllByLabelText('Part number')).toHaveLength(1);
  });
});

describe('the tolerance stack', () => {
  it('draws the loop, works out the gap both ways and says when it can clash', async () => {
    render(<TolerancePanel />); await says('The stack draws itself here');
    expect(screen.getByRole('button', { name: 'Check the stack' })).toBeDisabled();
    type('Chain link name', 'Housing'); type('Chain link name', 'Shaft', 1);
    type('Housing nominal', '50'); type('Housing tolerance', '0.3'); type('Shaft nominal', '49.8'); type('Shaft tolerance', '0.4');
    await says(/Left over: 0\.2/);
    type('Smallest gap you need (optional)', '0.1'); await press('Check the stack');
    // Worst case is 0.3 + 0.4; the likely spread is the root of the squares.
    await says(/Closing Nominal0\.2000/); await says(/±0\.7000/); await says(/±0\.5000/); await says(/A gap of 0\.1 is not always there/); await says(/Interference risk/);
    await press(/Shaft: closes the gap/); await says(/Stale/); await says(/Left over: 99\.8/);
    await press('Link'); await press('Delete link Link 3'); await press('Confirm delete link Link 3');
    expect(screen.getAllByLabelText('Chain link name')).toHaveLength(2);
  });
  it('marks a loop that ends below nothing', () => {
    render(<StackDrawing links={[{ name: 'a', nominal: 5, tolerance: 0, direction: 1 }, { name: 'b', nominal: 8, tolerance: 0, direction: -1 }]} />);
    expect(screen.getByRole('img', { name: 'Left over: -3' })).toBeInTheDocument();
  });
});

describe('robots', () => {
  it('finds the tip, finds the angles, and says when a point is out of reach', async () => {
    render(<RobotsRoom />); await says('None yet.');
    await press('Find the tip'); expect(screen.getByRole('alert')).toHaveTextContent('Give each link length');
    type(/^Link lengths/, '300, 200'); type(/^Joint angles/, '0');
    await press('Find the tip'); expect(screen.getByRole('alert')).toHaveTextContent('Give 2 joint angles');
    type(/^Joint angles/, '0, 90'); await press('Find the tip');
    await says(/Tip300, 200 mm/); await says(/Longest reach500 mm/);
    await press('Find the angles'); expect(screen.getByRole('alert')).toHaveTextContent('Give the X and Y');
    type(/^Reach X/, '300'); type(/^Reach Y/, '200'); await press('Find the angles'); await says(/ResultReached/);
    type(/^Reach X/, '900'); await press('Find the angles'); await says(/Too far to reach/);
    type('Robot name', 'Welder'); await press('Add robot'); await says(/Welder/);
  });
});

describe('units', () => {
  it('converts, and asks for a number first', async () => {
    render(<UnitStrip />); await press('Convert'); expect(screen.getByRole('alert')).toHaveTextContent('Type a number first.');
    type('Value', '25.4'); await press('Convert'); await says(/25\.4 ?mm = 1/);
    type('Convert', '4'); expect(screen.getByLabelText('From')).toHaveValue('c');
  });
});

function Frame() { const fea = useEngineeringFea(); return <><FrameDrawing /><FeaReceipts /><button onClick={() => fea.runFEA()}>Solve</button></>; }
describe('the frame', () => {
  it('starts empty, draws an example only when asked, and shows how the solved frame bends', async () => {
    render(<EngineeringFeaProvider><Frame /></EngineeringFeaProvider>); await says('Your frame draws itself here');
    await press('Start from an example frame');
    expect(screen.getByRole('img', { name: '5 nodes, 4 members, 2 supports, 2 loads' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Blue shows how it bends/);
    await press('Solve'); await says(/Blue shows how it bends/); await says(/Factor of Safety/); await says(/N1: .*lb/);
  });
});

describe('sending a finished sheet on', () => {
  it('saves it as a part, opens it in ConKay, books a review and exports it', async () => {
    const files: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => { files.push(b); return 'blob:x'; }) as typeof URL.createObjectURL; URL.revokeObjectURL = vi.fn(); HTMLAnchorElement.prototype.click = vi.fn();
    render(<CalcPad />); await screen.findByRole('option', { name: /A992/ });
    await press('Try it with an example'); await press(/Run check/); await says(/used/);
    await press('Spreadsheet'); expect(files).toHaveLength(1);
    await press('Add to parts'); await says('Added to your parts list.');
    await press('Book a review'); type('Review day and time', '2031-05-06T10:00'); await press('Add to calendar'); await says(/Review booked for/);
    // The example carries a spread load, which a ConKay beam cannot, so it says so rather than dropping it.
    expect(screen.getByRole('button', { name: 'Open in ConKay' })).toBeDisabled();
    type(/^Spread/, '0'); await press(/Run check/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open in ConKay' })).toBeEnabled());
    await press('Open in ConKay'); await waitFor(() => expect(push).toHaveBeenCalledWith('/lenses/conkay'));
    await press('Copy'); await press('New sheet'); await says(/3 of 3/);
  });
});

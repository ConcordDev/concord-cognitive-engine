/** The Bench, used the way a person uses it, against a small stand-in for the server that keeps what it is told. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import Bench from '@/components/lab/Bench';
import { TestInLab } from '@/components/conkay/workshop/TestInLab';
import { pageHtml } from '@/components/lab/bench-tools';
import { endpointOf } from '@/components/lab/endpoint';
import { buffer, powder, serial } from '@/components/lab/formulas';
import { lensRun } from '@/lib/api/client';
import type { Entry } from '@/components/lab/useBench';
import { endpointOf as serverEndpoint } from '../../server/lib/lab-bench.js';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
const mock = vi.mocked(lensRun);
const reply = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } } as never);
const refuse = (error: string, message?: string) => Promise.resolve({ data: { ok: false, result: null, error, message } } as never);

type Rec = Record<string, any>;
let store: Rec, answers: Record<string, (p: Rec) => Promise<never>>;
const calls = (action: string) => mock.mock.calls.filter((c) => c[1] === action).map((c) => c[2] as Rec);
const at = '2026-12-23T12:00:00Z';
const steps = [{ order: 1, text: 'Fill the burette', durationMinutes: 5 }, { order: 2, text: 'Titrate to pink', critical: true, why: 'Past pink cannot be undone' }];
const proto = { id: 'p1', name: 'Titration', category: 'Analytical', version: 2, totalMinutes: 5, steps, description: 'Find the strength' };
const run = (over: Rec = {}) => ({ id: 'r1', kind: 'protocol', name: 'Titration', protocolId: 'p1', protocolName: 'Titration', protocolVersion: 2, steps: steps.map((s) => ({ ...s })), currentStep: 1, status: 'running', startedAt: at, stepStartedAt: new Date().toISOString(), ...over });
const page = (over: Rec = {}) => ({ id: 'n1', title: 'Trial 1', body: 'Endpoint 20.91 mL', status: 'draft', author: 'ada', mine: true, createdAt: at, updatedAt: at, project: 'Unfiled', ...over });
const naoh = { id: 'i1', name: 'NaOH 0.1 M', quantity: 250, unit: 'mL', location: 'B2', lot: 'NH-1', expiry: '2027-03-01' };

beforeEach(() => {
  window.history.replaceState(null, '', '/lenses/lab');
  store = { entries: [], protocols: [], runs: [], items: [], labs: [], inbox: [] };
  answers = {};
  mock.mockReset();
  mock.mockImplementation(((_d: string, action: string, p: Rec = {}) => {
    if (answers[action]) return answers[action](p);
    const lists: Rec = { 'notebook-list': { entries: store.entries }, 'protocol-list': { protocols: store.protocols }, 'run-list': { runs: store.runs }, 'inventory-list': { items: store.items }, 'org-list-mine': { labs: store.labs }, 'notebook-witness-inbox': { entries: store.inbox } };
    return reply(lists[action] || {});
  }) as never);
});
const open = async (at = '') => { window.history.replaceState(null, '', `/lenses/lab${at}`); render(<Bench />); await screen.findByLabelText('Lab rooms'); await waitFor(() => expect(screen.queryByLabelText('Opening your bench')).toBeNull()); };
const press = (name: string | RegExp, within_ = screen as unknown as ReturnType<typeof within>) => fireEvent.click(within_.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('opening the bench', () => {
  it('starts empty, with nothing invented', async () => {
    await open();
    expect(screen.getByText('No protocols yet')).toBeTruthy();
    expect(screen.queryByText(/Simulated|Streaming|7\.02/)).toBeNull();
    expect(screen.queryByText('CSV')).toBeNull();
  });
  it('asks a signed-out visitor to sign in and comes back here', async () => {
    answers['notebook-list'] = () => refuse('authentication required');
    await open();
    expect(screen.getByRole('link', { name: 'Sign in to start' }).getAttribute('href')).toBe('/login?from=%2Flenses%2Flab');
  });
  it('says so when Concord cannot be reached', async () => {
    mock.mockImplementation((() => Promise.reject(new Error('net'))) as never);
    await open();
    expect(screen.getByRole('alert').textContent).toMatch(/could not be reached/);
  });
  it('switches rooms by number, but not while typing', async () => {
    await open();
    fireEvent.keyDown(document.body, { key: '5' });
    expect(await screen.findByText('What the signs mean')).toBeTruthy();
    expect(window.location.search).toContain('room=safety');
    fireEvent.keyDown(screen.getByLabelText('Compound'), { key: '1' });
    expect(screen.getByText('What the signs mean')).toBeTruthy();
  });
  it('searches every record from the keyboard and opens the one chosen', async () => {
    store = { ...store, entries: [page()], protocols: [proto], items: [naoh] };
    await open();
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    const box = screen.getByRole('textbox', { name: 'Search your records or do something' });
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText(/Nothing on this bench matches/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'trial draft' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByDisplayValue('Trial 1')).toBeTruthy();
    expect(window.location.search).toContain('page=n1');
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search your records or do something' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('protocols and runs', () => {
  it('writes a protocol from a pasted list, keeping time, critical and why', async () => {
    answers['protocol-create'] = () => { store.protocols = [proto]; return reply({ protocol: proto }); };
    await open();
    press('Write a protocol');
    type('Name', 'Titration');
    fireEvent.paste(screen.getByLabelText('Step 1'), { clipboardData: { getData: () => '1. Fill the burette\n2) Titrate to pink' } });
    type('Minutes for step 1', '5x');
    type('Why step 2 matters', 'Past pink cannot be undone');
    fireEvent.click(screen.getAllByLabelText('Critical step')[1]);
    press('Move step 2 up'); press('Move step 2 up'); press('Add a step'); press('Remove step 3');
    press('Save protocol');
    await waitFor(() => expect(calls('protocol-create')).toHaveLength(1));
    expect(calls('protocol-create')[0].steps).toEqual([{ text: 'Fill the burette', durationMinutes: 5, critical: false, why: '' }, { text: 'Titrate to pink', durationMinutes: 0, critical: true, why: 'Past pink cannot be undone' }]);
    expect(await screen.findByText('Protocol saved.')).toBeTruthy();
  });
  it('revises without losing what each step carried, checks, duplicates and compares runs', async () => {
    store.protocols = [proto];
    store.runs = [run({ status: 'completed', completedAt: at, steps: [{ ...steps[0], done: true, reading: '0.05 mL' }, steps[1]] })];
    answers['protocol-revise'] = () => reply({ protocol: proto });
    answers['protocol-create'] = () => reply({ protocol: { ...proto, id: 'p2' } });
    answers['validate-protocol'] = () => reply({ protocolId: 'p1', valid: false, issues: [{ severity: 'error', message: 'Step 2 is critical but has no time' }] });
    await open();
    expect(within(screen.getByLabelText('Readings compared')).getByText('0.05 mL')).toBeTruthy();
    press('Check it'); expect(await screen.findByText(/has no time/)).toBeTruthy();
    press('Duplicate'); await waitFor(() => expect(calls('protocol-create')[0].name).toBe('Titration copy'));
    press('Revise'); fireEvent.click(await screen.findByRole('button', { name: 'Save version 3' }));
    await waitFor(() => expect(calls('protocol-revise')[0].steps[1]).toEqual({ text: 'Titrate to pink', durationMinutes: 0, critical: true, why: 'Past pink cannot be undone' }));
  });
  it('opens on the step in hand and records, skips, corrects, uses stock and checks safety', async () => {
    store = { ...store, protocols: [proto], runs: [run()], items: [naoh] };
    answers['protocol-run-step'] = () => { store.runs = [run({ currentStep: 2, steps: [{ ...steps[0], done: true, reading: '0.05 mL' }, steps[1]] })]; return reply({}); };
    await open();
    expect(await screen.findByRole('heading', { name: 'Fill the burette' })).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/of 5:00/);
    type('Reading (optional)', '0.05 mL'); press('Record step 1');
    expect(await screen.findByRole('heading', { name: 'Titrate to pink' })).toBeTruthy();
    expect(calls('protocol-run-step')[0]).toEqual({ runId: 'r1', action: 'complete', reading: '0.05 mL' });
    expect(screen.getByText('Past pink cannot be undone')).toBeTruthy();
    press(/^Correct/); type('Right reading', '0.15 mL'); type('Why it changed', 'Misread'); press('Save');
    await waitFor(() => expect(calls('run-amend-reading')[0]).toEqual({ runId: 'r1', order: 1, reading: '0.15 mL', reason: 'Misread' }));
    press('Skip this step'); expect((screen.getByRole('button', { name: 'Skip' }) as HTMLButtonElement).disabled).toBe(true);
    type('Why you are skipping it', 'No indicator'); press('Skip');
    await waitFor(() => expect(calls('protocol-run-step')[1]).toEqual({ runId: 'r1', action: 'skip', reason: 'No indicator' }));
    type('Stock item', 'i1'); type('Amount used in mL', '20'); press('Take');
    await waitFor(() => expect(calls('run-use-stock')[0]).toEqual({ runId: 'r1', itemId: 'i1', amount: 20 }));
    fireEvent.click(screen.getByLabelText('Gloves on')); type('Add your own check', 'Alarm tested'); press('Add'); press('Record these checks');
    await waitFor(() => expect(calls('run-safety')[0].checks.filter((c: Rec) => c.confirmed)).toEqual([{ label: 'Gloves on', confirmed: true }]));
    expect(calls('run-safety')[0].checks.at(-1)).toEqual({ label: 'Alarm tested', confirmed: false });
  });
  it('draws a titration curve, finds its endpoint and lets a point be crossed out', async () => {
    const points = [18, 19, 19.5, 20, 20.5, 21, 22].map((x) => ({ x, y: 7 + 4 * Math.tanh((x - 20) * 2) }));
    store = { ...store, protocols: [proto], runs: [run({ points, axes: { x: 'mL', y: 'pH' } })] };
    await open();
    expect((await screen.findByText(/^Endpoint /)).textContent).toBe('Endpoint 20');
    type('mL', '23'); type('pH', '11'); press('Log point');
    await waitFor(() => expect(calls('run-log-point')[0]).toMatchObject({ x: '23', y: '11' }));
    press(/^18, /); await waitFor(() => expect(calls('run-log-point')[1]).toEqual({ runId: 'r1', strike: 0 }));
  });
  it('sends a finished design test back to ConKay and says what was not sent', async () => {
    const done = run({ status: 'completed', completedAt: at, sourceLink: { product: 'conkay', id: 'b1', version: 1, name: 'arm' }, steps: [{ ...steps[0], done: true, reading: '4.2 mm' }, { ...steps[1], done: true }] });
    store = { ...store, protocols: [proto], runs: [done] };
    answers['test-results-to-design'] = () => { store.runs = [{ ...done, steps: [{ ...done.steps[0], finding: 'Predicted 4.17 mm. That agrees.', agrees: true }, done.steps[1]] }]; return reply({ problems: [{ step: 2, why: 'It has no reading.' }] }); };
    answers['run-write-up'] = () => { store.entries = [page()]; return reply({ entry: page() }); };
    await open('?run=r1');
    press('Send results to ConKay');
    expect(await screen.findByText(/1 of 1 readings agree/)).toBeTruthy();
    expect(screen.getByText(/Step 2 was not sent. It has no reading/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open it in ConKay' }).getAttribute('href')).toBe('/lenses/conkay?build=b1');
    press('Write up in the notebook');
    expect(await screen.findByDisplayValue('Trial 1')).toBeTruthy();
  });
});

describe('the notebook', () => {
  it('writes straight onto the page, takes readings in, and will not sign unsaved words', async () => {
    store = { ...store, entries: [page()], items: [naoh], runs: [run({ steps: [{ ...steps[0], done: true, reading: '0.05 mL' }, steps[1]] })] };
    answers['notebook-update'] = (p) => { store.entries = [page({ body: p.body, updatedAt: '2026-12-23T13:00:00Z', revisions: [{}] })]; return reply({ entry: store.entries[0] }); };
    await open('?room=notebook');
    press(/^Readings: Titration/);
    expect((screen.getByLabelText(/What you did/) as HTMLTextAreaElement).value).toContain('1. Fill the burette: 0.05 mL');
    expect((screen.getByRole('button', { name: 'Save first, then sign' }) as HTMLButtonElement).disabled).toBe(true);
    press('Save draft');
    expect(await screen.findByText(/1 earlier draft kept/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign and lock' }));
    await waitFor(() => expect(calls('notebook-sign')[0]).toEqual({ id: 'n1', role: 'author' }));
  });
  it('starts a new page and deletes a draft only after a second press', async () => {
    answers['notebook-create'] = () => { store.entries = [page()]; return reply({ entry: page() }); };
    await open('?room=notebook');
    press('Write a page'); type('Title', 'Trial 1'); press('Save draft');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete draft' }));
    expect(calls('notebook-delete')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
    await waitFor(() => expect(calls('notebook-delete')[0]).toEqual({ id: 'n1' }));
  });
  it('asks a named person to witness; the signer is never offered the witness button', async () => {
    store.entries = [page({ status: 'signed', signedBy: 'ada', signedAt: at, sealHolds: true, contentHash: 'abc' })];
    await open('?room=notebook');
    expect(screen.getByRole('img', { name: 'Signed by ada, 2026-12-23' })).toBeTruthy();
    expect(screen.queryByText(/I have read it/)).toBeNull();
    type('Their Concord username', '@ben'); press('Ask them');
    await waitFor(() => expect(calls('notebook-witness-request')[0]).toMatchObject({ id: 'n1', witness: '@ben' }));
    type('Add to this page', 'Re-weighed'); press('Add');
    await waitFor(() => expect(calls('notebook-addendum')[0]).toEqual({ id: 'n1', text: 'Re-weighed' }));
  });
  it('lets the person who was asked read and witness, and refuses a page whose words changed', async () => {
    const asked = page({ mine: false, status: 'signed', signedBy: 'ada', signedAt: at, sealHolds: true, canWitness: true, witnessRequestedAt: at, witnessRequestedNote: 'Check trial 2' });
    store.inbox = [asked, { ...asked, id: 'n2', title: 'Tampered', sealHolds: false }];
    await open();
    press('2 to witness');
    expect(await screen.findByText(/Check trial 2/)).toBeTruthy();
    press('I have read it. Witness');
    await waitFor(() => expect(calls('notebook-sign')[0]).toEqual({ id: 'n1', role: 'witness' }));
    press(/^Tampered/);
    expect(await screen.findByRole('img', { name: /Seal broken/ })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'I have read it. Witness' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('prints the words safely, with who signed', () => {
    const html = pageHtml(page({ title: '<img src=x>', status: 'signed', signedBy: 'ada', signedAt: at, addenda: [{ text: '<b>', by: 'ada', at }] }) as Entry);
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('ada, 2026-12-23T12:00:00Z');
  });
});

describe('samples', () => {
  it('adds, uses within what is left, looks up hazards, labels and removes a bottle', async () => {
    store.items = [naoh, { ...naoh, id: 'i2', name: 'Phenolphthalein', quantity: 3, lowStock: true, lot: '' }];
    store.runs = [run({ used: [{ itemId: 'i1', name: 'NaOH 0.1 M', lot: 'NH-1', amount: 20, unit: 'mL', step: 1 }] })];
    answers['label-generate'] = () => reply({ label: { id: 'l1' } });
    await open('?room=samples');
    expect(within(screen.getByLabelText('Used in')).getByText('Titration, step 1')).toBeTruthy();
    expect(within(screen.getByLabelText('From bottle to page')).getByText('Not written up')).toBeTruthy();
    type('Amount of NaOH 0.1 M in mL', '999'); press('Use');
    expect(await screen.findByText('Only 250 mL left.')).toBeTruthy();
    expect(calls('inventory-consume')).toHaveLength(0);
    type('Amount of NaOH 0.1 M in mL', '50'); press('Use');
    await waitFor(() => expect(calls('inventory-consume')[0]).toEqual({ id: 'i1', delta: -50 }));
    press('Look up hazards'); await waitFor(() => expect(calls('safety-lookup')[0]).toEqual({ name: 'NaOH 0.1 M', itemId: 'i1' }));
    press('Phenolphthalein'); expect(screen.getByRole('heading', { name: 'Phenolphthalein' })).toBeTruthy();
    press('Add stock'); type('What it is', 'Vinegar'); type('Amount', '1'); type('Unit', 'L'); press('Add to stock');
    await waitFor(() => expect(calls('inventory-add')[0]).toMatchObject({ name: 'Vinegar', quantity: 1, unit: 'L' }));
    press('Make a label'); await waitFor(() => expect(calls('label-generate')).toHaveLength(1));
    expect(screen.getByRole('tab', { name: 'Labels', selected: true })).toBeTruthy();
    for (const t of ['Plates', 'Constructs']) fireEvent.click(screen.getByRole('tab', { name: t }));
  });
  it('paints and saves a plate', async () => {
    await open('?room=samples');
    fireEvent.click(screen.getByRole('tab', { name: 'Plates' }));
    type('Paint role', 'blank'); press('Well A1'); press('Save layout');
    await waitFor(() => expect(calls('plate-design')[0]).toMatchObject({ format: 96, wells: [{ well: 'A1', role: 'blank' }] }));
  });
});

describe('analysis', () => {
  it('starts every calculator empty and shows its working', async () => {
    answers.solutionChemistry = () => reply({ pH: 2, nature: 'acidic', type: 'strong-acid', concentration: 0.01, pOH: 12, hydrogenIonConc: 0.01, formula: 'pH = -log10[H+]' });
    await open('?room=analysis');
    expect((screen.getByLabelText('Concentration in mol per litre') as HTMLInputElement).value).toBe('');
    type('Solution type', 'strong-acid'); type('Concentration in mol per litre', '0.01'); press('Compute pH');
    expect((await screen.findByLabelText('pH result')).textContent).toMatch(/pH 2/);
    press('Keep in the notebook'); await waitFor(() => expect(calls('notebook-create')[0].body).toMatch(/pH 2 \(acidic\)/));
    const card = within(screen.getByLabelText('Powder to solution'));
    for (const [l, v] of [['Strength (mol/L)', '0.1'], ['Volume (mL)', '250'], ['Molar mass (g/mol)', '40']]) fireEvent.change(card.getByLabelText(l), { target: { value: v } });
    expect(card.getByText('1 g')).toBeTruthy();
    fireEvent.change(card.getByLabelText('Volume (mL)'), { target: { value: '-1' } });
    expect(card.getByText(/no answer/)).toBeTruthy();
    const tubes = within(screen.getByLabelText('Serial dilution'));
    for (const [l, v] of [['Starting strength', '100'], ['Dilute by (times)', '10'], ['Volume per tube', '1000'], ['Tubes', '3']]) fireEvent.change(tubes.getByLabelText(l), { target: { value: v } });
    expect(tubes.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Tube 110', 'Tube 21', 'Tube 30.1']);
    const buf = within(screen.getByLabelText('Buffer'));
    for (const [l, v] of [['Target pH', '8'], ['pKa of the acid', '4.76'], ['Total buffer (mol/L)', '0.1']]) fireEvent.change(buf.getByLabelText(l), { target: { value: v } });
    expect(buf.getByText(/hold poorly/)).toBeTruthy();
  });
  it('fits a curve, checks controls and shuffles a run sheet without losing a run', async () => {
    answers.calibrationCurve = () => reply({ equation: 'y = 0.1x', rSquared: 0.999, fitQuality: 'excellent', model: 'linear', coefficients: { slope: 0.1, intercept: 0 }, range: { min: 0, max: 2 }, limits: { lod: 0.1, loq: 0.3 }, standardResiduals: [{ concentration: 1, response: 0.1 }], unknownResults: [{ id: 'A', response: 0.5, computedConcentration: 5, withinRange: false }] });
    
    answers['design-experiment'] = () => reply({ designType: 'full-factorial', totalRuns: 4, factors: [{ name: 'T', levels: ['60', '80'] }, { name: 't', levels: ['1', '2'] }], runs: [['60', '1'], ['60', '2'], ['80', '1'], ['80', '2']].map(([T, t], i) => ({ runOrder: i + 1, T, t, replicate: 1 })), degreesOfFreedom: { mainEffects: 2, interactions: 1, error: 0, total: 3 } });
    await open('?room=analysis');
    const tab = (n: string) => fireEvent.click(screen.getByRole('tab', { name: n }));
    tab('Calibration curve'); type(/^Standards/, '0, 0\n1, 0.1\n2, 0.2'); press(/Fit 3 standards/);
    expect(await screen.findByText('outside your standards')).toBeTruthy();
    tab('Control chart'); expect(screen.getByText('R-4s')).toBeTruthy(); type(/^Control values/, '100\n101\n99'); expect(screen.getByRole('button', { name: /Check 3 controls/ })).toBeTruthy();
    tab('Sample custody'); expect(screen.getByText('What a complete chain has')).toBeTruthy();
    tab('Experiment design'); fireEvent.change(screen.getByPlaceholderText(/Temperature/), { target: { value: 'T: 60, 80\nt: 1, 2' } }); press('Generate run sheet');
    fireEvent.click(await screen.findByRole('button', { name: "Shuffle the order" }));
    expect(screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').slice(1, 3).map((c) => c.textContent).join()).sort()).toEqual(['60,1', '60,2', '80,1', '80,2']);
  });
  it('imports an instrument file and draws the columns chosen', async () => {
    const file = { id: 'f1', name: 'probe', instrument: 'pH meter', recordCount: 2, importedAt: at, numericColumns: ['t', 'pH', 'mV'], records: [{ t: '0', pH: '3', mV: '1' }, { t: '1', pH: '4', mV: '2' }], summary: { pH: { n: 2, mean: 3.5, min: 3, max: 4 } }, steps: [] };
    answers['run-import'] = () => { store.runs = [file]; return reply({ run: file }); };
    await open('?room=analysis');
    fireEvent.click(screen.getByRole('tab', { name: 'Instrument file' }));
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [{ name: 'probe.csv', text: async () => 't,pH\n0,3\n1,4' }] } });
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('probe'));
    press('Import');
    expect(await screen.findByRole('img', { name: /pH versus t, 2/ })).toBeTruthy();
    type('Up', 'mV'); expect(screen.getByRole('img', { name: /mV versus t/ })).toBeTruthy();
  });
  it('works out bench arithmetic, and says when there is no answer', () => {
    expect(powder(0.1, 250, 40, 50)?.grams).toBeCloseTo(2, 10);
    expect(powder(0.1, 250, 40, 120)).toBeNull();
    expect(buffer(4.76, 4.76, 0.1)).toMatchObject({ ratio: 1, inRange: true });
    expect(serial(100, 1, 10, 3)).toBeNull();
    expect(serial(100, 2, 10, 2)).toMatchObject({ transfer: 5, diluent: 5 });
  });
  it('finds the same endpoint as the server, or none for the same reason', () => {
    const curve = [18, 19, 19.5, 20, 20.5, 21, 22].map((x) => ({ x, y: 7 + 4 * Math.tanh((x - 20.2) * 2) }));
    for (const pts of [curve, curve.slice(0, 4), curve.map((p) => ({ x: p.x, y: p.x })), [...curve, { x: 19, y: 99, struck: true }]]) {
      const mine = endpointOf(pts) as Rec, theirs = serverEndpoint(pts) as Rec;
      expect(mine.found).toBe(theirs.found);
      if (mine.found) expect([mine.x, mine.between]).toEqual([theirs.x, theirs.between]);
    }
  });
});

describe('safety', () => {
  const found = { found: true, classified: true, compound: 'sodium hydroxide', signalWord: 'Danger', pictograms: [{ code: 'GHS05', name: 'Corrosive' }], hazardStatements: ['H314: Causes severe skin burns'], sources: ['ECHA'], retrievedAt: at, source: 'PubChem', url: 'https://pubchem.ncbi.nlm.nih.gov/compound/14798' };
  it('shows only what PubChem said, with its source, and tells unknown from unclassified from unreachable', async () => {
    answers['safety-lookup'] = () => reply(found);
    store.items = [{ ...naoh, safety: found }];
    await open('?room=safety');
    expect(screen.getByText(/Not for safety decisions/)).toBeTruthy();
    const look = async (v: string) => { type('Compound', v); press('Look it up'); };
    await look('sodium hydroxide');
    const card = within(await screen.findByLabelText('Hazards of sodium hydroxide'));
    expect(card.getByRole('img', { name: 'Corrosive (GHS05)' })).toBeTruthy();
    expect(card.getByText(/filed by ECHA/)).toBeTruthy();
    answers['safety-lookup'] = () => reply({ ...found, compound: 'water', classified: false, signalWord: null, pictograms: [], hazardStatements: [] });
    await look('water'); expect(await screen.findByText(/does not mean it is safe/)).toBeTruthy();
    answers['safety-lookup'] = () => reply({ found: false, compound: 'xyz', pictograms: [], hazardStatements: [], signalWord: null, retrievedAt: at });
    await look('xyz'); expect(await screen.findByText(/no compound by that name/)).toBeTruthy();
    answers['safety-lookup'] = () => refuse('pubchem_unreachable', 'PubChem could not be reached, so nothing is shown.');
    await look('acetone'); expect((await screen.findByRole('alert')).textContent).toMatch(/could not be reached/);
    expect(screen.queryByLabelText(/^Hazards of/)).toBeNull();
  });
});

describe('shared benches', () => {
  beforeEach(() => { answers['org-members'] = () => reply({ members: [{ userId: 'ada', tier: 'pi', you: true }, { userId: 'ben', tier: 'guest' }], canManageMembers: true }); });
  it('sets a role by name, copies an invite, and works on the shared records', async () => {
    store.labs = [{ orgId: 'o1', name: 'Kitchen Lab', tier: 'pi', memberCount: 2 }];
    await open('?room=benches');
    fireEvent.change(await screen.findByLabelText('Role of ben'), { target: { value: 'tech' } });
    await waitFor(() => expect(calls('org-set-role')[0]).toEqual({ orgId: 'o1', username: 'ben', tier: 'tech' }));
    const writeText = vi.fn(async () => {}); Object.assign(navigator, { clipboard: { writeText } });
    press('Copy invite link'); await screen.findByText('Invite link copied');
    expect(String(writeText.mock.calls[0])).toContain('room=benches&join=o1');
    press('Work on this bench');
    await waitFor(() => expect(calls('notebook-list').some((p) => p.orgId === 'o1')).toBe(true));
    expect(await screen.findByText('Start your notebook')).toBeTruthy();
  });
  it('joins from an invite link as a guest', async () => {
    answers['org-join'] = () => { store.labs = [{ orgId: 'o1', name: 'Kitchen Lab', tier: 'guest' }]; return reply({}); };
    await open('?room=benches&join=o1');
    press('Join'); await waitFor(() => expect(calls('org-join')[0]).toEqual({ orgId: 'o1' }));
    expect(await screen.findByRole('heading', { name: 'Kitchen Lab' })).toBeTruthy();
    expect(screen.getByText('You: Guest')).toBeTruthy();
  });
  it('a guest cannot write', async () => {
    store.labs = [{ orgId: 'o1', name: 'Kitchen Lab', tier: 'guest' }]; store.entries = [page({ mine: false, author: 'ada' })];
    await open('?room=notebook&bench=o1');
    expect(await screen.findByText(/You are a guest on Kitchen Lab/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Sign and lock/ })).toBeNull();
  });
});

describe('from a ConKay design', () => {
  it('writes the test and links to it, or says why not', async () => {
    answers['test-plan-from-design'] = () => refuse('no_test', 'This design has no load to test yet.');
    render(<TestInLab buildId="b1" />);
    press('Test this in the Lab');
    expect((await screen.findByRole('alert')).textContent).toBe('This design has no load to test yet.');
    answers['test-plan-from-design'] = () => reply({ protocol: { id: 'p9', steps }, existing: false });
    press('Test this in the Lab');
    expect((await screen.findByRole('link', { name: 'Open the test' })).getAttribute('href')).toBe('/lenses/lab?room=protocols&protocol=p9');
    expect(calls('test-plan-from-design')[0]).toEqual({ buildId: 'b1' });
  });
});

describe('analysis, while you type', () => {
  it('counts the runs the server will make, and shows a gap in a chain before it is checked', async () => {
    answers.sampleTracker = () => reply({ totalSamples: 1, completedCount: 1, turnaroundStats: { avgMinutes: 180, medianMinutes: 180 }, samples: [{ id: 'S1', type: 'soil', chainOfCustodyComplete: false, turnaroundMinutes: 180, bottleneck: { from: 'received', to: 'analyzed', minutes: 150 } }] });
    await open('?room=analysis');
    fireEvent.click(screen.getByRole('tab', { name: 'Experiment design' }));
    type(/^Factors/, 'T: 60, 70, 80\nt: 1, 2\nS: off, on');
    expect(screen.getByRole('heading', { name: '12 runs' })).toBeTruthy();
    type('Design', 'fractional'); type('Times each', '2');
    expect(screen.getByRole('heading', { name: '12 runs' })).toBeTruthy(); // half of 12, twice
    fireEvent.click(screen.getByRole('tab', { name: 'Sample custody' }));
    type('Sample id', 'S1'); type('Type', 'soil'); type('Hand-offs', 'received, 2026-12-23T09:00, Ada\nanalyzed, 2026-12-23T11:30');
    expect(screen.getByText('No name, a gap')).toBeTruthy();
    press('Add sample'); press('Check custody');
    expect(await screen.findByText(/Longest wait: received to analyzed, 2.5 hours/)).toBeTruthy();
    press('Keep in the notebook');
    await waitFor(() => expect(calls('notebook-create')[0].body).toMatch(/S1 \(soil\): has gaps\n- received/));
  });
});

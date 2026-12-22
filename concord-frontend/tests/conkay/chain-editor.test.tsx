import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
// The saved-chain list loads on mount beside the catalogue; it has its own mock
// so each test's queued replies stay with the catalogue and compose calls.
const chainApi = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => (String(a[1]).startsWith('chain.') ? chainApi(...a) : lensRun(...a)),
}));

import { ChainEditor } from '@/components/conkay/workshop/ChainEditor';

// Catalogue as conkay_design.solvers returns it (trimmed to three checks,
// ports/dims verbatim from server/lib/conkay/compose/chain.js).
const CHAINABLE = [
  {
    id: 'geometry.plate-mass', title: 'Plate mass and volume', solver: 'mass.part', reference: 'm = V·ρ',
    inputs: [
      { name: 'length', dim: 'length', unit: 'mm', required: true },
      { name: 'width', dim: 'length', unit: 'mm', required: true },
      { name: 'thickness', dim: 'length', unit: 'mm', required: true },
      { name: 'density', dim: 'density', unit: 'kg/m3', required: false, defaultFrom: 'material' },
      { name: 'holes', dim: 'ratio', unit: '1', required: false },
      { name: 'holeDiameter', dim: 'length', unit: 'mm', required: false },
    ],
    outputs: [
      { name: 'volume', dim: 'volume', unit: 'm3', required: true },
      { name: 'mass', dim: 'mass', unit: 'kg', required: true },
      { name: 'weight', dim: 'force', unit: 'N', required: true },
      { name: 'area', dim: 'area', unit: 'm2', required: true },
    ],
  },
  {
    id: 'cost.material', title: 'Material cost', solver: 'cost.part', reference: 'cost = mass × price per kg',
    inputs: [
      { name: 'mass', dim: 'mass', unit: 'kg', required: true },
      { name: 'pricePerKg', dim: 'price_per_mass', unit: 'USD/kg', required: false, defaultFrom: 'material' },
    ],
    outputs: [{ name: 'cost', dim: 'money', unit: 'USD', required: true }],
  },
  {
    id: 'structural.plate-bending', title: 'Cantilever plate bending (end load)', solver: 'structural.bending', reference: 'σ = 6PL/(bt²)',
    inputs: [
      { name: 'load', dim: 'force', unit: 'N', required: true },
      { name: 'span', dim: 'length', unit: 'mm', required: true },
      { name: 'width', dim: 'length', unit: 'mm', required: true },
      { name: 'thickness', dim: 'length', unit: 'mm', required: true },
      { name: 'yield', dim: 'pressure', unit: 'MPa', required: false, defaultFrom: 'material' },
      { name: 'youngsModulus', dim: 'pressure', unit: 'GPa', required: false, defaultFrom: 'material' },
    ],
    outputs: [
      { name: 'maxStress', dim: 'pressure', unit: 'MPa', required: true },
      { name: 'deflection', dim: 'length', unit: 'mm', required: true },
      { name: 'safetyFactor', dim: 'ratio', unit: '1', required: true },
    ],
  },
];

function catalogue() {
  return { data: { ok: true, error: null, result: { solvers: [], catalogue: { chainable: CHAINABLE, total: 168 } } } };
}

const RUN_RESULT = {
  verdict: 'PASS', order: ['plate', 'cost'],
  steps: [
    {
      id: 'plate', check: 'geometry.plate-mass', solver: 'mass.part', status: 'PASS',
      inputs: [
        { port: 'length', display: '200 mm', from: 'stated' },
        { port: 'density', display: '7850 kg/m3', from: 'material:steel-a36' },
      ],
      outputs: { mass: { display: '1.545 kg', unit: 'kg', dim: 'mass' }, area: { display: '0.02 m2', unit: 'm2', dim: 'area' } },
      margins: [], notes: [],
    },
    {
      id: 'cost', check: 'cost.material', solver: 'cost.part', status: 'PASS',
      inputs: [{ port: 'mass', display: '1.545 kg', from: 'plate.mass (1.545 kg → 1.545 kg)' }],
      outputs: { cost: { display: '2.32 USD', unit: 'USD', dim: 'money' } },
      margins: [], notes: [],
    },
  ],
  trace: ['plate.length ← stated', 'plate.density ← material:steel-a36', 'cost.mass ← plate.mass (1.545 kg → 1.545 kg)'],
};

describe('ChainEditor', () => {
  beforeEach(() => {
    lensRun.mockReset();
    chainApi.mockReset();
    chainApi.mockResolvedValue({ data: { ok: true, error: null, result: { chains: [] } } });
  });

  it('saves, lists, reloads and shares a chain through the server', async () => {
    const saved = { chainId: 'c1', name: 'Bracket', version: 1, role: 'owner' };
    chainApi.mockImplementation(async (_d: string, action: string) => ({ data: { ok: true, error: null, result: {
      'chain.list': { chains: [saved] },
      'chain.save': { chain: saved },
      'chain.load': { chain: { ...saved, version: 2, steps: [{ id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36', inputs: { length: '200 mm' } }] } },
      'chain.share': { shared: true },
    }[action] } }));
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    expect(screen.getByTestId('chain-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('chain-add-step'));
    fireEvent.change(screen.getByTestId('chain-name'), { target: { value: 'Bracket' } });
    fireEvent.click(screen.getByTestId('chain-save'));
    await waitFor(() => expect(screen.getByTestId('chain-notice').textContent).toBe('Saved “Bracket” v1.'));
    fireEvent.change(screen.getByTestId('chain-saved-list'), { target: { value: 'c1' } });
    await screen.findByTestId('chain-step-plate');
    expect(screen.getByTestId('chain-notice').textContent).toMatch(/Loaded “Bracket” v2 \(owner\)/);
    expect(screen.queryByTestId('chain-verdict')).toBeNull();
    fireEvent.change(screen.getByTestId('chain-share-user'), { target: { value: ' ada ' } });
    fireEvent.click(screen.getByTestId('chain-share'));
    await waitFor(() => expect(screen.getByTestId('chain-notice').textContent).toBe('Shared as viewer with ada.'));
    expect(chainApi).toHaveBeenLastCalledWith('conkay_design', 'chain.share', { chainId: 'c1', userId: 'ada', role: 'viewer' });
  });

  it('a saved-chain list that fails to load says so, not "none yet"', async () => {
    chainApi.mockRejectedValue(new Error('offline'));
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    await waitFor(() => expect(screen.getByTestId('chain-saved-list').textContent).toBe('Saved chains did not load: offline'));
  });

  it('guest gets the sign-in note and no catalogue call', () => {
    render(<ChainEditor guest />);
    expect(screen.getByTestId('chain-guest')).toBeTruthy();
    expect(lensRun).not.toHaveBeenCalled();
  });

  it('catalogue failure is named with a retry, never a fake check list', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'nope', message: 'catalogue down', result: null } });
    render(<ChainEditor />);
    expect((await screen.findByTestId('chain-catalogue-error')).textContent).toContain('catalogue down');
    lensRun.mockResolvedValueOnce(catalogue());
    fireEvent.click(screen.getByText('Retry'));
    await screen.findByTestId('chain-empty');
    expect(screen.getByText(/3 chainable checks of 168/)).toBeTruthy();
  });

  it('add steps, plug mass into cost, run via conkay_design.compose, provenance shown, edit stales', async () => {
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');

    // Add plate-mass (default pick), fill it with units.
    fireEvent.click(screen.getByTestId('chain-add-step'));
    const plate = await screen.findByTestId('chain-step-plate-mass');
    // Missing inputs surface as questions before any run.
    expect(screen.getByTestId('chain-questions').textContent).toMatch(/What is length for step plate-mass/);
    const fill = (testid: string, value: string) => fireEvent.change(screen.getByTestId(testid), { target: { value } });
    // uids: plate-mass step is uid 1.
    fill('chain-material-1', 'steel-a36');
    fill('chain-input-1-length', '200 mm');
    fill('chain-input-1-width', '100 mm');
    fill('chain-input-1-thickness', '10 mm');
    expect(within(plate).getByText(/plate-mass\.mass · mass kg/)).toBeTruthy();

    // Add cost, plug its mass from the plate (only mass outputs offered).
    fireEvent.change(screen.getByTestId('chain-add-check'), { target: { value: 'cost.material' } });
    fireEvent.click(screen.getByTestId('chain-add-step'));
    await screen.findByTestId('chain-step-material');
    fill('chain-material-2', 'steel-a36');
    fireEvent.click(screen.getByTestId('chain-mode-2-mass-plug'));
    const plugSelect = screen.getByTestId('chain-plug-2-mass') as HTMLSelectElement;
    expect([...plugSelect.options].map((o) => o.value)).toEqual(['', 'plate-mass.mass']);
    fireEvent.change(plugSelect, { target: { value: 'plate-mass.mass' } });
    expect(screen.queryByTestId('chain-questions')).toBeNull();

    // Rename steps to plate/cost — plugs rewire.
    fireEvent.change(screen.getByTestId('chain-step-id-1'), { target: { value: 'plate' } });
    fireEvent.change(screen.getByTestId('chain-step-id-2'), { target: { value: 'cost' } });
    expect((screen.getByTestId('chain-plug-2-mass') as HTMLSelectElement).value).toBe('plate.mass');

    lensRun.mockResolvedValueOnce({ data: { ok: true, error: null, result: RUN_RESULT } });
    fireEvent.click(screen.getByTestId('chain-run'));
    await waitFor(() => expect(screen.getByTestId('chain-verdict').textContent).toContain('PASS'));
    const [domain, action, input] = lensRun.mock.calls[1];
    expect([domain, action]).toEqual(['conkay_design', 'compose']);
    expect(input).toEqual({
      steps: [
        { id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36', inputs: { length: '200 mm', width: '100 mm', thickness: '10 mm' } },
        { id: 'cost', check: 'cost.material', material: 'steel-a36', inputs: { mass: { from: 'plate.mass' } } },
      ],
    });
    expect(screen.getByTestId('chain-trace').textContent).toContain('cost.mass ← plate.mass (1.545 kg → 1.545 kg)');
    expect(screen.getByTestId('chain-provenance-cost').textContent).toContain('cost.mass = 1.545 kg');
    expect(screen.getByTestId('chain-step-cost').textContent).toContain('= 2.32 USD');

    // Editing after the run stales the stamp; re-run is offered.
    fill('chain-input-1-thickness', '12 mm');
    expect(screen.getByTestId('chain-stale').textContent).toMatch(/described the old chain/);
    expect(screen.queryByTestId('chain-verdict')).toBeNull();
    expect(screen.getByTestId('chain-run').textContent).toMatch(/Re-run chain/);
  });

  it('run with missing inputs does not call compose; questions name what is owed', async () => {
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    fireEvent.change(screen.getByTestId('chain-add-check'), { target: { value: 'structural.plate-bending' } });
    fireEvent.click(screen.getByTestId('chain-add-step'));
    await screen.findByTestId('chain-step-plate-bending');
    fireEvent.click(screen.getByTestId('chain-run'));
    expect(screen.getByTestId('chain-questions').textContent).toMatch(/What is load for step plate-bending.*unit, e\.g\. "N"/);
    expect(screen.getByText(/Not run: answer these first/)).toBeTruthy();
    expect(lensRun).toHaveBeenCalledTimes(1); // catalogue only
  });

  it('bare number is refused locally naming the unit; plug with no compatible output says so', async () => {
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    fireEvent.click(screen.getByTestId('chain-add-step'));
    await screen.findByTestId('chain-step-plate-mass');
    fireEvent.change(screen.getByTestId('chain-input-1-length'), { target: { value: '200' } });
    expect(screen.getByTestId('chain-errors').textContent).toMatch(/bare number 200 has no unit — write "200 mm"/);
    // No other step outputs length yet.
    fireEvent.click(screen.getByTestId('chain-mode-1-width-plug'));
    expect(screen.getByTestId('chain-noplug-1-width').textContent).toMatch(/No compatible output yet — add a step that outputs length/);
  });

  it('removing a step clears its plugs with a notice; server refusal message shown verbatim', async () => {
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    fireEvent.click(screen.getByTestId('chain-example'));
    // Example references checks outside this trimmed catalogue for bend/bolts/fatigue/heat,
    // so only assert the plate→cost plug exists, then remove plate.
    await screen.findByTestId('chain-step-plate');
    expect((screen.getByTestId('chain-plug-2-mass') as HTMLSelectElement).value).toBe('plate.mass');
    fireEvent.click(screen.getByTestId('chain-remove-1'));
    expect(screen.getByTestId('chain-notice').textContent).toMatch(/plugs cleared rather than left dangling: cost\.mass ← plate\.mass/);
    expect(screen.queryByTestId('chain-step-plate')).toBeNull();
  });

  it('server refusal on run is shown, no verdict stamped', async () => {
    lensRun.mockResolvedValueOnce(catalogue());
    render(<ChainEditor />);
    await screen.findByTestId('chain-empty');
    fireEvent.click(screen.getByTestId('chain-add-step'));
    await screen.findByTestId('chain-step-plate-mass');
    const fill = (testid: string, value: string) => fireEvent.change(screen.getByTestId(testid), { target: { value } });
    fill('chain-material-1', 'unobtainium');
    fill('chain-input-1-length', '200 mm');
    fill('chain-input-1-width', '100 mm');
    fill('chain-input-1-thickness', '10 mm');
    // Refusal shape that survives the lensRun unwrap: message + result:{errors,questions}.
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'chain_invalid',
      message: 'step plate-mass: unknown material "unobtainium" What is density for step plate-mass?',
      result: { errors: ['step plate-mass: unknown material "unobtainium"'],
        questions: [{ step: 'plate-mass', port: 'density', ask: 'What is density for step plate-mass?' }] } } });
    fireEvent.click(screen.getByTestId('chain-run'));
    const refusal = (await screen.findByTestId('chain-run-error')).textContent ?? '';
    expect(refusal).toContain('unknown material "unobtainium"');
    expect(refusal).toContain('What is density for step plate-mass?');
    expect(screen.queryByTestId('chain-verdict')).toBeNull();
  });
});

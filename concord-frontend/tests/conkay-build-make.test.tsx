import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from './render-with-queries';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post } }));
import { BuiltIt, MakeIt } from '@/components/conkay/workshop/BuildMakePanel';

const pack = {
  name: 'cart', ready: true, headline: 'all 3 checks pass', origin: 'From the corner.', totalMass: '12 kg',
  parts: [{ ids: ['A', 'B'], names: ['left rail', 'right rail'], qty: 2, how: 'cut-length', material: 'A36', stock: 'round tube 38 mm', size: '1 m x 38 mm x 38 mm', mass: '2 kg', files: [], notes: ['deburr'] }],
  stock: [{ material: 'A36', section: 'round tube 38 mm', stockLength: '6 m', buy: 1, bars: [{ cuts: [{ name: 'left rail', length: '1 m' }], left: '4 m' }] }],
  steps: [{ n: 1, part: 'A', text: 'Start with left rail.' }],
  test: { loads: ['981 N down'], safety: ['Test close to the ground.'], steps: [{ share: 0.25, text: '25% of the load: about 1 mm of movement' }], stop: 'Stop if it moves more than 6 mm', note: 'Twisting is not covered.' },
  cost: { materialUsd: 24.5, basis: 'weight', notPriced: ['motor'] }, missing: ['Weld sizes'],
};
const quantities = [{ id: 'q1', label: 'how far the end moves', predicted: '4 mm', partialLoad: true }, { id: 'q2', label: 'weight of cart', predicted: '12 kg', partialLoad: false }];
const finding = { measurementId: 'msr_1', label: 'how far the end moves', headline: 'Measured 8 mm, predicted 4 mm', agrees: false, danger: 'Take the load off',
  causes: [{ kind: 'joints', chance: 'likely', text: 'The joints give', settle: 'Hold a gauge across one joint.' }, { kind: 'size', chance: 'possible', text: 'The wall is thinner', settle: 'Measure the wall.' }] };

beforeEach(() => { get.mockReset(); post.mockReset(); });

describe('Make it', () => {
  it('shows the parts, bars, load test, cost and what is missing, with one download', async () => {
    get.mockResolvedValue({ data: { ok: true, pack } });
    render(<MakeIt buildId="bld 1" />);
    const t = (await screen.findByTestId('build-make')).textContent;
    for (const w of ['2 × left rail, right rail', 'cut to length', 'bar 1: left rail 1 m', '$24.50', 'Not priced: motor', '981 N down', 'Stop if it moves', 'Weld sizes']) expect(t).toContain(w);
    expect(screen.getByTestId('build-make-zip')).toHaveAttribute('href', '/api/conkay/build/bld%201/make.zip');
    expect(t).not.toContain('Do not build it');
  });
  it('warns when the design does not pass, and gives no load test', async () => {
    get.mockResolvedValue({ data: { ok: true, pack: { ...pack, ready: false, stock: [], test: { none: 'Fix what fails first.' } } } });
    render(<MakeIt buildId="b" />);
    expect((await screen.findByTestId('build-make')).textContent).toMatch(/Do not build it to carry a load.*Fix what fails first/);
    expect(screen.queryByTestId('build-make-test')).toBeNull();
  });
  it('says so when the server refuses or cannot be reached', async () => {
    get.mockResolvedValueOnce({ data: { ok: false, error: 'not_found' } }).mockRejectedValueOnce(new Error('down'));
    const { unmount } = render(<MakeIt buildId="b" />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/not found/);
    unmount();
    render(<MakeIt buildId="b" />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not reach ConKay/);
  });
});

describe('I built it', () => {
  it('compares a measurement at part of the load, then corrects the design with the cause picked', async () => {
    get.mockResolvedValue({ data: { ok: true, quantities, history: [] } });
    post.mockResolvedValueOnce({ data: { ok: true, ...finding } }).mockResolvedValueOnce({ data: { ok: true, artifact: { kind: 'mesh' }, cause: 'wall' } });
    const onCorrected = vi.fn();
    render(<BuiltIt buildId="b" onCorrected={onCorrected} />);
    expect((await screen.findByTestId('build-measure')).textContent).toContain('Predicted: 4 mm');
    expect(screen.getByTestId('build-measure-run')).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What it measured/), { target: { value: '8 mm' } });
    fireEvent.change(screen.getByLabelText(/Part of the load/), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('build-measure-run'));
    expect((await screen.findByTestId('build-finding')).textContent).toMatch(/Take the load off.*The joints give · likely/);
    expect(post).toHaveBeenCalledWith('/api/conkay/build/b/measurements', { quantity: 'q1', value: '8 mm', share: 0.5 }, expect.anything());
    const fix = screen.getAllByRole('button', { name: /correct the design/ });
    expect(fix).toHaveLength(1); // loose joints are fixed on the bench, not in the design
    fireEvent.click(fix[0]);
    await waitFor(() => expect(onCorrected).toHaveBeenCalledWith({ kind: 'mesh' }));
    expect(post).toHaveBeenLastCalledWith('/api/conkay/build/b/correct', { measurementId: 'msr_1', cause: 1 }, expect.anything());
  });
  it('keeps the past measurements, and shows a refusal in words', async () => {
    get.mockResolvedValue({ data: { ok: true, quantities, history: [{ ...finding, id: 'm', applied: { cause: 'The wall is thinner', after: '1 of 3 checks fail' } }] } });
    post.mockResolvedValue({ data: { ok: false, message: 'Give the measured value with its unit.' } });
    render(<BuiltIt buildId="b" />);
    expect((await screen.findByTestId('build-measure')).textContent).toMatch(/Measured so far \(1\).*Corrected: The wall is thinner/);
    fireEvent.change(screen.getByLabelText('What you measured'), { target: { value: 'q2' } });
    expect(screen.queryByLabelText(/Part of the load/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/What it measured/), { target: { value: '12' } });
    fireEvent.click(screen.getByTestId('build-measure-run'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/with its unit/);
  });
  it('says when there is nothing to measure', async () => {
    get.mockResolvedValue({ data: { ok: true, quantities: [], history: [] } });
    const { container } = render(<BuiltIt buildId="b" />);
    await waitFor(() => expect(container.textContent).toMatch(/nothing you could measure/));
  });
});

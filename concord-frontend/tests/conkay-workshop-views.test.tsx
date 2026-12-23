// ConKay Workshop — the wall and under-the-hood views (guest mode, real
// public-route solve). Mocks copied from conkay-workshop-guest.test.tsx.
// Original header: ConKay Workshop — guest mode (/conkay/demo, and any signed-out visit).
// The same workshop, solving and sweeping through the public demo routes;
// nothing is read from or written to an account store; keeping points to
// sign-up; a real 503 is retried with a visible notice, never a fake result.
// (Ported from the retired ConKayDemo page's test — same guarantees.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const routerPush = vi.fn();
const routerReplace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
  usePathname: () => '/conkay/demo',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="viewport" /> }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('next/font/google', () => ({ Chakra_Petch: () => ({ variable: 'ws-font', className: 'ws-font' }) }));
vi.mock('@/components/conkay/useConKayVoice', () => ({
  useConKayVoice: () => ({ supported: true, listening: false, speaking: false, interim: '', usingServerStt: false, voiceUnavailable: false, ttsAmplitudeRef: { current: 0 }, speak: vi.fn(), cancelSpeak: vi.fn() }),
}));
vi.mock('@/components/conkay/useMicAmplitude', () => ({ useMicAmplitude: () => ({ current: 0 }) }));
const streamMock = vi.fn();
vi.mock('@/lib/conkay/agent-stream', async (orig) => ({
  ...(await orig<typeof import('@/lib/conkay/agent-stream')>()),
  streamConKayAgent: (...a: unknown[]) => streamMock(...a),
}));
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRun(...a),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn() },
  apiHelpers: { lens: { list: vi.fn(async () => ({ data: { items: [] } })) } },
}));

vi.mock('@/components/conkay/designs/LiveBuild', () => ({
  LiveBuild: ({ id }: { id: string }) => <div data-testid="live-build">live build {id}</div>,
}));
vi.mock('@/components/conkay/designs/DesignBuilder', () => ({
  DesignBuilder: ({ id }: { id: string }) => <div data-testid="design-builder">design {id}</div>,
}));

import { Workshop } from '@/components/conkay/workshop/Workshop';

const MATERIALS = [{ id: 'steel-a992', label: 'ASTM A992 Steel (50 ksi)', category: 'metal', E: 200000, yield: 345, density: 7850 }];
const RESULT = {
  elapsedMs: 3,
  dims: { length: 1200, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 },
  support: 'simply-supported', loadN: 200000, loadNode: 'N4',
  material: { id: 'steel-a992', label: 'ASTM A992 Steel (50 ksi)', E: 200000, yield: 345 },
  section: { areaMm2: 7000, IxMm4: 1e8, IyMm4: 1e7 },
  maxStressMPa: 101.2, maxDeflectionMm: 0.42, utilization: 0.293, safetyFactor: 3.41, pass: true,
  handCheck: { maxStressMPa: 101.2, maxDeflectionMm: 0.42, stressError: 0, deflectionError: 0, agrees: true, tolerance: 0.02 },
  warnings: [], utilizationByMember: [{ id: 'M1', utilization: 0.29 }],
  analysisReceipt: { solver: 'beam-frame-fea', inputHash: 'abcdef0123456789', units: 'SI', assumptions: [], outOfScope: [] },
};
const SWEEP = { param: 'webThickness', elapsedMs: 9, lightestPassing: 6, rows: [6, 7, 8, 9].map((v) => ({ value: v, ok: true, maxStressMPa: 120 - v, maxDeflectionMm: 0.5, utilization: 0.4, safetyFactor: 2.5, pass: true })) };

function okFetch() {
  return vi.fn(async (url: string) => {
    if (url.startsWith('/api/conkay/demo/materials')) return { status: 200, json: async () => ({ ok: true, materials: MATERIALS }) };
    if (url.startsWith('/api/conkay/demo/beam')) return { status: 200, json: async () => ({ ok: true, saved: false, result: RESULT }) };
    if (url.startsWith('/api/conkay/demo/sweep')) return { status: 200, json: async () => ({ ok: true, result: SWEEP }) };
    if (url.startsWith('/api/conkay/demo/designs')) return { status: 200, json: async () => ({ ok: true, designs: [] }) };
    return { status: 404, json: async () => ({ ok: false, error: 'not found' }) };
  });
}

const runFea = () => fireEvent.click(screen.getAllByRole('button', { name: /Run FEA/ })[0]);

beforeEach(() => {
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  routerPush.mockReset(); routerReplace.mockReset(); lensRun.mockReset(); streamMock.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: {} } });
  vi.stubGlobal('fetch', okFetch());
});
afterEach(() => { vi.unstubAllGlobals(); cleanup(); });


const view = (name: RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);

describe('Workshop — My work and Test', () => {
  it('under the hood before any solve says nothing is solved, and Back returns to the table', async () => {
    render(<Workshop guest initialView="hood" />);
    expect(await screen.findByText('UNDER THE HOOD')).toBeTruthy();
    expect(screen.getByText(/Nothing solved yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Build' }));
    await waitFor(() => expect(screen.queryByText('UNDER THE HOOD')).toBeNull());
  });

  it("after a solve, under the hood shows the solver's receipt from the real result", async () => {
    render(<Workshop guest initialView="table" />);
    runFea();
    await waitFor(() => expect(screen.getByText('FEA util. 29.3%')).toBeTruthy());
    view(/^Test$/);
    expect(await screen.findByText('UNDER THE HOOD')).toBeTruthy();
    const row = (k: string) => screen.getByText(k).nextElementSibling?.textContent;
    expect(row('Max bending stress')).toBe('101.2 MPa');
    expect(row('Max deflection')).toBe('0.420 mm');
    expect(row('Utilization')).toBe('29.3 %');
    expect(row('Safety factor')).toBe('3.41');
    expect(row('Verdict')).toBe('PASS');
    expect(row('Solve time')).toBe('3 ms');
    expect(row('Agrees with FEA')).toBe('yes');
    expect(row('Tolerance')).toBe('2.0 %');
    expect(row('Material')).toBe('ASTM A992 Steel (50 ksi)');
    expect(row('Solver')).toBe('beam-frame-fea');
    expect(row('Input hash')).toBe('abcdef0123456789');
    expect(screen.getByText('M1')).toBeTruthy();
    expect(screen.queryByText('Warnings')).toBeNull();
  });

  it('warnings, assumptions, out-of-scope and a failing verdict all reach the receipt', async () => {
    const failing = {
      ...RESULT, pass: false, safetyFactor: 0.8, elapsedMs: undefined,
      handCheck: { ...RESULT.handCheck, agrees: false, stressError: 0.05 },
      warnings: ['Lateral-torsional buckling not checked'],
      analysisReceipt: { ...RESULT.analysisReceipt, assumptions: ['Linear elastic'], outOfScope: ['Fatigue'] },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/api/conkay/demo/materials')) return { status: 200, json: async () => ({ ok: true, materials: MATERIALS }) };
      if (url.startsWith('/api/conkay/demo/beam')) return { status: 200, json: async () => ({ ok: true, saved: false, result: failing }) };
      if (url.startsWith('/api/conkay/demo/sweep')) return { status: 200, json: async () => ({ ok: true, result: SWEEP }) };
      return { status: 200, json: async () => ({ ok: true, designs: [] }) };
    }));
    render(<Workshop guest initialView="table" />);
    runFea();
    await waitFor(() => expect(screen.getAllByText(/FEA util\./).length).toBeGreaterThan(0));
    view(/^Test$/);
    await screen.findByText('UNDER THE HOOD');
    const row = (k: string) => screen.getByText(k).nextElementSibling?.textContent;
    expect(row('Verdict')).toBe('FAIL');
    expect(row('Agrees with FEA')).toBe('no');
    expect(row('Stress error')).toBe('5.00 %');
    expect(screen.queryByText('Solve time')).toBeNull();
    expect(screen.getByText('Lateral-torsional buckling not checked')).toBeTruthy();
    expect(screen.getByText('Linear elastic')).toBeTruthy();
    expect(screen.getByText('Fatigue')).toBeTruthy();
  });

  it('My work, signed out, points to sign-up instead of account models', async () => {
    render(<Workshop guest initialView="wall" />);
    expect(await screen.findByRole('region', { name: 'My work' })).toBeTruthy();
    const wall = screen.getByRole('region', { name: 'My work' });
    expect(within(wall).getByText(/Your builds, models and notes are kept here once you/)).toBeTruthy();
    expect(within(wall).getByRole('link', { name: 'Sign up free' })).toBeTruthy();
    expect(screen.queryByText('Your builds')).toBeNull();
  });

  it('My work, signed in, hangs your models and your kept DTUs', async () => {
    render(<Workshop initialView="wall" />);
    const wall = await screen.findByRole('region', { name: 'My work' });
    expect(within(wall).getByText('Your builds')).toBeTruthy();
    expect(within(wall).getByText('Your models')).toBeTruthy();
    expect(within(wall).getByText('Your notes and kept results')).toBeTruthy();
    expect(within(wall).queryByRole('link', { name: 'Sign up free' })).toBeNull();
  });

  it("an opened design's hood shows its live build stream", async () => {
    render(<Workshop guest initialView="hood" designId="d-42" />);
    expect(await screen.findByTestId('live-build')).toBeTruthy();
    expect(screen.getByText('live build d-42')).toBeTruthy();
    expect(screen.getByText(/How this design got made/)).toBeTruthy();
  });
});

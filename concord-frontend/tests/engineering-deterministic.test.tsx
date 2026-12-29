/**
 * Workshop room against the real server actions + receipt declaration gate:
 * handbook, tolerance stack with signed receipt and filed record, calc
 * sheet, FMEA, fit, bolt and STEP download. TEST examples are labelled.
 */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Row = Record<string, unknown>;
type Handler = (ctx: Row, artifact: Row, params: Row) => unknown;
const actions = new Map<string, Handler>();
let applyGate: ((args: Row) => Row) | null = null;
vi.mock('../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));
vi.mock('../../server/lib/email-service.js', () => ({ sendEmail: async () => { throw new Error('this test must not send mail'); } }));
// declarations.js imports the chem declaration, whose real module pulls the
// whole ConKay graph (and a JSON file read that jsdom/Vite cannot resolve).
// This suite never signs chem results, so stub that declaration's constants.
vi.mock('../../server/lib/receipts/chem-equilibrium.js', () => ({
  CHEM_BOUNDS: { phi: { min: 0.5, max: 2 }, T0: { min: 250, max: 1000 }, P0atm: { min: 0.5, max: 10 } },
  CHEM_FUELS: {
    CH4: { mechanism: 'gri30.yaml', reference: { case: 'TEST chem reference', value: 2226, unit: 'K', tolerance: 25, inputs: { fuel: 'CH4', phi: 1, T0: 300, P0: 1 } } },
  },
  CHEM_OXIDIZER: 'O2:1, N2:3.76',
  chemReceiptParts: () => { throw new Error('chem signing is outside this suite'); },
  solveChemEquilibrium: async () => ({ status: 'NOT_COMPUTED', reason: 'outside this suite' }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: async (spec: { domain: string; name?: string; input?: Row }) => {
    const fn = actions.get(`${spec.domain}.${spec.name}`);
    if (!fn) return { data: { ok: false, error: `No action called ${spec.domain}.${spec.name}`, result: null } };
    const ctx = {
      actor: { userId: 'ann' }, userId: 'ann',
      runMacro: async (d: string, n: string) => (d === 'dtu' && n === 'create'
        ? { ok: true, dtu: { id: 'dtu_frontend_test' } }
        : { ok: false, error: 'unexpected macro' }),
    };
    let raw = await fn(ctx, { id: null, data: spec.input ?? {}, meta: {} }, spec.input ?? {}) as Row;
    if (applyGate && spec.domain === 'engineering') {
      raw = applyGate({ domain: spec.domain, action: spec.name, inputs: spec.input ?? {}, raw });
    }
    return { data: JSON.parse(JSON.stringify(raw)) };
  },
}));

import { DeterministicPanel } from '@/components/engineering/DeterministicPanel';

const press = async (name: string | RegExp) => {
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
};
const says = (t: string | RegExp) => waitFor(() => expect(document.body.textContent).toMatch(t));

beforeAll(async () => {
  const crypto = await import('node:crypto');
  process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync('ed25519')
    .privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const attest = await import('../../server/lib/receipts/attest.js') as unknown as { resetSigningKeyCache: () => void };
  attest.resetSigningKeyCache();
  const decl = await import('../../server/lib/receipts/declarations.js') as unknown as {
    applyReceiptDeclaration: (args: Row) => Row;
  };
  applyGate = decl.applyReceiptDeclaration;
  const eng = await import('../../server/domains/engineering.js') as unknown as {
    default: (r: (d: string, n: string, f: Handler) => void) => void;
  };
  eng.default((d, n, f) => actions.set(`${d}.${n}`, f));
}, 60000);
beforeEach(() => {
  (globalThis as unknown as Row)._concordSTATE = {};
  (globalThis as unknown as Row)._concordSaveStateDebounced = () => {};
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

describe('workshop room', () => {
  it('handbook loads cited materials; bolt, fit and conversion compute', async () => {
    render(<DeterministicPanel />);
    await says(/Aluminum 6061-T6/);
    await says(/Inconel 718/);
    await says(/MatWeb/);
    await press('Bolt torque at 75% proof');
    await says(/preload 25225 N, torque 50\.451/);
    await press('Load TEST fit (25 H7/g6)');
    await press('ISO 286 fit');
    await says(/clearance fit, clearance 7…41 µm/);
  });

  it('TEST tolerance stack signs, passes, and files a traceability record', async () => {
    render(<DeterministicPanel />);
    const card = screen.getByLabelText('Tolerance stack-up');
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Load TEST example' })); });
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Run stack-up' })); });
    await waitFor(() => expect(card.textContent).toMatch(/Worst case0\.075 … 0\.325/));
    expect(card.textContent).toMatch(/RequirementPASS/);
    expect(card.textContent).toMatch(/Receiptsigned/);
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'File verification record' })); });
    await waitFor(() => expect(card.textContent).toMatch(/Record req_.*: PASS, private DTU dtu_frontend_test/));
  });

  it('TEST calc sheet signs with SF 2.76; FMEA scores; STEP downloads', async () => {
    render(<DeterministicPanel />);
    const sheet = screen.getByLabelText('Signed calc sheet');
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Load TEST example' })); });
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Run calc sheet' })); });
    await waitFor(() => expect(sheet.textContent).toMatch(/Safety factor2\.76/));
    expect(sheet.textContent).toMatch(/Receiptsigned/);
    await act(async () => { fireEvent.click(within(sheet).getByRole('button', { name: 'Download signed PDF' })); });
    await waitFor(() => expect(sheet.textContent).toMatch(/calc-sheet\.pdf downloaded/));

    const fmea = screen.getByLabelText('FMEA');
    await act(async () => { fireEvent.click(within(fmea).getByRole('button', { name: 'Load TEST example' })); });
    await act(async () => { fireEvent.click(within(fmea).getByRole('button', { name: 'Score RPN' })); });
    await waitFor(() => expect(fmea.textContent).toMatch(/TEST seal: RPN 96/));

    const cad = screen.getByLabelText('CAD part files');
    await act(async () => { fireEvent.click(within(cad).getByRole('button', { name: 'Load TEST example' })); });
    await act(async () => { fireEvent.click(within(cad).getByRole('button', { name: 'Download STEP' })); });
    await waitFor(() => expect(cad.textContent).toMatch(/i-beam-part\.step downloaded: \d+ entities, 14 faces/));

    // Bow-tie extrusion: the refusal reads in full, never the bare
    // invalid_input code (audit-2 P3 phone screenshot).
    await act(async () => { fireEvent.change(within(cad).getByLabelText(/Part kind/), { target: { value: 'extrusion' } }); });
    await act(async () => { fireEvent.change(within(cad).getByLabelText(/Depth/), { target: { value: '5' } }); });
    await act(async () => { fireEvent.change(within(cad).getByLabelText(/Profile/), { target: { value: '0,0; 12,10; 10,0; 0,8' } }); });
    await act(async () => { fireEvent.click(within(cad).getByRole('button', { name: 'Download STEP' })); });
    await waitFor(() => expect(within(cad).getByRole('alert').textContent)
      .toMatch(/profileMm is self-intersecting: edge 0 crosses or touches edge 2/));
    expect(within(cad).getByRole('alert').textContent).not.toBe('invalid_input');
  });
});

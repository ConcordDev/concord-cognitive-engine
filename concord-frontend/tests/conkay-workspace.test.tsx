// ConKay — the Workshop (/lenses/conkay): study edits re-solve through
// engineering.beamStudy and replies are composed from the solver's numbers;
// nothing is shown as a result before a solve; the conversation is kept
// server-side; cross-lens handoffs (?ask=, ?dtu=) land in the same workspace.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { render } from './render-with-queries';

const routerReplace = vi.fn();
const routerPush = vi.fn();
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
  usePathname: () => '/lenses/conkay',
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="beam-viewport" /> }));
// jsdom has no WebGL; these tests are about the study with a 3D view, so
// report WebGL as available (the no-WebGL fallback has its own test).
vi.mock('@/lib/maplibre/webgl', async (orig) => ({ ...(await orig<object>()), hasWebGL2: () => true }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/components/conkay/useConKayVoice', () => ({
  useConKayVoice: () => ({ supported: true, listening: false, speaking: false, interim: '', usingServerStt: false, voiceUnavailable: false, ttsAmplitudeRef: { current: 0 }, speak: vi.fn(), cancelSpeak: vi.fn() }),
}));
vi.mock('@/components/conkay/useMicAmplitude', () => ({ useMicAmplitude: () => ({ current: 0 }) }));
vi.mock('next/font/google', () => ({ Chakra_Petch: () => ({ variable: 'ws-font', className: 'ws-font' }) }));
const streamMock = vi.fn();
vi.mock('@/lib/conkay/agent-stream', async (orig) => ({
  ...(await orig<typeof import('@/lib/conkay/agent-stream')>()),
  streamConKayAgent: (...a: unknown[]) => streamMock(...a),
}));

const lensRun = vi.fn();
const apiGet = vi.fn();
const apiPost = vi.fn();
const fetchDesignMock = vi.fn();
vi.mock('@/lib/conkay/designs-api', async (orig) => ({
  ...(await orig<typeof import('@/lib/conkay/designs-api')>()),
  fetchDesign: (...a: unknown[]) => fetchDesignMock(...a),
}));
const listMock = vi.fn();
const downloadMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRun(...a),
  api: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
  apiHelpers: { lens: { list: (...a: unknown[]) => listMock(...a) } },
}));
vi.mock('@/lib/utils', async (orig) => ({
  ...(await orig<object>()),
  downloadFile: (...a: unknown[]) => downloadMock(...a),
}));

import { Workshop } from '@/components/conkay/workshop/Workshop';
const ConKayWorkspace = () => <Workshop />;
import { ExportMenu, CONKAY_EMPTY_EXPORT_NOTICE } from '@/components/common/ExportMenu';
import { setConkayCurrentModel } from '@/lib/conkay/model-export';

const DIMS = { length: 1200, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 };
const MATERIALS = [
  { id: 'steel-a992', label: 'ASTM A992 Steel (50 ksi)', category: 'metal', E: 200000, yield: 345, density: 7850 },
  { id: 'steel-a36', label: 'ASTM A36 Structural Steel', category: 'metal', E: 200000, yield: 250, density: 7850 },
];
function solved(over: Record<string, unknown> = {}) {
  return {
    jobId: 'sim_1', elapsedMs: 12, name: 'I-beam study', updatedAt: new Date().toISOString(),
    dims: DIMS, support: 'simply-supported', loadN: 200000, loadNode: 'N4',
    material: { id: 'steel-a992', label: 'ASTM A992 Steel (50 ksi)', E: 200000, yield: 345 },
    section: { areaMm2: 7086, IxMm4: 1.06e8, IyMm4: 8.4e6 },
    maxStressMPa: 86.1, maxDeflectionMm: 0.344, utilization: 0.249, safetyFactor: 4.01, pass: true,
    handCheck: { maxStressMPa: 86.1, maxDeflectionMm: 0.344, stressError: 0, deflectionError: 0, agrees: true, tolerance: 0.02 },
    warnings: [], utilizationByMember: [{ id: 'M1', utilization: 0.1 }, { id: 'M2', utilization: 0.249 }],
    ...over,
  };
}
const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });

let appended: unknown[] = [];
function routes(extra: Record<string, (input: Record<string, unknown>) => unknown> = {}) {
  lensRun.mockImplementation(async (domain: string, action: string, input: Record<string, unknown>) => {
    const key = `${domain}.${action}`;
    if (extra[key]) return extra[key](input);
    switch (key) {
      case 'engineering.materialLibrary': return ok({ materials: MATERIALS });
      case 'engineering.beamStudy-get': return ok({ study: null });
      case 'engineering.workspaceLog-get': return ok({ messages: [] });
      case 'engineering.workspaceLog-append': appended.push(...(input.messages as unknown[])); return ok({ count: appended.length });
      case 'engineering.workspaceLog-clear': return ok({ cleared: 1 });
      case 'agent_projects.list': return ok({ projects: [{ id: 'proj_1', name: 'Industrial Frame' }] });
      case 'engineering.beamStudy': return ok(solved({ dims: { ...DIMS, ...(input.dims as object) }, loadN: input.loadN, support: input.support }));
      default: return ok({});
    }
  });
}

function send(text: string) {
  fireEvent.change(screen.getByLabelText('Message ConKay'), { target: { value: text } });
  fireEvent.click(screen.getByLabelText('Send'));
}
const convo = () => screen.getByLabelText('ConKay conversation');
const openWork = () => fireEvent.click(screen.getByTestId('place-work'));

beforeEach(() => {
  // jsdom has no layout: the conversation's auto-scroll needs a stub.
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  // A wide screen: the parameters card starts open.
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  // The study suites test the Workshop itself: open it the way a deep link does.
  search = 'stage=workshop';
  appended = [];
  lensRun.mockReset();
  apiGet.mockReset();
  apiGet.mockResolvedValue({ data: {} });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, designs: [] }) })));
  apiPost.mockReset();
  fetchDesignMock.mockReset();
  listMock.mockReset();
  listMock.mockResolvedValue({ data: { items: [] } });
  downloadMock.mockReset();
  setConkayCurrentModel(null);
  streamMock.mockReset();
  routerPush.mockReset();
  routerReplace.mockReset();
  routes();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('ConKay workspace — before any solve', () => {
  it('shows editable inputs but no result, and offers Run FEA', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    expect((screen.getByLabelText('t_w web thickness') as HTMLInputElement).value).toBe('9');
    expect(screen.queryByText(/FEA util\./)).toBeNull();
    expect(screen.queryByText(/Within yield/)).toBeNull();
    expect(screen.getByTestId('beam-viewport')).toBeTruthy();
    openWork();
    expect(screen.getByRole('button', { name: 'Industrial Frame' })).toBeTruthy();
  });
});

describe('ConKay workspace — study edits', () => {
  it('parses an edit, re-solves through engineering.beamStudy and replies with the solver numbers', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send("Let's reduce web thickness to 8.0 mm and re-run the FEA. Keep flanges at 15.0 mm.");
    await waitFor(() => expect(within(convo()).getByText(/Update applied: t_w = 8 mm\. FEA complete\. Max bending stress 86\.1 MPa/)).toBeTruthy());
    const call = lensRun.mock.calls.find((c) => c[0] === 'engineering' && c[1] === 'beamStudy');
    expect(call?.[2]).toMatchObject({ dims: { ...DIMS, webThickness: 8 }, material: 'steel-a992', support: 'simply-supported' });
    expect(screen.getByText('FEA util. 24.9%')).toBeTruthy();
    expect(screen.getByText('Hand check agrees')).toBeTruthy();
    expect(screen.queryByText(/confiden/i)).toBeNull();
    // Final messages are appended to the server log once.
    await waitFor(() => expect(appended.length).toBe(2));
  });

  it('applies a 4 m span and 10 kN, and shows a number that was not applied', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('steel i-beam 4 m span carrying 10 kN');
    await waitFor(() => expect(within(convo()).getByText(/Update applied: L = 4000 mm, load = 10 kN\./)).toBeTruthy());
    const call = lensRun.mock.calls.find((c) => c[0] === 'engineering' && c[1] === 'beamStudy');
    expect(call?.[2]).toMatchObject({ dims: { ...DIMS, length: 4000 }, loadN: 10000 });
    send('4 m span carrying 10 kN and a 3 mm radius');
    await waitFor(() => expect(within(convo()).getByText(/Not applied: 3 mm/)).toBeTruthy());
  });

  it('hides results again when an input changes after the solve', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('run fea');
    await waitFor(() => expect(screen.getByText('FEA util. 24.9%')).toBeTruthy());
    const tw = screen.getByLabelText('t_w web thickness') as HTMLInputElement;
    fireEvent.change(tw, { target: { value: '7' } });
    fireEvent.blur(tw);
    await waitFor(() => expect(screen.getByText(/Inputs changed since the last solve/)).toBeTruthy());
    expect(screen.queryByText('FEA util. 24.9%')).toBeNull();
  });

  it('says plainly when the solver refuses the inputs', async () => {
    routes({ 'engineering.beamStudy': () => ({ data: { ok: false, result: null, error: 'the two flanges are thicker than the beam is tall' } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('t_f = 200');
    await waitFor(() => expect(within(convo()).getByText(/The solve did not run: the two flanges are thicker/)).toBeTruthy());
  });

  it('runs a parameter sweep and offers the lightest passing section', async () => {
    routes({
      'engineering.beamSweep': () => ok({
        jobId: 'sim_s', param: 'webThickness', elapsedMs: 40, lightestPassing: 6,
        rows: [6, 7, 8, 9, 10, 11, 12].map((v) => ({ value: v, ok: true, maxStressMPa: 100 - v, maxDeflectionMm: 0.3, utilization: 0.3, safetyFactor: 3, pass: true, handCheckAgrees: true, areaMm2: 6000 + v })),
      }),
    });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('run fea');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Parameter sweep' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Parameter sweep' }));
    await waitFor(() => expect(within(convo()).getByText(/lightest passing section is t_w = 6 mm/)).toBeTruthy());
    expect(within(convo()).getByText(/web shear, local and lateral-torsional buckling are not checked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use t_w = 6 mm' }));
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'beamStudy').at(-1)?.[2]).toMatchObject({ dims: { webThickness: 6 } }));
  });

  it('keeps a solve as a DTU only after the read-back matches, then records it on the study', async () => {
    routes({
      'dtu.create': () => ok({ dtu: { id: 'dtu_k1' } }),
      'dtu.get': () => ok({ dtu: { id: 'dtu_k1' } }),
      'engineering.beamStudy-keep': () => ok({ jobId: 'sim_1', dtuId: 'dtu_k1' }),
    });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('run fea');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as a card' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Save as a card' }));
    await waitFor(() => expect(screen.getByText('Kept as a card')).toBeTruthy());
    expect(screen.getByText('dtu_k1')).toBeTruthy();
    const create = lensRun.mock.calls.find((c) => c[0] === 'dtu' && c[1] === 'create');
    expect(create?.[2]).toMatchObject({ source: 'conkay-workspace:beam-study', machine: { jobId: 'sim_1', pass: true } });
    expect(lensRun.mock.calls.find((c) => c[1] === 'beamStudy-keep')?.[2]).toMatchObject({ jobId: 'sim_1', dtuId: 'dtu_k1' });
  });

  it('does not claim a DTU when the read-back fails', async () => {
    routes({ 'dtu.create': () => ok({ dtu: { id: 'dtu_k2' } }), 'dtu.get': () => ({ data: { ok: false, result: null, error: 'gone' } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('run fea and keep as dtu');
    await waitFor(() => expect(within(convo()).getByText(/Not kept\. Saved as dtu_k2 but the read-back did not return it/)).toBeTruthy());
    expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy-keep')).toBe(false);
  });

  it('saves the model as an i-beam part in metres', async () => {
    routes({ 'engineering.savePart': (input) => ok({ part: { id: 'part_1', name: input.name } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('save model');
    await waitFor(() => expect(within(convo()).getByText(/Saved “I-beam” to Models \(part_1\)/)).toBeTruthy());
    expect(lensRun.mock.calls.find((c) => c[1] === 'savePart')?.[2]).toMatchObject({ kind: 'i-beam', params: { length: 1.2, webThickness: 0.009 } });
  });
});

describe('ConKay workspace — agent and reopen', () => {
  it('sends questions to the ConKay agent with the study as context and reloads after an agent solve', async () => {
    streamMock.mockImplementation(async (args: { persona: string; onToken: (c: string) => void; onToolCall: (c: unknown) => void }) => {
      expect(args.persona).toContain('Current inputs: L=1200 mm');
      args.onToolCall({ tool: 'run_lens_action', domain: 'engineering', action: 'beamStudy', ok: true });
      args.onToken('A deeper section raises I faster than c.');
      return { ok: true };
    });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    const before = lensRun.mock.calls.filter((c) => c[1] === 'beamStudy-get').length;
    send('why does a deeper section reduce the bending stress?');
    await waitFor(() => expect(within(convo()).getByText('A deeper section raises I faster than c.')).toBeTruthy());
    expect(within(convo()).getByText('used engineering beamStudy')).toBeTruthy();
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'beamStudy-get').length).toBe(before + 1));
  });

  it('says the language model is offline instead of inventing an answer', async () => {
    streamMock.mockResolvedValue({ ok: false, error: 'fetch failed' });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('what about buckling?');
    await waitFor(() => expect(within(convo()).getByText(/can’t reach my language model right now/)).toBeTruthy());
  });

  it('reopens the stored study and conversation', async () => {
    routes({
      'engineering.beamStudy-get': () => ok({ study: {
        name: 'Frame beam', dims: { ...DIMS, webThickness: 8 }, support: 'cantilever', loadN: 5000, jobId: 'sim_9', dtuId: 'dtu_old',
        updatedAt: new Date().toISOString(), section: solved().section, utilizationByMember: [], loadNode: 'N8',
        summary: { maxStressMPa: 12.5, maxDeflectionMm: 0.2, utilization: 0.036, safetyFactor: 27.6, pass: true, handCheck: solved().handCheck, warnings: [] },
        materialInfo: solved().material,
      } }),
      'engineering.workspaceLog-get': () => ok({ messages: [{ id: 'old1', role: 'assistant', text: 'Earlier reply.', at: '2026-10-06T10:00:00.000Z' }] }),
    });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText('FEA util. 3.6%')).toBeTruthy());
    expect(screen.getByText('dtu_old')).toBeTruthy();
    expect(within(convo()).getByText('Earlier reply.')).toBeTruthy();
    expect((screen.getByLabelText('Study name') as HTMLInputElement).value).toBe('Frame beam');
    // Clearing is two-step: arm, then confirm (the receipt names what was removed).
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm clear?' }));
    await waitFor(() => expect(within(convo()).queryByText('Earlier reply.')).toBeNull());
    // The cleared conversation is not written back; only the F9 receipt (what was removed,
    // and what was not touched) is stored as the new first message.
    await waitFor(() => expect(appended.length).toBe(1));
    expect(JSON.stringify(appended)).toMatch(/Conversation cleared — 1 message removed/);
    expect(JSON.stringify(appended)).not.toMatch(/Earlier reply/);
  });
});

describe('ConKay workspace — handoffs and navigation', () => {
  it('?ask= sends the request once and strips it from the URL', async () => {
    search = 'stage=workshop&ask=t_w%20%3D%2010%20mm';
    render(<ConKayWorkspace />);
    await waitFor(() => expect(within(convo()).getByText(/Update applied: t_w = 10 mm/)).toBeTruthy());
    // ?ask= is consumed; the Workshop stage stays in the address so a reload lands back here.
    expect(routerReplace).toHaveBeenCalledWith('/lenses/conkay?stage=workshop');
  });

  it('?dtu= opens a kept beam study DTU and loads its inputs without showing results', async () => {
    search = 'stage=workshop&dtu=dtu_b1&title=Kept';
    routes({ 'dtu.get': () => ok({ dtu: { id: 'dtu_b1', title: 'Shop beam: 300×150', machine: {
      kind: 'conkay_beam_study', jobId: 'sim_7', dims: { ...DIMS, length: 3000 }, support: 'cantilever', loadN: 9000,
      material: 'steel-a36', maxStressMPa: 42.1, utilization: 0.17,
    } } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(within(convo()).getByText(/Opened “Shop beam: 300×150”\. Its inputs are loaded/)).toBeTruthy());
    expect((screen.getByLabelText('L length') as HTMLInputElement).value).toBe('3000');
    expect(screen.queryByText(/FEA util\./)).toBeNull();
    expect(streamMock).not.toHaveBeenCalled();
  });

  it('?dtu= for another DTU shows its stored summary, then asks ConKay', async () => {
    search = 'stage=workshop&dtu=dtu_n1';
    streamMock.mockResolvedValue({ ok: false, error: 'fetch failed' });
    routes({ 'dtu.get': () => ok({ dtu: { id: 'dtu_n1', title: 'Site notes', human: { summary: 'Column grid 6 m.' } } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(within(convo()).getByText(/Opened “Site notes”:/)).toBeTruthy());
    expect(within(convo()).getByText(/Column grid 6 m\./)).toBeTruthy();
    await waitFor(() => expect(streamMock).toHaveBeenCalled());
  });

  it('creates a workspace and switches to it', async () => {
    routes({ 'agent_projects.create': (input) => ok({ project: { id: 'proj_new', name: input.name } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    openWork();
    fireEvent.click(screen.getByLabelText('New workspace'));
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Launch Vehicle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(routerReplace.mock.calls.some(([u]) => /^\/lenses\/conkay\?(?=.*\bws=proj_new\b)(?=.*\bstage=workshop\b)/.test(String(u)))).toBe(true));
  });

  it('lists real stores in each nav section and says when they are empty', async () => {
    routes({
      'engineering.listParts': () => ok({ parts: [{ id: 'p1', name: 'Shop beam', kind: 'i-beam', params: { length: 2, height: 0.3, flangeWidth: 0.15, flangeThickness: 0.015, webThickness: 0.009 }, material: 'steel-a36', geometry: { mass: 70.6 } }] }),
      'engineering.listSimJobs': () => ok({ jobs: [{ id: 'sim_1', name: 'I-beam study', type: 'fea-beam-study', summary: { maxUtilization: 0.25, allPass: true }, elapsedMs: 9 }] }),
      'chat.projects-list': () => ok({ projects: [] }),
    });
    apiGet.mockResolvedValue({ data: { items: [{ id: 'dtu_v1', title: 'Vault item', tags: ['fea'] }] } });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());

    openWork();
    await waitFor(() => expect(screen.getByText('Shop beam')).toBeTruthy());
    expect(screen.getByText(/70\.6 kg/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect((screen.getByLabelText('L length') as HTMLInputElement).value).toBe('2000');

    openWork();
    fireEvent.click(screen.getByRole('button', { name: 'Simulations' }));
    await waitFor(() => expect(screen.getByText(/Beam study · 25\.0% util\./)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Simulations/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    await waitFor(() => expect(screen.getByText(/No Chat projects yet/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Projects/ }));
    await waitFor(() => expect(screen.getByText('Vault item')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    fireEvent.click(screen.getByRole('button', { name: /ASTM A36 Structural Steel/ }));
    expect((screen.getByLabelText('Material') as HTMLSelectElement).value).toBe('steel-a36');
  });
});

describe('ConKay workspace — save, export, delete', () => {
  it('names the save from the design type, then Export downloads JSON containing the part', async () => {
    const parts: Array<Record<string, unknown>> = [];
    routes({
      'engineering.beamStudy': (input) => ok(solved({
        dims: { ...DIMS, ...(input.dims as object) },
        loadN: input.loadN,
        support: input.support,
        analysisReceipt: { solver: 'fea-solver@5.0.0', inputHash: 'abc', units: 'SI', assumptions: [], outOfScope: [] },
      })),
      'engineering.savePart': (input) => {
        const part = { id: 'part_1', ...input };
        parts.splice(0, parts.length, part);
        return ok({ part });
      },
      'engineering.listParts': () => ok({ parts: parts.map((p) => ({ ...p })) }),
    });
    render(<><ConKayWorkspace /><ExportMenu domain="conkay" /></>);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('run fea');
    await waitFor(() => expect(screen.getByText('FEA util. 24.9%')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Save model' }));
    const name = await screen.findByLabelText('Model name') as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe('I-beam'));
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(within(convo()).getByText(/Saved “I-beam” to Models \(part_1\)/)).toBeTruthy());
    expect(lensRun.mock.calls.find((c) => c[1] === 'savePart')?.[2]).toMatchObject({
      kind: 'i-beam',
      designType: 'i-beam',
      name: 'I-beam',
      solverVersion: 'fea-solver@5.0.0',
      params: { length: 1.2, webThickness: 0.009 },
      results: { maxStressMPa: 86.1, pass: true },
    });

    fireEvent.click(screen.getByTitle('Export (Ctrl+E)'));
    fireEvent.click(screen.getByText('Export as JSON'));
    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    const [content, filename, mime] = downloadMock.mock.calls[0];
    expect(String(content).length).toBeGreaterThan(2);
    expect(filename).toMatch(/^conkay-models-.*\.json$/);
    expect(mime).toBe('application/json');
    const doc = JSON.parse(String(content));
    expect(doc.kind).toBe('conkay-model-export');
    expect(doc.savedModels[0]).toMatchObject({
      id: 'part_1',
      name: 'I-beam',
      params: { length: 1.2, webThickness: 0.009 },
      solverVersion: 'fea-solver@5.0.0',
      results: { maxStressMPa: 86.1, pass: true },
    });
    expect(doc.currentModel).toMatchObject({
      params: { length: 1.2 },
      solverVersion: 'fea-solver@5.0.0',
      results: { maxStressMPa: 86.1 },
    });
  });

  it('header export downloads nothing when there is no saved model and no open study', async () => {
    routes({ 'engineering.listParts': () => ok({ parts: [] }) });
    render(<ExportMenu domain="conkay" />);
    fireEvent.click(screen.getByTitle('Export (Ctrl+E)'));
    fireEvent.click(screen.getByText('Export as JSON'));
    expect(await screen.findByTestId('export-menu-notice')).toHaveTextContent(CONKAY_EMPTY_EXPORT_NOTICE);
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it('delete removes the model and it is gone after the list reloads', async () => {
    const parts = [{
      id: 'p1', name: 'Shop beam', kind: 'i-beam', material: 'steel-a36', geometry: { mass: 70.6 },
      params: { length: 2, height: 0.3, flangeWidth: 0.15, flangeThickness: 0.015, webThickness: 0.009 },
    }];
    routes({
      'engineering.listParts': () => ok({ parts: parts.map((p) => ({ ...p })) }),
      'engineering.deletePart': (input) => {
        const before = parts.length;
        const next = parts.filter((p) => p.id !== input.id);
        parts.splice(0, parts.length, ...next);
        return ok({ deleted: before - next.length, count: next.length });
      },
    });
    const openModels = async () => {
      openWork();
    };
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    await openModels();
    await waitFor(() => expect(screen.getByText('Shop beam')).toBeTruthy());
    // Delete is two-step (F10): the first click arms, the confirm deletes.
    fireEvent.click(screen.getByRole('button', { name: 'Delete Shop beam' }));
    expect(screen.getByText('Shop beam')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Shop beam' }));
    await waitFor(() => expect(screen.getByText(/No saved models/)).toBeTruthy());
    expect(screen.getByText('Deleted “Shop beam”.')).toBeTruthy();
    expect(screen.queryByText('Shop beam')).toBeNull();

    cleanup();
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    await openModels();
    await waitFor(() => expect(screen.getByText(/No saved models/)).toBeTruthy());
    expect(screen.queryByText('Shop beam')).toBeNull();
  });

  it('a forbidden delete stays on screen and says the model belongs to another account', async () => {
    routes({
      'engineering.listParts': () => ok({
        parts: [{
          id: 'p1', name: 'Shop beam', kind: 'i-beam', geometry: { mass: 1 },
          params: { length: 2, height: 0.3, flangeWidth: 0.15, flangeThickness: 0.015, webThickness: 0.009 },
        }],
      }),
      'engineering.deletePart': () => ({ data: { ok: false, result: null, error: 'forbidden: not the owner of this part' } }),
    });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    openWork();
    await waitFor(() => expect(screen.getByText('Shop beam')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Delete Shop beam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Shop beam' }));
    await waitFor(() => expect(screen.getByText('This model belongs to another account.')).toBeTruthy());
    expect(screen.getByText('Shop beam')).toBeTruthy();
  });
});

const TRUSS = {
  geometry: { joints: [{ id: 'L0', x: 0, y: 0 }, { id: 'L1', x: 15, y: 0 }, { id: 'L2', x: 30, y: 0 }, { id: 'U1', x: 15, y: 3 }], bars: [] },
  forces: [
    { id: 'L0-L1', i: 'L0', j: 'L1', lengthM: 15, N: 12500, sense: 'tension' },
    { id: 'L1-L2', i: 'L1', j: 'L2', lengthM: 15, N: 12500, sense: 'tension' },
    { id: 'L0-U1', i: 'L0', j: 'U1', lengthM: 15.3, N: -25500, sense: 'compression' },
    { id: 'U1-L2', i: 'U1', j: 'L2', lengthM: 15.3, N: -25500, sense: 'compression' },
  ],
  reactions: [{ joint: 'L0', Rx: 0, Ry: 2500 }, { joint: 'L2', Rx: 0, Ry: 2500 }],
  maxDisplacementM: 0.0042, note: 'statically determinate',
};

describe('ConKay workspace — new designs from the box', () => {

  it('a new workspace starts on "What do you want to build?"; picking the I-beam dismisses it', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText('What do you want to build?')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Show me the car' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start from a blank I-beam study' }));
    expect(screen.queryByText('What do you want to build?')).toBeNull();
  });

  it('a saved study opens on the beam, not the start screen', async () => {
    routes({ 'engineering.beamStudy-get': () => ok({ study: {
      name: 'Frame beam', dims: DIMS, support: 'cantilever', loadN: 5000, jobId: 'sim_9', updatedAt: new Date().toISOString(),
      section: solved().section, utilizationByMember: [], loadNode: 'N8', materialInfo: solved().material,
      summary: { maxStressMPa: 12.5, maxDeflectionMm: 0.2, utilization: 0.036, safetyFactor: 27.6, pass: true, handCheck: solved().handCheck, warnings: [] },
    } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText('FEA util. 3.6%')).toBeTruthy());
    expect(screen.queryByText('What do you want to build?')).toBeNull();
  });

  it('"design me a pedestrian bridge…" goes to the workbench as a truss, not to the beam parser', async () => {
    apiPost.mockResolvedValue({ data: { ok: true, stage: 'solved', domain: 'truss', answer: TRUSS, claims: [
      { field: 'type', label: 'truss type', value: 'pratt', display: 'pratt', status: 'default', note: 'a bridge brief that names no truss form' },
      { field: 'span', label: 'span', value: 30, display: '30 m', status: 'input' },
    ] } });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText('What do you want to build?')).toBeTruthy());
    send('design me a pedestrian bridge 30 m span 5 kN steel');
    await waitFor(() => expect(within(convo()).getByText(/Solved the truss: 4 joints, 4 bars\. Max tension 12\.50 kN, max compression 25\.50 kN/)).toBeTruthy());
    // Third arg: validateStatus so a 400 body reaches the agent fallback (bdc4bf75b).
    expect(apiPost).toHaveBeenCalledWith('/api/conkay/workbench', { prompt: 'design me a pedestrian bridge 30 m span 5 kN steel' }, expect.objectContaining({ validateStatus: expect.any(Function) }));
    expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(false);
    expect(within(convo()).getByText(/truss type = pratt \(default/)).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Truss elevation with bar forces' })).toBeTruthy();
    expect(screen.queryByText('What do you want to build?')).toBeNull();
  });

  it('questions from the workbench are asked, and the answer is added to the brief', async () => {
    apiPost.mockResolvedValueOnce({ data: { ok: true, stage: 'questions', domain: 'truss', questions: [{ question: 'How tall is the truss?' }, { question: 'How many panels (bays) along the span?' }] } });
    apiPost.mockResolvedValueOnce({ data: { ok: true, stage: 'solved', domain: 'truss', answer: TRUSS, claims: [] } });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('design me a pedestrian bridge 30 m span 5 kN steel');
    await waitFor(() => expect(within(convo()).getByText(/How tall is the truss\?/)).toBeTruthy());
    send('3 m tall, 6 panels');
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(2));
    expect(apiPost.mock.calls[1][1]).toEqual({ prompt: 'design me a pedestrian bridge 30 m span 5 kN steel. 3 m tall, 6 panels' });
    await waitFor(() => expect(within(convo()).getByText(/Solved the truss/)).toBeTruthy());
  });

  it('"show me the car" opens the showcase car in the workspace', async () => {
    fetchDesignMock.mockResolvedValue({ id: 'car', title: 'Four-seat 180 mph car', kind: 'vehicle', brief: 'four seats, 180 mph', headline: { verdict: 'PASS_WITH_WARNINGS', status: 'WARN' }, drawings: [], model3d: { name: 'body.stl', format: 'stl', bytes: 1000, sha256: 'x', source: 'cad.body' }, assembly: null, checks: [] });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('show me the car');
    await waitFor(() => expect(screen.getByText('Four-seat 180 mph car', { selector: 'h2' })).toBeTruthy());
    expect(fetchDesignMock).toHaveBeenCalledWith('car');
    expect(screen.getByRole('button', { name: /Load CAD model/ })).toBeTruthy();
    expect(apiPost).not.toHaveBeenCalled();
    expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(false);
  });

  // The Workshop: a designed object comes down onto the table in place
  // (?design=<id>), it does not navigate away to a separate workbench page.
  it('designing a car runs the workbench and brings it onto the table', async () => {
    apiPost.mockResolvedValue({ data: { ok: true, stage: 'designed', id: 'wb_1', view: {} } });
    fetchDesignMock.mockResolvedValue({ error: 'No such design.' });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('design a four-seat electric car that holds 140 mph');
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/lenses/conkay?design=wb_1'));
    expect(routerPush).not.toHaveBeenCalled();
    expect(await screen.findByLabelText('Design in Build')).toBeTruthy();
  });

  it('"3 m aluminum beam SF 1.5" is still a beam edit', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('3 m aluminum beam SF 1.5');
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(true));
    const call = lensRun.mock.calls.find((c) => c[1] === 'beamStudy');
    expect(call?.[2]).toMatchObject({ dims: { length: 3000 }, requiredSafetyFactor: 1.5 });
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('the nav has a New design / Gallery picker', async () => {
    render(<ConKayWorkspace />);
    openWork();
    fireEvent.click(await screen.findByRole('button', { name: /New design \/ Gallery/ }));
    const list = screen.getByRole('list', { name: 'New design and gallery' });
    expect(within(list).getByText('New design in the workbench').closest('a')?.getAttribute('href')).toBe('/conkay/workbench');
    expect(within(list).getByText('Demo (no sign-in)').closest('a')?.getAttribute('href')).toBe('/conkay/demo');
    expect(within(list).getByText('Gallery: all showcase designs').closest('a')?.getAttribute('href')).toBe('/conkay/designs');
    expect(within(list).getByRole('button', { name: 'NuScale US600 facility screening' })).toBeTruthy();
  });
});

describe('ConKay workspace — build(conkay) F3/F6/F12b', () => {
  it('declines a buckling ask by name and substitutes no bending solve (F6)', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('Run a buckling check and give me the critical buckling load');
    await waitFor(() => expect(within(convo()).getByText(/does not run buckling/i)).toBeTruthy());
    expect(within(convo()).getByText(/not substituted a bending solve/)).toBeTruthy();
    expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(false);
    expect(streamMock).not.toHaveBeenCalled();
  });

  it('saving twice updates the same part in place under the same name (F3)', async () => {
    routes({ 'engineering.savePart': (input) => ok({ part: { id: 'part_1', name: input.name } }) });
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    send('save model');
    await waitFor(() => expect(within(convo()).getByText(/Saved “I-beam” to Models \(part_1\)/)).toBeTruthy());
    send('save model');
    await waitFor(() => expect(within(convo()).getByText(/updated in place/)).toBeTruthy());
    const saves = lensRun.mock.calls.filter((c) => c[1] === 'savePart');
    expect(saves).toHaveLength(2);
    expect(saves[0][2]).not.toHaveProperty('id');
    expect(saves[1][2]).toMatchObject({ id: 'part_1', name: 'I-beam' });
  });

  it('the required safety factor has a visible control that reaches the solve (F12b)', async () => {
    render(<ConKayWorkspace />);
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    const sf = screen.getByLabelText('Required safety factor') as HTMLInputElement;
    fireEvent.change(sf, { target: { value: '2' } });
    fireEvent.blur(sf);
    send('run fea');
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(true));
    const call = lensRun.mock.calls.find((c) => c[1] === 'beamStudy');
    expect(call?.[2]).toMatchObject({ requiredSafetyFactor: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Clear required safety factor' }));
    expect((screen.getByLabelText('Required safety factor') as HTMLInputElement).value).toBe('');
  });
});

// Kay first (owner, 2026-11-26): ConKay opens on the conversation. Nothing
// typed there is read as an edit of the I-beam; the Workshop opens when Kay
// builds something you asked for, or when you open it.
describe('ConKay — Kay first', () => {
  beforeEach(() => { search = ''; });

  it('a stored conversation opens as the conversation, never under the welcome', async () => {
    let release: (v: unknown) => void = () => {};
    routes({ 'engineering.workspaceLog-get': () => new Promise((r) => { release = r; }) });
    render(<ConKayWorkspace />);
    expect(await screen.findByTestId('kay-log-loading')).toBeTruthy();
    expect(screen.queryByTestId('kay-welcome')).toBeNull();
    release(ok({ messages: [{ id: 'old1', role: 'assistant', text: 'Earlier reply.', at: '2026-10-06T10:00:00.000Z' }] }));
    expect(await screen.findByText('Earlier reply.')).toBeTruthy();
    expect(screen.queryByTestId('kay-welcome')).toBeNull();
  });

  it('opens on the conversation, not the I-beam study', async () => {
    render(<ConKayWorkspace />);
    expect(await screen.findByTestId('kay-welcome')).toBeTruthy();
    expect(screen.getByText('Hi, I’m Kay.')).toBeTruthy();
    expect(screen.queryByText(/Not solved yet/)).toBeNull();
    expect(screen.queryByTestId('beam-viewport')).toBeNull();
    expect((screen.getByLabelText('Message ConKay') as HTMLInputElement).placeholder).toMatch(/Ask Kay anything/);
  });

  it('everyday messages go to Kay — never a beam edit, a solver refusal or a re-solve', async () => {
    streamMock.mockImplementation(async (args: { onToken: (c: string) => void }) => { args.onToken('Here is my honest take.'); return { ok: true }; });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    for (const text of ['what is resonance in music', 'run it', 'I want to build a shelf for my garage, 1.2 m wide, holds 50 kg', 'is this a good idea: quitting my job to trade crypto']) {
      const before = streamMock.mock.calls.length;
      send(text);
      await waitFor(() => expect(streamMock.mock.calls.length).toBe(before + 1));
      expect(streamMock.mock.calls[before][0].message).toBe(text);
    }
    expect(lensRun.mock.calls.some((c) => c[1] === 'beamStudy')).toBe(false);
    expect(screen.queryByText(/The beam solver does not run/)).toBeNull();
  });

  it('a starter that needs finishing goes into the box; a complete one is sent', async () => {
    streamMock.mockResolvedValue({ ok: true });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    fireEvent.click(screen.getByRole('button', { name: 'Get an honest take on an idea…' }));
    expect((screen.getByLabelText('Message ConKay') as HTMLInputElement).value).toBe('Give me your honest take on this idea: ');
    expect(streamMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'My week' }));
    await waitFor(() => expect(streamMock).toHaveBeenCalled());
    expect(streamMock.mock.calls[0][0].message).toBe('What’s on my schedule this week?');
  });

  it('the Workshop opens on request and the conversation is one click back', async () => {
    render(<ConKayWorkspace />);
    fireEvent.click(await screen.findByTestId('place-build'));
    await waitFor(() => expect(screen.getByText(/Not solved yet/)).toBeTruthy());
    expect(routerReplace.mock.calls.some(([u]) => /stage=workshop/.test(String(u)))).toBe(true);
    fireEvent.click(screen.getByTestId('place-kay'));
    expect(await screen.findByTestId('kay-welcome')).toBeTruthy();
  });

  it('in the conversation Kay asks what a design needs; the answer completes the brief and the Workshop opens on the result', async () => {
    streamMock.mockResolvedValue({ ok: true });
    apiPost.mockResolvedValueOnce({ data: { ok: true, stage: 'questions', domain: 'truss', questions: [{ question: 'How tall is the truss?' }] } });
    apiPost.mockResolvedValueOnce({ data: { ok: true, stage: 'solved', domain: 'truss', answer: TRUSS, claims: [] } });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    send('design me a pedestrian bridge 30 m span 5 kN steel');
    await waitFor(() => expect(within(convo()).getByText(/How tall is the truss\?/)).toBeTruthy());
    expect(screen.getByTestId('kay-home')).toBeTruthy();
    // an unrelated question in between is Kay's, not part of the brief
    send('what do engineers mean by a panel?');
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
    send('3 m tall, 6 panels');
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(2));
    expect(apiPost.mock.calls[1][1]).toEqual({ prompt: 'design me a pedestrian bridge 30 m span 5 kN steel. 3 m tall, 6 panels' });
    await waitFor(() => expect(screen.queryByTestId('kay-home')).toBeNull());
    await waitFor(() => expect(within(convo()).getByText(/Solved the truss/)).toBeTruthy());
  });

  it('a build with no geometry still opens the Workshop on its report (checked / not checked, in your units)', async () => {
    streamMock.mockImplementation(async (args: { onToken: (c: string) => void; onToolCall: (c: unknown) => void }) => {
      args.onToolCall({ tool: 'conkay_build', ok: true, artifact: { kind: 'build', title: 'pickling brine', report: {
        verdict: 'passes_checked', headline: 'all 1 checks pass; 0 not checked', units: { mass: 'oz' }, parts: [], masses: [],
        checked: [{ solver: 'chem.solution', target: 'BRINE', targetName: 'brine', status: 'PASS', check: 'salt mass_fraction ≤ max', pass: true, demand: '10.7 %', capacity: '12 %', utilization: 0.89, basis: 'recipe' }],
        computed: [], gaps: [], questions: [], assumptions: [], sources: [] } } });
      args.onToken('The brine checks out.');
      return { ok: true };
    });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    send('make a pickling brine with 1 oz salt in a cup of water');
    expect(await screen.findByTestId('build-report')).toBeTruthy();
    expect(screen.getByTestId('build-headline').textContent).toMatch(/all 1 checks pass/);
    expect(screen.getByText(/10\.7 % vs 12 %/)).toBeTruthy();
    expect(screen.queryByTestId('beam-viewport')).toBeNull();
  });

  it('a build can be worked on: pick a part, change it in any unit, the server re-checks and the report follows', async () => {
    const report = (headline: string, height: string, status: 'fail' | 'pass') => ({
      verdict: status === 'fail' ? 'fails' : 'passes_checked', headline, units: { length: 'in' },
      parts: [{ id: 'BOARD', name: 'board', kind: 'Part', shape: 'box', material: 'white-pine', children: [] }], masses: [],
      checked: [{ solver: 'structure.frame', target: 'SHELF', targetName: 'shelf', status: status === 'fail' ? 'FAIL' : 'PASS', check: 'books: M1 von Mises ≤ Fy / 2', pass: status === 'pass', demand: status === 'fail' ? '2650 psi' : '663 psi', capacity: '2393 psi', utilization: null, basis: 'the person', part: 'BOARD' }],
      computed: [], gaps: [], questions: [], assumptions: [], sources: [],
      partStatus: { BOARD: status },
      parameters: [{ id: 'BOARD:geometry.height', node: 'BOARD', nodeName: 'board', label: 'height', value: height, dim: 'length' }],
    });
    const mesh = { kind: 'mesh', title: 'wall shelf model', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], partRanges: [{ id: 'BOARD', name: 'board', nodeName: 'board', i0: 0, i1: 3 }] };
    streamMock.mockImplementation(async (args: { onToken: (c: string) => void; onToolCall: (c: unknown) => void }) => {
      args.onToolCall({ tool: 'conkay_build', ok: true, artifact: { ...mesh, buildId: 'bld_1', report: report('1 of 1 checks fail', '3/4 in', 'fail') } });
      args.onToken('The board is overstressed.');
      return { ok: true };
    });
    apiPost.mockResolvedValueOnce({ data: { ok: true, artifact: { ...mesh, buildId: 'bld_1', report: report('all 1 checks pass; 0 not checked', '1 1/2 in', 'pass') } } });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    send('build a 3 ft pine shelf for 72 lb of books');
    expect(await screen.findByTestId('build-report')).toBeTruthy();
    fireEvent.click(screen.getByTestId('build-part-BOARD'));
    expect(screen.getByTestId('build-part-status').textContent).toBe('fails a check');
    const h = screen.getByLabelText('height') as HTMLInputElement;
    fireEvent.change(h, { target: { value: '1 1/2 in' } });
    fireEvent.blur(h);
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/api/conkay/build/bld_1/edit', { edits: [{ id: 'BOARD:geometry.height', value: '1 1/2 in' }] }, expect.anything()));
    await waitFor(() => expect(screen.getByTestId('build-headline').textContent).toMatch(/all 1 checks pass/));
    expect(screen.getByTestId('build-part-status').textContent).toBe('passes its checks');
    expect((screen.getByLabelText('height') as HTMLInputElement).value).toBe('1 1/2 in');
    // with the build open, what is typed goes to Kay with that build's id (she edits and sizes THIS build)
    send('make it thicker');
    await waitFor(() => expect(streamMock.mock.calls.at(-1)?.[0].buildId).toBe('bld_1'));
  });

  it('a re-check the server refuses leaves the build as it was and says why', async () => {
    streamMock.mockImplementation(async (args: { onToolCall: (c: unknown) => void }) => {
      args.onToolCall({ tool: 'conkay_build', ok: true, artifact: { kind: 'build', title: 'brine', buildId: 'bld_2', report: {
        verdict: 'unchecked', headline: 'nothing was checked against a limit yet', units: {}, parts: [{ id: 'BRINE', name: 'brine', kind: 'Part', children: [] }], masses: [],
        checked: [], computed: [], gaps: [], questions: [], assumptions: [], sources: [], partStatus: {},
        parameters: [{ id: 'PACK:props.frameModel.factorOfSafety.value', node: 'PACK', nodeName: 'pack', label: 'safety factor', value: '2', dim: 'ratio' }] } } });
      return { ok: true };
    });
    apiPost.mockResolvedValueOnce({ data: { ok: false, error: 'invalid_edit', errors: ['pack safety factor: a positive number'] } });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    send('make a brine');
    expect(await screen.findByTestId('build-report')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('build-settings')).getByRole('button', { name: /Loads and settings/ }));
    const sf = screen.getByLabelText('safety factor') as HTMLInputElement;
    fireEvent.change(sf, { target: { value: '0' } });
    fireEvent.blur(sf);
    expect(await screen.findByText(/a positive number/)).toBeTruthy();
    expect(sf.value).toBe('2');
    expect(screen.getByTestId('build-headline').textContent).toMatch(/nothing was checked/);
  });

  it('?build=<id> reopens a saved build on its report; an unknown id says so', async () => {
    apiGet.mockImplementation(async (url: string) => (url === '/api/conkay/build/bld_9'
      ? { data: { ok: true, artifact: { kind: 'build', title: 'cooler wall', buildId: 'bld_9', report: {
        verdict: 'passes_checked', headline: 'all 1 checks pass; 0 not checked', units: {}, parts: [], masses: [],
        checked: [{ solver: 'thermal.conduction-1d', target: 'WALL', targetName: 'wall', status: 'PASS', check: 'peak temperature ≤ limit', pass: true, demand: '70 °F', capacity: '86 °F', utilization: null, basis: 'the person' }],
        computed: [], gaps: [], questions: [], assumptions: [], sources: [] } } } }
      : url === '/api/conkay/build/nope' ? { data: { ok: false, error: 'not_found' } } : { data: { items: [] } }));
    search = 'build=bld_9';
    render(<ConKayWorkspace />);
    expect(await screen.findByTestId('build-report')).toBeTruthy();
    expect(screen.getByTestId('build-headline').textContent).toMatch(/all 1 checks pass/);
    cleanup();
    search = 'build=nope';
    render(<ConKayWorkspace />);
    expect(await screen.findByText('That build was not found in your account.')).toBeTruthy();
  });

  it('when Kay builds a 3D model the Workshop opens to show it', async () => {
    streamMock.mockImplementation(async (args: { onToken: (c: string) => void; onToolCall: (c: unknown) => void }) => {
      args.onToolCall({ tool: 'conkay_design', ok: true, artifact: { kind: 'mesh', title: 'shelf concept', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] } });
      args.onToken('The shelf concept is on the table.');
      return { ok: true };
    });
    render(<ConKayWorkspace />);
    await screen.findByTestId('kay-welcome');
    send('design a wooden shelf 1.2 m wide that holds 50 kg');
    await waitFor(() => expect(screen.queryByTestId('kay-welcome')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('kay-home')).toBeNull());
    expect(within(convo()).getByText('The shelf concept is on the table.')).toBeTruthy();
    // back to the conversation stays there, with the model still built
    fireEvent.click(screen.getByTestId('place-kay'));
    expect(await screen.findByTestId('kay-home')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('kay-home')).toBeTruthy();
  });

  // One model, four places: Test and Make change the panel, never the design.
  describe('a saved build in the four places', () => {
    const check = (n: number, pass = true) => ({ solver: 's', target: 'FRAME', targetName: 'frame', status: pass ? 'PASS' : 'FAIL', check: `check ${n}`, pass, demand: `${n} MPa`, capacity: '100 MPa', utilization: n / 100, basis: '' });
    const art = (checked: unknown[], verdict = 'passes_checked') => ({ kind: 'mesh', title: 'cart', buildId: 'bld_4', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], report: {
      verdict, headline: 'what the solvers say', units: {}, parts: [], masses: [], checked, computed: [], gaps: [], questions: [], assumptions: [], sources: [] } });
    const serve = (artifact: unknown) => apiGet.mockImplementation(async (url: string) => ({ data:
      url === '/api/conkay/builds' ? { ok: true, builds: [{ id: 'bld_4', name: 'Garden cart', brief: 'a cart', headline: 'all 6 checks pass', status: 'passes_checked', updatedAt: 1790000000 }] }
      : url === '/api/conkay/build/bld_4' ? { ok: true, artifact } : { ok: false, error: 'nope' } }));

    it('My work lists what Kay built; opening one shows it, and the link survives a reload', async () => {
      serve(art([1, 2, 3, 4, 5, 6].map((n) => check(n * 10))));
      render(<ConKayWorkspace />);
      openWork();
      fireEvent.click(await screen.findByTestId('saved-build'));
      expect(await screen.findByTestId('build-report')).toBeTruthy();
      expect(routerReplace.mock.calls.some(([u]) => /build=bld_4/.test(String(u)))).toBe(true);
      // the design leads with the checks nearest their limit; Test has them all
      expect(screen.getByText(/60 MPa vs 100 MPa/)).toBeTruthy();
      expect(screen.queryByText(/10 MPa vs 100 MPa/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'See all 6 checks' }));
      expect(screen.getByText(/10 MPa vs 100 MPa/)).toBeTruthy();
      expect(screen.getByTestId('beam-viewport')).toBeTruthy();
      fireEvent.click(screen.getByTestId('place-make'));
      expect(screen.getByTestId('build-make-section')).toBeTruthy();
      expect(screen.getByTestId('beam-viewport')).toBeTruthy();
    });

    it('a failing design leads with what fails, only that', async () => {
      search = 'build=bld_4';
      serve(art([check(10), check(20), check(150, false), check(30), check(40)], 'fails'));
      render(<ConKayWorkspace />);
      expect(await screen.findByText('What fails')).toBeTruthy();
      expect(screen.getByText(/150 MPa vs 100 MPa/)).toBeTruthy();
      expect(screen.queryByText(/40 MPa vs 100 MPa/)).toBeNull();
    });

    it('?stage=test opens Test, like ?view= does (Dec 25 walk)', async () => {
      search = 'stage=test';
      render(<ConKayWorkspace />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Results' }).getAttribute('aria-current')).toBe('page'));
    });

    it('asking Kay a question from another place leaves you there', async () => {
      search = 'view=chain';
      streamMock.mockImplementation(async (a: { onToken: (c: string) => void }) => { a.onToken('It means bending.'); return { ok: true }; });
      render(<ConKayWorkspace />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Solver chain' }).getAttribute('aria-current')).toBe('page'));
      send('what if the load were 50 kN?');
      await waitFor(() => expect(within(convo()).getByText('It means bending.')).toBeTruthy());
      // a beam you can't see is never edited by what you type here
      expect(lensRun.mock.calls.some((x) => x[1] === 'beamStudy')).toBe(false);
      expect(screen.getByRole('button', { name: 'Solver chain' }).getAttribute('aria-current')).toBe('page');
    });
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkPipeline, pipelineEnabled, setPipelineEnabledForTests, PIPELINE_STATUS_URL } from '@/components/code/pipeline/pipelineFlag';
import PipelinePane from '@/components/code/pipeline/PipelinePane';

/** CC-UI-01 pins: the Fix pipeline pane is flag-gated, lazy, and honest about being unconnected. */
const res = (status: number, body?: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); setPipelineEnabledForTests(null); });

describe('flag', () => {
  it('is off by default and on only for "1"', () => {
    vi.stubEnv('NEXT_PUBLIC_CONCORD_CODE_PIPELINE', '');
    expect(pipelineEnabled()).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_CONCORD_CODE_PIPELINE', 'true');
    expect(pipelineEnabled()).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_CONCORD_CODE_PIPELINE', '1');
    expect(pipelineEnabled()).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe('checkPipeline', () => {
  it('reads 404, errors, throws and "off" as not connected; never as connected', async () => {
    expect((await checkPipeline(async () => res(404))).state).toBe('not-connected');
    expect(await checkPipeline(async () => res(503))).toEqual({ state: 'not-connected', reason: 'The fix pipeline server answered 503.' });
    expect((await checkPipeline(async () => { throw new Error('net'); })).state).toBe('not-connected');
    expect(await checkPipeline(async () => res(200, { ok: true, pipeline: false, reason: 'Turned off by the operator.' }))).toEqual({ state: 'not-connected', reason: 'Turned off by the operator.' });
    expect((await checkPipeline(async () => res(200, { pipeline: true }))).state).toBe('not-connected');
  });
  it('connected only on { ok: true, pipeline: true }', async () => {
    const f = vi.fn(async () => res(200, { ok: true, pipeline: true, runner: false, reason: 'kill switch' }));
    expect(await checkPipeline(f)).toEqual({ state: 'connected', detail: { pipeline: true, runner: false, reason: 'kill switch' } });
    expect(f).toHaveBeenCalledWith(PIPELINE_STATUS_URL, { credentials: 'same-origin' });
  });
});

describe('PipelinePane', () => {
  it('says "Not connected" with the reason and nothing else (no sample tickets)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(404)));
    render(<PipelinePane />);
    const box = await screen.findByTestId('pf-pipeline-not-connected');
    expect(box.textContent).toContain('Not connected.');
    expect(box.textContent).toContain('not on this deployment yet');
    expect(screen.getByTestId('pf-pipeline-pane').textContent).not.toMatch(/FIX-|VERIFIED|ticket \d/);
  });
  it('Check again re-asks the server', async () => {
    const f = vi.fn(async () => res(404));
    vi.stubGlobal('fetch', f);
    render(<PipelinePane />);
    fireEvent.click(await screen.findByText('Check again'));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
  });
  it('when connected with the runner off, says device runs are off and why', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(200, { ok: true, pipeline: true, runner: false, reason: 'paused by the operator' })));
    render(<PipelinePane />);
    expect((await screen.findByTestId('pf-pipeline-connected')).textContent).toContain('Device runs are off: paused by the operator');
  });
});

describe('Workbench wiring (source pin; the Workbench is not rendered here)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../components/code/proof/Workbench.tsx'), 'utf8');
  it('loads the pane only through a dynamic import, never a static one', () => {
    expect(src).toContain("dynamic(() => import('../pipeline/PipelinePane')");
    expect(src).not.toMatch(/import\s+PipelinePane\s+from/);
    expect(src).not.toMatch(/from '\.\.\/pipeline\/PipelinePane'/);
  });
  it('adds the rail entry only when the flag is on', () => {
    expect(src).toMatch(/const PANES = pipelineEnabled\(\) \? \[\.\.\.BASE_PANES, PIPELINE_PANE\] : BASE_PANES;/);
  });
});

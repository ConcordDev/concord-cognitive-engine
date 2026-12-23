/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { AiLeftMeter } from './AiLeftMeter';
import { OwnKeyPanel } from '@/components/byo-keys/OwnKeyPanel';
import { AiAllowancePanel } from '@/components/ops-telemetry/AiAllowancePanel';

const ok = (result: unknown) => ({ data: { ok: true, result } });
const allowance = (o = {}) => ({ ok: true, json: async () => ({ ok: true, percentLeft: 80, out: false, message: null, resetsAt: '2026-12-23T00:00:00Z', usingOwnKey: false, ...o }) });
const show = (ui: React.ReactElement) => render(ui);
const get = vi.fn();

beforeEach(() => { lensRun.mockReset(); get.mockReset(); vi.stubGlobal('fetch', get); });
afterEach(() => vi.unstubAllGlobals());

describe('AiLeftMeter', () => {
  it('stays out of the way until AI is running low', async () => {
    get.mockResolvedValue(allowance());
    const { container } = show(<AiLeftMeter />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
  it('shows what is left when low', async () => {
    get.mockResolvedValue(allowance({ percentLeft: 12 }));
    show(<AiLeftMeter />);
    expect(await screen.findByRole('meter')).toHaveAttribute('aria-valuenow', '12');
  });
  it('when used up, gives the reason from the server, says the apps still work, and the way to add a key', async () => {
    get.mockResolvedValue(allowance({ percentLeft: 0, out: true, message: "Concord's free AI is used up for everyone today. Long rest. Resets at 00:00 UTC." }));
    show(<AiLeftMeter />);
    const note = await screen.findByRole('status');
    expect(note).toHaveTextContent(/^Concord's free AI is used up for everyone today\. Every app still works without it\./);
    expect(note).not.toHaveTextContent('UTC');
    expect(screen.getByRole('link', { name: /own key/i })).toHaveAttribute('href', '/lenses/byo-keys');
  });
  it('says nothing if the server cannot tell', async () => {
    get.mockResolvedValue({ ok: false });
    const { container } = show(<AiLeftMeter always />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});

describe('OwnKeyPanel', () => {
  it('saves the choice, and puts it back if saving fails', async () => {
    lensRun.mockResolvedValueOnce(ok({ ownKeyMode: 'off' }));
    render(<OwnKeyPanel hasKey={false} />);
    const only = await screen.findByRole('radio', { name: /my key only/i });
    await waitFor(() => expect(only).toBeEnabled());
    lensRun.mockResolvedValueOnce(ok({ ownKeyMode: 'stop' }));
    fireEvent.click(only);
    expect(lensRun).toHaveBeenLastCalledWith('byo_keys', 'set_own_key_mode', { mode: 'stop' });
    expect(await screen.findByText(/Add a key below/)).toBeInTheDocument();
    await waitFor(() => expect(only).toBeChecked());
    lensRun.mockResolvedValueOnce({ data: { ok: false } });
    fireEvent.click(screen.getByRole('radio', { name: /^Use Concord's free AI/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(only).toBeChecked();
  });
});

describe('AiAllowancePanel', () => {
  it('shows use against the limits and saves a new limit', async () => {
    const pool = { calls: 3, tokens: 500, refused: 1, limit: 1000 };
    lensRun.mockImplementation(async (_d: string, name: string) => name === 'allowance_usage'
      ? ok({ day: 'd', resetsAt: 'r', pools: { people: pool, background: pool, signedOut: pool, newAccounts: pool }, people: [{ username: 'ana', calls: 3, tokens: 500, refused: 0 }], features: [] })
      : ok({ settings: [{ key: 'ai_allowance.person_daily_tokens', value: 200000, default: 200000, note: '' }, { key: 'citizens.x', value: 1, default: 1, note: '' }] }));
    render(<AiAllowancePanel />);
    expect(await screen.findByText('ana')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('One person, per day'), { target: { value: '300000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/is now 300,000/)).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('ai_cost', 'set_setting', { key: 'ai_allowance.person_daily_tokens', value: 300000 });
  });
});

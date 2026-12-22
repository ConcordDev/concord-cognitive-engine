/** Changing when Concord may message you: what is sent, what is said, and what happens when it fails. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InitiativeSettings } from '@/components/settings/InitiativeSettings';

const HOUR = 3_600_000;
const settings = { userId: 'u', maxPerDay: 3, maxPerWeek: 10, quietStart: '22:00', quietEnd: '08:00', allowDoubleText: false, channels: { inApp: true, push: false, sms: false, email: false }, disabled: false, createdAt: null, updatedAt: null };
let backoff: unknown;
let put: { status: number; body: unknown };
const f = vi.fn();
const sent = () => JSON.parse(f.mock.calls.find(([, o]) => o?.method === 'PUT')![1].body);
const open = async () => { render(<InitiativeSettings />); await screen.findByText('Conversational Initiative'); };
const save = () => screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement;

beforeEach(() => {
  backoff = { ignoredCount: 2, lastInitiativeAt: new Date(Date.now() - 3 * HOUR - 1000).toISOString(), backoffUntil: new Date(Date.now() + 50 * HOUR).toISOString() };
  put = { status: 200, body: null };
  f.mockReset().mockImplementation(async (_url: string, o?: RequestInit) => {
    if (o?.method === 'PUT') return { ok: put.status === 200, status: put.status, json: async () => put.body ?? { ok: true, settings: { ...settings, ...JSON.parse(o.body as string) } } };
    return { ok: true, json: async () => ({ ok: true, settings, backoff, availableTriggers: [{ id: 'substrateDiscovery', label: 'Something new for you', description: 'When a new item fits you', priority: 'low' }, { id: 'unknownKind', label: 'Mystery', description: '', priority: 'high' }], availableChannels: [{ id: 'push', label: 'Phone notifications', description: 'On your phone', requiresOptIn: true }] }) };
  });
  vi.stubGlobal('fetch', f);
});
afterEach(() => vi.unstubAllGlobals());

describe('InitiativeSettings', () => {
  it('saves exactly what was changed and says it saved', async () => {
    await open();
    expect(save().disabled).toBe(true);
    const [day, week] = screen.getAllByRole('slider');
    fireEvent.change(day, { target: { value: '1' } });
    fireEvent.change(week, { target: { value: '4' } });
    fireEvent.change(screen.getByDisplayValue('22:00'), { target: { value: '21:00' } });
    fireEvent.change(screen.getByDisplayValue('08:00'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle push' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Allow double text' }));
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText(/Quiet from 21:00 to 09:30/)).toBeTruthy();
    fireEvent.click(save());
    expect(await screen.findByText('Settings saved successfully')).toBeTruthy();
    expect(sent()).toEqual({ maxPerDay: 1, maxPerWeek: 4, quietStart: '21:00', quietEnd: '09:30', allowDoubleText: true, channels: { inApp: true, push: true, sms: false, email: false }, disabled: false });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('keeps your changes, unsaved, when saving fails', async () => {
    put = { status: 500, body: null };
    await open();
    fireEvent.change(screen.getAllByRole('slider')[0], { target: { value: '0' } });
    fireEvent.click(save());
    expect(await screen.findByText('HTTP 500')).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect((screen.getAllByRole('slider')[0] as HTMLInputElement).value).toBe('0');
    expect(screen.queryByText('Settings saved successfully')).toBeNull();
  });

  it('puts everything away when messages are turned off', async () => {
    await open();
    fireEvent.click(screen.getByRole('switch', { name: 'Enable initiatives' }));
    expect(screen.getByText('Initiatives Disabled')).toBeTruthy();
    expect(screen.queryByText('Quiet Hours')).toBeNull();
    fireEvent.click(save());
    await screen.findByText('Settings saved successfully');
    expect(sent().disabled).toBe(true);
  });

  it('shows how far it has backed off, in plain times', async () => {
    await open();
    expect(screen.getByText('3h ago')).toBeTruthy();
    expect(screen.getByText('in 2d')).toBeTruthy();
    expect(screen.getByText('(requires opt-in)')).toBeTruthy();
  });

  it('shows an example without the scoring system\'s inside name', async () => {
    await open();
    expect(screen.queryByText('Something new for you')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Trigger Previews/ }));
    expect(screen.getByText('Something new for you')).toBeTruthy();
    expect(screen.getByText(/It scored 85 for quality/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/CRETI/);
    expect(screen.queryByText('Mystery')).toBeNull();
  });

  it('offers another go when it can\'t load', async () => {
    f.mockResolvedValueOnce({ ok: false, status: 503 });
    render(<InitiativeSettings />);
    expect(await screen.findByText('HTTP 503')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('Conversational Initiative')).toBeTruthy();
  });
});

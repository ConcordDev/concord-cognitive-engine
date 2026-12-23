import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import DevicesSection from '@/components/concord-local/DevicesSection';

type Route = { ok?: boolean; status?: number; body: unknown };

/** Mock fetch routed by "METHOD path"; records every call. */
function mockFetch(routes: Record<string, Route>) {
  const calls: Array<[string, string]> = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push([method, url]);
    const route = routes[`${method} ${url}`] ?? routes[method];
    if (!route) throw new Error(`unmocked ${method} ${url}`);
    return {
      ok: route.ok ?? true,
      status: route.status ?? 200,
      json: async () => route.body,
    } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

const deviceBody = {
  devices: [
    {
      id: 'dev1',
      name: 'studio-mac',
      platform: 'darwin',
      lastSeen: Date.now() - 30_000,
      paused: false,
      revoked: false,
      grants: [
        { id: 'g1', name: 'concord-repo', mode: 'read+write', exec: true },
        { id: 'g2', name: 'notes', mode: 'read+propose', exec: false },
      ],
    },
    {
      id: 'dev2',
      name: 'old-laptop',
      platform: 'win32',
      lastSeen: Date.now() - 3 * 3_600_000,
      paused: true,
      revoked: false,
      grants: [],
    },
  ],
};

describe('DevicesSection (Tier 2)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('explains Tier 2 vs Tier 1 honestly and shows the empty state', async () => {
    const { fetchFn } = mockFetch({ 'GET /api/local/devices': { body: { devices: [] } } });
    render(<DevicesSection fetchFn={fetchFn} />);
    expect(screen.getByText(/Loading devices/)).toBeTruthy();
    expect(await screen.findByText(/No devices paired yet/)).toBeTruthy();
    expect(screen.getByText(/Browser folder grant \(above\)/)).toBeTruthy();
    expect(screen.getByText(/survives browser close/)).toBeTruthy();
    expect(screen.getByText(/nothing outside a granted folder is visible/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pair a device' })).toBeTruthy();
  });

  it('device cards: status, platform, last seen, grant mode + exec badges', async () => {
    const { fetchFn } = mockFetch({ 'GET /api/local/devices': { body: deviceBody } });
    render(<DevicesSection fetchFn={fetchFn} />);
    expect(await screen.findByText('studio-mac')).toBeTruthy();
    expect(screen.getByText('Online')).toBeTruthy();
    expect(screen.getByText(/macOS · last seen just now/)).toBeTruthy();
    expect(screen.getByText('concord-repo')).toBeTruthy();
    expect(screen.getByText('Read and apply changes I approve')).toBeTruthy();
    expect(screen.getByText('can run approved commands')).toBeTruthy();
    expect(screen.getByText('no commands')).toBeTruthy();
    expect(screen.getByText('Paused on device')).toBeTruthy();
    expect(screen.getByText(/Windows · last seen 3 h ago/)).toBeTruthy();
    expect(screen.getByText(/No workspace folders granted/)).toBeTruthy();
  });

  it('pair flow: code, countdown, exact daemon command, expiry offers a new code', async () => {
    const expiresAt = Date.now() + 5 * 60_000;
    const { fetchFn, calls } = mockFetch({
      'GET /api/local/devices': { body: { devices: [] } },
      'POST /api/local/pair/start': { body: { code: 'ABC-123', expiresAt } },
    });
    render(<DevicesSection fetchFn={fetchFn} />);
    await screen.findByText(/No devices paired yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Pair a device' }));
    expect(await screen.findByLabelText('Pairing code')).toBeTruthy();
    expect(screen.getByText('ABC-123')).toBeTruthy();
    expect(screen.getByText(/Expires in/)).toBeTruthy();
    expect(screen.getByText(/5:00|4:59/)).toBeTruthy();
    expect(
      screen.getByText((content) =>
        content.includes(
          `node tools/concord-local/bin/concord-local.mjs pair ABC-123 --server ${window.location.origin}`,
        ),
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Treat the code like a password/)).toBeTruthy();
    expect(calls).toContainEqual(['POST', '/api/local/pair/start']);
  });

  it('expired code is labelled expired, not shown as live', async () => {
    const { fetchFn } = mockFetch({
      'GET /api/local/devices': { body: { devices: [] } },
      'POST /api/local/pair/start': { body: { code: 'OLD-1', expiresAt: Date.now() - 1000 } },
    });
    render(<DevicesSection fetchFn={fetchFn} />);
    await screen.findByText(/No devices paired yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Pair a device' }));
    expect(await screen.findByText(/This code has expired/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Get a new code' })).toBeTruthy();
  });

  it('revoke needs inline confirmation, then DELETEs and marks the card revoked', async () => {
    const { fetchFn, calls } = mockFetch({
      'GET /api/local/devices': { body: deviceBody },
      'DELETE /api/local/devices/dev1': { body: {} },
    });
    render(<DevicesSection fetchFn={fetchFn} />);
    await screen.findByText('studio-mac');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke device studio-mac' }));
    expect(screen.getByText(/immediately lose access/)).toBeTruthy();
    expect(calls.some(([m]) => m === 'DELETE')).toBe(false);
    // Backing out keeps the device.
    fireEvent.click(screen.getByRole('button', { name: 'Keep device' }));
    expect(screen.queryByText(/immediately lose access/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke device studio-mac' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, revoke this device' }));
    await waitFor(() => expect(screen.getByText('Revoked')).toBeTruthy());
    expect(calls).toContainEqual(['DELETE', '/api/local/devices/dev1']);
    expect(screen.getByText(/pair it again if you want it back/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke device studio-mac' })).toBeNull();
  });

  it('load failure shows the error with a retry that recovers', async () => {
    let attempt = 0;
    const fetchFn = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('down');
      return { ok: true, status: 200, json: async () => ({ devices: [] }) } as Response;
    }) as unknown as typeof fetch;
    render(<DevicesSection fetchFn={fetchFn} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Could not reach Concord/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No devices paired yet/)).toBeTruthy();
  });

  it('root-changed warning: unverified-path label, confirm step before re-confirm POST', async () => {
    const changedDevice = {
      devices: [
        {
          ...deviceBody.devices[0],
          rootChanged: true,
          rootPolicyDenied: false,
          rootChecks: [
            {
              workspaceId: 'g1',
              rootChanged: true,
              pendingRootPath: '/Users/x/moved/concord-repo',
              rootPath: '/Users/x/concord-repo',
              pathVerified: false,
              policyViolation: null,
              lastStatus: 'root_changed',
            },
          ],
        },
      ],
    };
    const reconfirmed = {
      device: { ...changedDevice.devices[0], rootChanged: false, rootChecks: [] },
    };
    const bodies: string[] = [];
    const { fetchFn, calls } = mockFetch({
      'GET /api/local/devices': { body: changedDevice },
      'POST /api/local/devices/dev1/root-reconfirm': { body: reconfirmed },
      'POST /api/local/devices/dev1/challenge': { body: { device: changedDevice.devices[0] } },
    });
    const recording = (async (url: string, init: RequestInit = {}) => {
      if (init.body) bodies.push(String(init.body));
      return (fetchFn as unknown as (u: string, i: RequestInit) => Promise<Response>)(url, init);
    }) as unknown as typeof fetch;
    render(<DevicesSection fetchFn={recording} />);
    expect(await screen.findByText(/Workspace root changed on this device/)).toBeTruthy();
    expect(screen.getByText(/Tool calls to this device are blocked/)).toBeTruthy();
    expect(screen.getAllByText(/unverified-path/).length).toBeGreaterThan(0);
    expect(screen.getByText(/moved\/concord-repo/)).toBeTruthy();
    // No POST until the inline confirm is accepted.
    fireEvent.click(screen.getByRole('button', { name: /Re-confirm new root for concord-repo/ }));
    expect(screen.getByText(/Only do this if you moved it yourself/)).toBeTruthy();
    expect(calls.some(([m, u]) => m === 'POST' && u.includes('root-reconfirm'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, re-confirm new root' }));
    await waitFor(() =>
      expect(screen.queryByText(/Workspace root changed on this device/)).toBeNull(),
    );
    expect(calls).toContainEqual(['POST', '/api/local/devices/dev1/root-reconfirm']);
    expect(bodies.some((b) => b.includes('"confirm":true') && b.includes('"workspaceId":"g1"'))).toBe(true);
    expect(screen.getByText(/re-confirmed/)).toBeTruthy();
    // Spot-check button hits the challenge route.
    fireEvent.click(screen.getByRole('button', { name: /Run root spot-check on studio-mac/ }));
    await waitFor(() =>
      expect(calls).toContainEqual(['POST', '/api/local/devices/dev1/challenge']),
    );
  });

  it('pair failure surfaces the server message and keeps the list', async () => {
    const { fetchFn } = mockFetch({
      'GET /api/local/devices': { body: deviceBody },
      'POST /api/local/pair/start': {
        ok: false,
        status: 403,
        body: { error: 'Pairing is disabled for this account.' },
      },
    });
    render(<DevicesSection fetchFn={fetchFn} />);
    await screen.findByText('studio-mac');
    fireEvent.click(screen.getByRole('button', { name: 'Pair a device' }));
    expect(await screen.findByText(/Pairing is disabled/)).toBeTruthy();
    expect(screen.getByText('studio-mac')).toBeTruthy();
  });
});

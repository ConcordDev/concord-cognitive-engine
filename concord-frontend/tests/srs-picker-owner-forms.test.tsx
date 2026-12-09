/**
 * FIX-srs-004 client leg — the "+ Add to review" picker filters its rows
 * client-side as well as server-side.
 *
 * The picker fetches once (GET /api/dtus/paginated?scope=mine) and the All /
 * My Creations / Purchased tabs filter that one list client-side. The server
 * leg (Step 12) repairs the endpoint's owner comparison, but the picker then
 * applies two more owner comparisons of its own — the owned filter and the
 * 'My Creations' tab filter — against the single session id. dtu.create
 * stamps ownerId from actor.userId (the username "Tester") while the session
 * id is the UUID, so "Tester" === UUID is false for every row and the picker
 * stays empty even after the server returns the rows. This pins that the
 * picker accepts either id form (id or username), mirroring the server's
 * viewerIdFormsFromCtx fix.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { DTUPickerModal } from '@/components/dtu/DTUPickerModal';
import type { DTU } from '@/lib/api/generated-types';

const TESTER_ID = '0a6c582d-5029-4372-b249-530a9675509c';
const TESTER_NAME = 'Tester';

const authState = vi.hoisted(() => ({
  user: {
    id: '0a6c582d-5029-4372-b249-530a9675509c',
    username: 'Tester',
    email: 't@gmail.con',
    role: 'member',
    scopes: ['read', 'write'],
  },
}));

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.user,
    isLoading: false,
    isAuthenticated: true,
    logout: async () => {},
    refresh: async () => {},
  }),
}));

vi.mock('@/lib/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/client')>('@/lib/api/client');
  return {
    isForbidden: actual.isForbidden,
    api: {
      get: (...args: unknown[]) => apiGet(...args),
      post: vi.fn(async () => ({ data: { ok: true } })),
    },
  };
});

vi.mock('@/hooks/useLensDTUs', () => ({
  useLensDTUs: () => ({ contextDTUs: [], isLoading: false }),
}));

function row(overrides: Record<string, unknown>): DTU {
  return {
    id: 'dtu_row',
    title: 'Row',
    domain: 'knowledge',
    tier: 'regular',
    timestamp: '2026-12-08T02:57:30.977Z',
    tags: [],
    ownerId: TESTER_NAME,
    meta: {},
    ...overrides,
  } as unknown as DTU;
}

const OWN_USERNAME = () =>
  row({ id: 'dtu_own_username', title: 'B7 srs probe note', ownerId: TESTER_NAME });
const OWN_UUID = () =>
  row({ id: 'dtu_own_uuid', title: 'UUID stamped note', ownerId: TESTER_ID });
const OTHER_USER = () =>
  row({ id: 'dtu_other', title: "SomeoneElse's note", ownerId: 'SomeoneElse' });
const PURCHASED = () =>
  row({
    id: 'dtu_purchased',
    title: 'Purchased note',
    ownerId: TESTER_NAME,
    meta: { purchasedFrom: 'marketplace' },
  });

function renderPicker(rows: DTU[]) {
  apiGet.mockResolvedValue({ data: { dtus: rows } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DTUPickerModal
        scope="mine"
        lens="srs"
        title="Add to review"
        onClose={() => {}}
        onSelect={() => {}}
      />
    </QueryClientProvider>
  );
}

describe('FIX-srs-004 picker owner forms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("lists the viewer's DTUs stamped under either id form", async () => {
    renderPicker([OWN_USERNAME(), OWN_UUID(), OTHER_USER()]);
    await screen.findByText('B7 srs probe note');
    expect(screen.getByText('UUID stamped note')).toBeInTheDocument();
    expect(screen.queryByText("SomeoneElse's note")).not.toBeInTheDocument();
  });

  it("'My Creations' tab shows username-stamped rows", async () => {
    renderPicker([OWN_USERNAME(), OWN_UUID()]);
    await screen.findByText('B7 srs probe note');
    fireEvent.click(screen.getByText('My Creations'));
    expect(screen.getByText('B7 srs probe note')).toBeInTheDocument();
    expect(screen.getByText('UUID stamped note')).toBeInTheDocument();
  });

  it("another user's DTU stays hidden", async () => {
    renderPicker([OWN_UUID(), OTHER_USER()]);
    await screen.findByText('UUID stamped note');
    expect(screen.queryByText("SomeoneElse's note")).not.toBeInTheDocument();
  });

  it("'Purchased' tab filters by purchase", async () => {
    renderPicker([OWN_USERNAME(), PURCHASED()]);
    await screen.findByText('B7 srs probe note');
    fireEvent.click(screen.getByText('Purchased'));
    expect(screen.getByText('Purchased note')).toBeInTheDocument();
    expect(screen.queryByText('B7 srs probe note')).not.toBeInTheDocument();
  });
});

// commonsense-batch1-repairs.test.tsx — Pair 2 Batch 1, Commonsense (B11).
//
// F6 — the lens chrome carries the standard ↓.dtu control, holding
// the thread as its payload (the family's most DTU-shaped content
// had no dedicated control anywhere).
// F7 (remainder) — the selected entry carries its own Publish
// control: the platform publisher scoped to the entry (its question
// as the title, its finding — and boundary — as the text). The
// toolbar's sheet stays lens-level; the item's control is the
// entry's publish path, per the publisher's own doctrine.
// Ask-mode exit — ask mode (and the finding/exception modes) carry
// a Cancel control, and Escape returns to the thread; submit or
// reload are no longer the only ways out.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun, dtuProps, pubProps } = vi.hoisted(() => ({
  lensRun: vi.fn(),
  dtuProps: { current: null as Record<string, unknown> | null },
  pubProps: { current: null as Record<string, unknown> | null },
}));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));
vi.mock('@/components/lens/DTUExportButton', () => ({
  DTUExportButton: (props: Record<string, unknown>) => {
    dtuProps.current = props;
    return React.createElement('button', { type: 'button', 'data-testid': 'dtu-export' }, '↓ .dtu');
  },
}));
vi.mock('@/components/lens/ContentPublisher', () => ({
  ContentPublisher: (props: Record<string, unknown>) => {
    pubProps.current = props;
    return React.createElement('button', { type: 'button', 'data-testid': 'entry-publish' }, 'Share');
  },
}));

import CommonsenseLensPage from '@/app/lenses/commonsense/page';

const CHECKS = [
  { id: 'ck_1', question: 'You put a glass of water in the freezer overnight. What happens to the water?', finding: 'The water freezes into ice and expands.', exception: 'Unless the freezer is broken.' },
  { id: 'ck_2', question: 'Can a penguin fly if it really wants to?', finding: '', exception: null },
];

function ok(result: unknown) {
  return { data: { ok: true, result, error: null } };
}

beforeEach(() => {
  lensRun.mockReset();
  dtuProps.current = null;
  pubProps.current = null;
  lensRun.mockImplementation(async (_domain: string, name: string, input: Record<string, unknown> = {}) => {
    if (name === 'check-list') return ok({ checks: CHECKS.map((c) => ({ id: c.id, question: c.question })), count: CHECKS.length });
    if (name === 'check-detail') {
      const row = CHECKS.find((c) => c.id === input.id);
      if (!row) return { data: { ok: false, result: null, error: 'check_not_found' } };
      return ok({ check: { id: row.id, question: row.question, finding: row.finding, exception: row.exception } });
    }
    return { data: { ok: false, result: null, error: `unexpected ${name}` } };
  });
});

describe('F6 — the chrome carries the .dtu control', () => {
  it('renders ↓.dtu for the commonsense domain holding the loaded thread', async () => {
    render(<CommonsenseLensPage />);
    expect(await screen.findByTestId('dtu-export')).toBeTruthy();
    expect(dtuProps.current?.domain).toBe('commonsense');
    const payload = dtuProps.current?.data as { checks?: unknown[] };
    expect(Array.isArray(payload?.checks)).toBe(true);
    expect(payload.checks?.length).toBe(2);
  });
});

describe('F7 — the entry carries its own Publish control', () => {
  it('the publisher is scoped to the selected entry', async () => {
    render(<CommonsenseLensPage />);
    expect(await screen.findByTestId('entry-publish')).toBeTruthy();
    expect(pubProps.current?.domain).toBe('commonsense');
    expect(pubProps.current?.title).toBe(CHECKS[0].question);
    expect(String(pubProps.current?.description)).toContain('freezes into ice');
    expect(String(pubProps.current?.description)).toContain('Unless the freezer is broken.');
  });
});

describe('Ask-mode exit', () => {
  it('ask mode offers Cancel, and Cancel returns to the thread', async () => {
    render(<CommonsenseLensPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask' }));
    expect(await screen.findByTestId('cs-question')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByTestId('cs-thread')).toBeTruthy();
    expect(screen.queryByTestId('cs-question')).toBeNull();
  });

  it('Escape exits ask mode', async () => {
    render(<CommonsenseLensPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask' }));
    expect(await screen.findByTestId('cs-question')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByTestId('cs-thread')).toBeTruthy();
    expect(screen.queryByTestId('cs-question')).toBeNull();
  });
});

/**
 * FIX-attention-002 completion (CB-1451) — the planner Task name speaks
 * its TITLE bound.
 *
 * The sweep fix validated the name server-side (checkTitle refuses over
 * 200 with a named message), but the field carried maxLength={200}, so
 * a 250-char name truncated SILENTLY in the field and the refusal never
 * fired — the CB-1451 hand-walk found the field holding exactly 200
 * chars with no message and Add enabled. The completion derives the
 * over-limit state per render: the field holds what was typed, a note
 * at the field names the bound, and Add is blocked while invalid (the
 * handler check and the server refusal stand behind it).
 *
 * Pristine control: on the pre-completion FocusToolkit the over-limit
 * legs fail — the field caps the value at 200 and no note renders.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

import registerAttentionActions from '../../server/domains/attention.js';

const serverActions: Record<string, (ctx: unknown, artifact: unknown, params: never) => unknown> = {};
registerAttentionActions((domain: string, name: string, fn: never) => {
  serverActions[`${domain}.${name}`] = fn as never;
});
const CTX = { userId: 'walker', actor: { userId: 'walker' } };
function serverCall(name: string, input: Record<string, unknown>) {
  const fn = serverActions[`attention.${name}`];
  if (!fn) return { ok: false, result: null, error: `no action attention.${name}` };
  const out = fn(CTX, { data: input }, input as never) as { ok: boolean; result?: unknown; error?: string };
  return { ok: out.ok, result: out.result ?? null, error: out.error ?? null };
}

const lensRun = vi.fn(async (domain: string, action: string, input: Record<string, unknown>) => {
  return { data: serverCall(action, input) };
});
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRun(...(a as [string, string, Record<string, unknown>])),
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { FocusToolkit } from '@/components/attention/FocusToolkit';

async function until(pred: () => boolean, ms = 4000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('until: timed out');
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
}

beforeEach(() => {
  lensRun.mockClear();
  (globalThis as Record<string, unknown>)._concordSTATE = {};
});

describe('planner task name note (FIX-attention-002 completion)', () => {
  it('a 250-char name is held whole, noted at the field, and Add is blocked', async () => {
    render(<FocusToolkit />);
    const input = await screen.findByPlaceholderText('Task name') as HTMLInputElement;
    await until(() => !!input);

    fireEvent.change(input, { target: { value: 'x'.repeat(250) } });
    expect(input.value.length).toBe(250);
    expect(screen.getByRole('note').textContent).toContain('Task name must be at most 200 characters.');
    expect((screen.getByRole('button', { name: /Add/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a 200-char name shows no note and Add is enabled', async () => {
    render(<FocusToolkit />);
    const input = await screen.findByPlaceholderText('Task name') as HTMLInputElement;
    await until(() => !!input);

    fireEvent.change(input, { target: { value: 'x'.repeat(200) } });
    expect(screen.queryByRole('note')).toBeNull();
    expect((screen.getByRole('button', { name: /Add/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the server refusal stands behind the field (plannerAddTask over 200 refuses by name)', () => {
    const fn = serverActions['attention.plannerAddTask'];
    const raw = fn(CTX, { data: {} }, { date: '2026-11-29', name: 'x'.repeat(250), startMinute: 540, durationMinutes: 60 } as never) as { ok: boolean };
    expect(raw.ok).toBe(false);
    expect(JSON.stringify(raw)).toContain('200');
  });
});

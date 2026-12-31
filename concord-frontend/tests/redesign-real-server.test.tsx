/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * Creator, Nonprofit and Government driven against their real server code
 * (server/domains/*.js): every room is filled in and every button pressed, so
 * a wrong field name or a missing action fails here. A refusal has to be shown
 * in words, and nothing may crash.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { plausible } from './helpers/recorded-answers';

type Reply = { ok?: boolean; error?: string; message?: string };
type Handler = (ctx: unknown, artifact: unknown, params: Record<string, unknown>) => Reply | Promise<Reply>;
const need = createRequire(import.meta.url);
const actions = new Map<string, Handler>();
const h = vi.hoisted(() => ({ run: null as unknown as (...a: unknown[]) => Promise<unknown> }));
vi.mock('@/lib/api/client', async (orig) => ({
  ...(await orig<object>()),
  lensRun: (...a: unknown[]) => h.run(...a),
  apiHelpers: { lens: { runDomain: (d: string, a: string, { input }: { input: unknown }) => h.run(d, a, input) } },
  api: {
    get: async () => ({ data: { ok: false } }),
    post: (url: string, body: { domain: string }) => (url.startsWith('/api/lens/run') ? h.run(body) : Promise.resolve({ data: { ok: false } })),
  },
}));
vi.mock('@/components/creator/CreatorProvider', () => ({
  useCreator: () => ({ me: null, drift: [], profile: null, listings: [], withdrawal: null, studioDash: null, studioGoal: null, dashboardLoading: false, refreshAll() {}, refreshDashboard() {}, refreshListings() {}, refreshWithdrawal() {}, refreshStudio() {} }),
}));

import CreatorStudio from '@/components/creator/CreatorStudio';
import GivingTree from '@/components/nonprofit/GivingTree';
import { NonprofitActionPanel } from '@/components/nonprofit/NonprofitActionPanel';
import { TownClerkVault } from '@/components/government/TownClerkVault';
import { PipingProvider } from '@/components/panel-polish';

const calls: { action: string; ok: boolean; error: string }[] = [];
const unknown: string[] = [];
for (const d of ['creator', 'nonprofit', 'government']) {
  const mod = need(`../../server/domains/${d}.js`) as { default: (r: (domain: string, name: string, fn: Handler) => void) => void };
  mod.default((domain, name, fn) => { actions.set(`${domain}.${name}`, fn); });
}

beforeEach(() => {
  calls.length = 0; unknown.length = 0;
  (globalThis as Record<string, unknown>)._concordSTATE = {};
  vi.stubGlobal('fetch', async () => { throw new Error('offline in tests'); });
  vi.stubGlobal('confirm', () => true); vi.stubGlobal('alert', () => {}); vi.stubGlobal('open', () => null);
  URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
  h.run = async (...a) => {
    const spec = typeof a[0] === 'object' ? a[0] as { domain: string; action?: string; name?: string; input?: Record<string, unknown> } : { domain: a[0] as string, action: a[1] as string, input: a[2] as Record<string, unknown> };
    const name = `${spec.domain}.${spec.action ?? spec.name}`;
    const fn = actions.get(name);
    if (!fn) { unknown.push(name); return { data: { ok: false, error: `no action ${name}` } }; }
    const input = JSON.parse(JSON.stringify(spec.input ?? {}));
    const r = await fn({ actor: { userId: 'person-1' }, userId: 'person-1' }, { data: input, meta: {} }, input);
    calls.push({ action: String(spec.action ?? spec.name), ok: r?.ok !== false, error: r?.message || r?.error || '' });
    return { data: JSON.parse(JSON.stringify(r)) };
  };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => { setTimeout(r, 0); }); });
const label = (b: Element) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const ENDS = /delete|remove|cancel|deny|clear|close|archive|refund/i;

async function fill(fields: [RegExp, string][]) {
  for (const f of Array.from(document.querySelectorAll<HTMLInputElement>('input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea'))) {
    if (f.disabled || f.value) continue;
    const own = `${f.getAttribute('aria-label') || ''} ${f.placeholder} ${f.closest('label')?.textContent || ''} ${f.id}`;
    if (/search|filter/i.test(own)) continue;
    const value = fields.find(([re]) => re.test(own))?.[1] ?? plausible(f);
    await act(async () => { fireEvent.change(f, { target: { value } }); });
  }
  for (const s of Array.from(document.querySelectorAll('select'))) {
    const first = s.value ? null : Array.from(s.options).find((o) => o.value);
    if (first) await act(async () => { fireEvent.change(s, { target: { value: first.value } }); });
  }
}

/** Work through one room: fill in what is empty, press each control once, endings last. */
async function work(rooms: string[], fields: [RegExp, string][]) {
  const pressed = new Set<string>();
  for (let n = 0; n < 60; n++) {
    await fill(fields);
    const all = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.disabled && !b.closest('nav') && !rooms.includes(label(b)) && !pressed.has(label(b)));
    const next = all.find((b) => !ENDS.test(label(b))) ?? all[0];
    if (!next) break;
    pressed.add(label(next));
    await act(async () => { fireEvent.click(next); });
    await settle();
    // Some buttons ask first, in place.
    const ask = document.querySelector('[role="alertdialog"] button');
    if (ask) { await act(async () => { fireEvent.click(ask); }); await settle(); }
  }
}

async function everyRoom(ui: React.ReactElement, navName: string, skipRoom: RegExp, fields: [RegExp, string][]) {
  render(ui);
  const nav = await screen.findByRole('navigation', { name: navName });
  const rooms = Array.from(nav.querySelectorAll('button')).map(label);
  for (const room of rooms.filter((r) => !skipRoom.test(r))) {
    const go = () => Array.from(screen.getByRole('navigation', { name: navName }).querySelectorAll('button')).find((b) => label(b) === room)!;
    await act(async () => { fireEvent.click(go()); });
    await settle();
    expect(go()).toHaveAttribute('aria-current', 'page');
    await work(rooms, fields);
  }
  // Whatever the server turned down, it said why.
  for (const c of calls.filter((x) => !x.ok)) expect(c.error, c.action).toMatch(/\w+ \w+/);
  expect(unknown).toEqual([]);
}

const did = () => new Set(calls.filter((c) => c.ok).map((c) => c.action));

describe('redesigned screens against their real server code', () => {
  it('Creator', async () => {
    await everyRoom(<CreatorStudio />, 'Creator rooms', /Listings|Royalties|Workroom/, [[/currency/i, 'USD'], [/link|website/i, 'https://example.org/mara'], [/amount|price|count|followers/i, '40'], [/date/i, '2026-06-10']]);
    expect([...did()]).toEqual(expect.arrayContaining(['content-add', 'content-advance', 'studio-revenue-add', 'studio-comment-reply', 'platform-add', 'audience-log', 'membership-tier-add', 'payout-record', 'studio-export', 'studio-media-kit']));
  }, 60_000);
  it('Nonprofit', async () => {
    await everyRoom(<GivingTree />, 'Nonprofit rooms', /Office/, [[/email/i, 'ana@example.org'], [/hours/i, '3'], [/amount|goal/i, '40'], [/date|deadline|due/i, '2027-06-10'], [/start/i, '09:00'], [/\bend/i, '12:00'], [/year/i, '2026']]);
    expect([...did()]).toEqual(expect.arrayContaining(['donor-create', 'donor-gift-log', 'pledge-create', 'receipt-generate', 'receipt-annual', 'donation-page-create', 'givingtree-grant-create', 'volunteer-signup', 'shift-log-hours']));
  }, 60_000);
  it('Government', async () => {
    await everyRoom(<TownClerkVault />, 'Vault rooms', /Back Office/, [[/email|contact/i, 'lee@example.org'], [/state/i, 'NY'], [/lat/i, '41.7'], [/lon|lng/i, '-73.9'], [/fee|fine|amount/i, '25'], [/date|when/i, '2027-06-10']]);
    expect([...did()]).toEqual(expect.arrayContaining(['service-requests-create', 'permits-apply', 'permits-approve', 'permits-issue', 'inspections-schedule', 'fines-create', 'foia-create', 'documents-sign', 'departments-add', 'routing-rules-set', 'advocacy-record', 'vault-export']));
  }, 60_000);
  it('Nonprofit quick checks', async () => {
    render(<PipingProvider><NonprofitActionPanel /></PipingProvider>);
    await settle();
    await work([], [[/deadline/i, '2027-06-10'], [/amount|goal|raised|target|actual/i, '40']]);
    expect([...did()]).toEqual(expect.arrayContaining(['campaignProgress', 'grantReporting', 'impact-report']));
  }, 60_000);
});

// Drives a redesigned screen against its real server code (server/domains/*.js):
// every room is filled in and every button pressed, so a wrong field name, a
// missing action, a crash or a bare error code fails. The screen keeps its real
// API client; only the network end is replaced, and it reads a request and
// shapes an answer with the server's own functions. Not a test file.
import React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MotionGlobalConfig } from 'framer-motion';
import { KeyboardProvider } from '@/lib/keyboard';
import { api } from '@/lib/api/client';
import { plausible } from './recorded-answers';

// Rooms fade into each other; without this the last room is still on screen.
MotionGlobalConfig.skipAnimations = true;

export type Fields = [RegExp, string][];
type Body = Record<string, unknown>;
type Reply = Body & { ok?: boolean; error?: string; message?: string };
type Handler = (ctx: unknown, artifact: unknown, params: Body) => Reply | Promise<Reply>;
type Register = (domain: string, name: string, fn: Handler) => void;

const need = createRequire(import.meta.url);
const SERVER = '../../../server';
const load = <T,>(file: string) => (need('./native-import.cjs') as (f: string) => Promise<T>)(need.resolve(`${SERVER}/${file}`));
const { lensRunParams } = await load<{ lensRunParams: (b: Body) => { domain: string; action: string; rest: Body } }>('lib/lens-input-normalize.js');
const { shapeLensRunHttp } = await load<{ shapeLensRunHttp: (r: Reply) => { status: number; body: Reply } }>('lib/lens-run-http.js');
const { invokeLensHandler } = await load<{ invokeLensHandler: (fn: Handler, ctx: object, artifact: object, input: Body) => Promise<Reply> }>('lib/lens-action-dispatch.js');
const { dirname, join } = need('node:path') as typeof import('node:path');
const domains = dirname(need.resolve(`${SERVER}/domains/education.js`));
const elsewhere = [join(domains, '../server.js'), ...readdirSync(domains).filter((f) => f.endsWith('.js')).map((f) => join(domains, f))].map((f) => readFileSync(f, 'utf8')).join('\n');

const actions = new Map<string, Handler>();
export const calls: { action: string; ok: boolean; error: string; input: Body }[] = [];
const missing = new Set<string>(), crashes = new Set<string>();
let canned: Record<string, unknown> = {};

/** Load the server's own files, by name, as the server does. */
export async function loadServer(...files: string[]) {
  for (const f of files) (await load<{ default: (r: Register) => void }>(`domains/${f}.js`)).default((d, n, fn) => { actions.set(`${d}.${n}`, fn); });
}

/** One POST /api/lens/run, answered by the real action. */
export async function run(body: Body, who = 'person-1'): Promise<{ status: number; data: Reply }> {
  const { domain, action, rest } = lensRunParams(body), name = `${domain}.${action}`;
  if (name in canned) return { status: 200, data: { ok: true, result: canned[name] } };
  const fn = actions.get(name);
  if (!fn) {
    // Actions that need the whole server aren't run here, but the server must have them.
    if (!new RegExp(`register\\(\\s*["']${domain}["']\\s*,\\s*["']${action}["']`).test(elsewhere)) missing.add(name);
    return { status: 422, data: { ok: false, error: 'That part of Concord is resting right now.' } };
  }
  const out = shapeLensRunHttp(await invokeLensHandler(fn, { actor: { userId: who }, userId: who }, { id: null, domain, type: 'domain_action', data: rest, meta: {} }, rest));
  const no = out.body.ok === false;
  calls.push({ action, ok: !no, error: no ? String(out.body.message || out.body.error || '') : '', input: rest });
  return { status: out.status, data: structuredClone(out.body) };
}

// Plain saved records (/api/lens/:domain), kept in memory.
type Item = { id: string; type: string; title: string; data: Body; meta: Body; createdAt: string; updatedAt: string };
const saved = new Map<string, Item[]>();
function records(method: string, url: string, body: Partial<Item>) {
  const m = /^\/api\/lens\/([a-z-]+)(?:\/([\w-]+))?(?:\?(.*))?$/.exec(url);
  if (!m) return null;
  const list = saved.get(m[1]) ?? [], item = list.find((x) => x.id === m[2]), at = '2026-06-15T16:00:00Z';
  if (method === 'get' && !m[2]) {
    const artifacts = list.filter((x) => x.type === new URLSearchParams(m[3]).get('type'));
    return { ok: true, artifacts, total: artifacts.length };
  }
  if (method === 'post' && !m[2]) {
    const made = { id: `rec-${calls.length}-${list.length + 1}`, type: '', title: '', data: {}, meta: {}, createdAt: at, updatedAt: at, ...body };
    saved.set(m[1], [...list, made]);
    return { ok: true, artifact: made };
  }
  if (item && method === 'put') { Object.assign(item, body, { data: { ...item.data, ...body.data } }); return { ok: true, artifact: item }; }
  if (item && method === 'delete') { saved.set(m[1], list.filter((x) => x !== item)); return { ok: true }; }
  return null;
}

async function answer(method: string, url: string, body: Body): Promise<{ status: number; data: unknown }> {
  if (url.startsWith('/api/lens/run')) return run(body);
  const key = url.split('?')[0];
  if (key in canned) return { status: 200, data: canned[key] };
  const rec = records(method, url, body);
  return rec ? { status: 200, data: rec } : { status: 404, data: { ok: false, error: 'Nothing here.' } };
}

const onError = (e: ErrorEvent) => { crashes.add(String(e.error?.message ?? e.message)); };
const realError = console.error;

beforeEach(() => {
  calls.length = 0; missing.clear(); crashes.clear(); saved.clear(); rawCodes.clear(); trail.length = 0;
  canned = { '/api/auth/me': { ok: true, id: 'person-1', user: { id: 'person-1', username: 'mara', email: 'mara@example.org', role: 'user' } } };
  localStorage.clear();
  (globalThis as Record<string, unknown>)._concordSTATE = {};
  vi.stubGlobal('fetch', async () => { throw new Error('offline in tests'); });
  vi.stubGlobal('confirm', () => true); vi.stubGlobal('alert', () => {}); vi.stubGlobal('open', () => null); vi.stubGlobal('prompt', () => 'Sample');
  URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
  window.addEventListener('error', onError);
  // A section that dies behind its own safety net still counts as a crash.
  console.error = (...a: unknown[]) => { if (/ErrorBoundary/.test(String(a[0]))) crashes.add(a.map(String).join(' ').slice(0, 200)); else realError(...a); };
  api.defaults.adapter = async (config) => {
    let body: Body = {};
    try { body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data ?? {}; } catch { /* not JSON */ }
    const a = await answer((config.method || 'get').toLowerCase(), String(config.url), body);
    const response = { data: a.data, status: a.status, statusText: '', headers: {}, config };
    if (a.status >= 400) throw new AxiosError(`Request failed with status code ${a.status}`, 'ERR_BAD_RESPONSE', config, null, response);
    return response;
  };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.removeEventListener('error', onError); console.error = realError; });

/** Fixed answers, by "domain.action" or path, where the real ones need the whole server. */
export const answerWith = (more: Record<string, unknown>) => { canned = { ...canned, ...more }; };

/** Bare codes such as not_found that reached the screen instead of words. */
const rawCodes = new Set<string>();
function lookForCodes() {
  const text = document.body.textContent || '';
  // The live server always has its database, so that one code is only seen here.
  for (const c of calls) if (c.error !== 'db_required' && /^[a-z]+(_[a-z]+)+$/.test(c.error) && text.includes(c.error)) rawCodes.add(`${c.action}: ${c.error}`);
}

/** Let answers land, and wait for a part that is still being opened. */
export const settle = () => act(async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => { setTimeout(r, 0); });
  for (let i = 0; i < 200 && Array.from(document.querySelectorAll('[role=status]')).some((s) => s.textContent === 'Opening…'); i++) await new Promise((r) => { setTimeout(r, 20); });
});
export const label = (b: Element) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const ENDS = /delete|remove|cancel|deny|clear|close|archive|refund|discard|erase|throw/i;
// Puts the whole screen behind a passcode.
const AWAY = /^hide now$/i;
const KEEP = /^(keep|never mind|not now|go back)/i;

const ticked = new WeakSet<Element>();
async function fill(fields: Fields) {
  for (const f of Array.from(document.querySelectorAll<HTMLInputElement>('input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=range]), textarea'))) {
    if (f.disabled || f.value) continue;
    const own = `${f.getAttribute('aria-label') || ''} ${f.placeholder} ${f.closest('label')?.textContent || ''} ${f.id} ${f.labels?.[0]?.textContent || ''}`;
    if (/search|filter/i.test(own)) continue;
    const value = fields.find(([re]) => re.test(own))?.[1] ?? plausible(f);
    await act(async () => { fireEvent.change(f, { target: { value } }); });
  }
  for (const c of Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox]:not(:checked):not(:disabled)'))) {
    if (ticked.has(c)) continue;
    ticked.add(c);
    await act(async () => { fireEvent.click(c); });
  }
  for (const s of Array.from(document.querySelectorAll('select'))) {
    const first = s.value ? null : Array.from(s.options).find((o) => o.value);
    if (first) await act(async () => { fireEvent.change(s, { target: { value: first.value } }); });
  }
}

export const trail: string[] = [];

/** Work through one room: fill in what is empty, press each control once, endings last. */
export async function work(rooms: string[], fields: Fields, back?: () => Promise<boolean>, most = 80) {
  // One label can sit on several forms, so press it on up to three different controls.
  const pressed = new Map<string, number>(), seen = new WeakSet<Element>();
  let returns = 0;
  for (let n = 0; n < most; n++) {
    await fill(fields);
    const all = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.disabled && !b.closest('nav') && !AWAY.test(label(b)) && !rooms.includes(label(b)) && !seen.has(b) && (pressed.get(label(b)) ?? 0) < 3);
    const next = all.find((b) => !ENDS.test(label(b)) && !KEEP.test(label(b))) ?? all.find((b) => !KEEP.test(label(b))) ?? all[0];
    // A shortcut can lead to another room: finish there, then come back for the rest.
    if (!next && returns++ < 3 && await back?.()) continue;
    if (!next) break;
    seen.add(next); pressed.set(label(next), (pressed.get(label(next)) ?? 0) + 1);
    trail.push(label(next).slice(0, 40));
    await act(async () => { fireEvent.click(next); });
    await settle();
    lookForCodes();
    // Some buttons ask first, in place.
    const ask = document.querySelector('[role="alertdialog"] button');
    if (ask) { await act(async () => { fireEvent.click(ask); }); await settle(); lookForCodes(); }
  }
}

export function show(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><KeyboardProvider>{ui}</KeyboardProvider></QueryClientProvider>);
}

export async function everyRoom(ui: React.ReactElement, navName: string, fields: Fields = [], skipRoom = /^$/) {
  show(ui);
  const nav = () => screen.getByRole('navigation', { name: navName });
  await screen.findByRole('navigation', { name: navName });
  await settle();
  const rooms = Array.from(nav().querySelectorAll('button')).map(label);
  expect(rooms.length).toBeGreaterThan(1);
  let opened = 0;
  // A room's label can carry a live count, so go by position.
  for (let i = 0; i < rooms.length; i++) {
    if (skipRoom.test(rooms[i])) continue;
    trail.push(`\n[${rooms[i]}]`);
    const go = () => nav().querySelectorAll('button')[i];
    const here = () => [go().getAttribute('aria-current'), go().getAttribute('aria-pressed'), go().getAttribute('aria-selected')].some((v) => v && v !== 'false');
    const enter = async () => {
      // An unsaved edit asks for a second press before the room is left.
      for (let n = 0; n < 2 && !here(); n++) await act(async () => { fireEvent.click(go()); });
      await act(async () => { await new Promise((r) => { setTimeout(r, 40); }); });
    };
    await enter();
    if (here()) opened++;
    await work(rooms, fields, async () => { if (here()) return false; await enter(); return true; });
  }
  expect(opened).toBeGreaterThan(1);
  sound();
}

/** Nothing asked for is missing, no bare code was shown, no section died. */
export function sound() {
  expect([...missing], 'actions the server does not have').toEqual([]);
  expect([...rawCodes], 'bare codes shown to a person').toEqual([]);
  expect([...crashes], 'sections that crashed').toEqual([]);
}

export const did = () => [...new Set(calls.filter((c) => c.ok).map((c) => c.action))];

/** Each of these was asked for and the server said yes. */
export const didAll = (...names: string[]) => expect(did()).toEqual(expect.arrayContaining(names));

/** The screen has gone quiet: a page that keeps reloading itself never does. */
export async function quiet() {
  await settle();
  const before = calls.length;
  await act(async () => { await new Promise((r) => { setTimeout(r, 150); }); });
  expect(calls.slice(before).map((c) => c.action), 'still asking').toEqual([]);
}

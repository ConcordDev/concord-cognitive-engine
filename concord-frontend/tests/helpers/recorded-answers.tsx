// Puts a real panel in front of real answers. Not a test file.
//
// The panel runs with its real API client; only the network end is replaced:
//   "recorded" replays what a real Concord server answered to exactly these
//              presses (tests/fixtures/recorded/<Panel>.json)
//   "refused"  every request is turned down, in words
//   "offline"  every request fails to leave
//
// Record again after a panel or its server action changes: start a server, then
//   RECORD_FROM=http://127.0.0.1:5050 RECORD_COOKIE='…' npx vitest run tests/recorded-panels
// Long lists are cut to their first five rows. Dates are held at HELD_NOW.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { vi } from 'vitest';
import { api } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';

export const HELD_NOW = new Date('2026-06-15T16:00:00Z');
export const REFUSAL = 'The server said no to this one';
const FROM = process.env.RECORD_FROM;
const fileFor = (name: string) => path.join(__dirname, '../fixtures/recorded', `${name}.json`);

export interface Sent { method: string; url: string; body: Record<string, unknown> }
interface Answer { status: number; data: unknown }
export type Mode = 'recorded' | 'refused' | 'offline';

const FILL: [RegExp, string][] = [
  [/vin/i, '1HGCM82633A004352'], [/\blat/i, '37.77'], [/\bl(ng|on)/i, '-122.42'], [/^s$/i, '37.7'], [/^w$/i, '-122.5'], [/^n$/i, '37.8'], [/^e$/i, '-122.4'],
  [/zip/i, '94103'], [/year/i, '2003'], [/make$/i, 'Honda'], [/model$/i, 'Accord'], [/obd/i, 'P0420'], [/body/i, 'Mars'], [/e-?mail/i, 'a@example.org'], [/url|link/i, 'https://example.org'],
  [/price|revenue|income|rent/i, '3000'], [/spend|cost|expense|\$/i, '120'], [/%|percent|rate/i, '5'],
];

/** What a person might type here: the placeholder's own example, or something of the right kind. */
export function plausible(el: HTMLInputElement | HTMLTextAreaElement): string {
  const label = [el.placeholder, el.getAttribute('aria-label'), el.closest('label')?.textContent].filter(Boolean).join(' ').trim();
  const type = el.getAttribute('type');
  if (type === 'date') return '2026-06-10';
  if (type === 'time') return '10:30';
  if (type === 'datetime-local') return '2026-06-10T10:30';
  const known = FILL.find(([re]) => re.test(label))?.[1];
  if (known && !(type === 'number' && !Number.isFinite(Number(known)))) return known;
  if (type === 'number' || el.inputMode === 'decimal' || el.inputMode === 'numeric') return '5';
  if (el.tagName === 'TEXTAREA' && el.placeholder.includes('\n')) return el.placeholder;
  return label.match(/e\.g\.,? ([^)…]+)/)?.[1]?.trim() || 'Sample';
}

const short = (v: unknown): unknown => Array.isArray(v) ? v.slice(0, 5).map(short)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)])) : v;

function network(name: string, mode: Mode, extra: Record<string, unknown>) {
  const sent: Sent[] = [], taken = new Map<string, number>(), unanswered: string[] = [];
  let pending = 0;
  const saved: Record<string, Answer[]> = !FROM && existsSync(fileFor(name)) ? JSON.parse(readFileSync(fileFor(name), 'utf8')) : {};
  const answer = async (config: InternalAxiosRequestConfig): Promise<Answer> => {
    const method = (config.method || 'get').toUpperCase(), url = String(config.url);
    let body: Record<string, unknown> = {};
    try { body = typeof config.data === 'string' ? JSON.parse(config.data) : (config.data ?? {}); } catch { /* not JSON */ }
    sent.push({ method, url, body });
    if (mode === 'offline') throw new AxiosError(`Network Error ${sent.length}`, 'ERR_NETWORK', config);
    if (mode === 'refused') return { status: 400, data: { ok: false, error: `${REFUSAL} (${sent.length})` } };
    const what = body.domain ? `${body.domain}.${body.name ?? body.action}` : '';
    const key = `${method} ${url.split('?')[0]} ${what}`.trim();
    if (key in extra) return { status: 200, data: extra[key] };
    if (what in extra) return { status: 200, data: { ok: true, result: extra[what] } };
    if (FROM) {
      const cookie = process.env.RECORD_COOKIE || '';
      const query = config.params ? `${url.includes('?') ? '&' : '?'}${new URLSearchParams(Object.entries(config.params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))}` : '';
      const res = await fetch(`${FROM}${url}${query}`, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': cookie.match(/csrf_token=([^;]+)/)?.[1] || '' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) });
      const got = { status: res.status, data: short(await res.json().catch(() => ({}))) };
      (saved[key] ||= []).push(got);
      return got;
    }
    const list = saved[key], n = taken.get(key) || 0;
    taken.set(key, n + 1);
    if (!list) { unanswered.push(key); return { status: 200, data: { ok: false, error: 'nothing recorded' } }; }
    return structuredClone(list[Math.min(n, list.length - 1)]);
  };
  api.defaults.adapter = async (config) => {
    pending++;
    try {
      const a = await answer(config);
      const response = { data: a.data, status: a.status, statusText: '', headers: {}, config };
      if (a.status >= 400) throw new AxiosError(`Request failed with status code ${a.status}`, 'ERR_BAD_RESPONSE', config, null, response);
      return response;
    } finally { pending--; }
  };
  return { sent, unanswered, busy: () => pending > 0, save: () => {
    if (!FROM || mode !== 'recorded') return;
    mkdirSync(path.dirname(fileFor(name)), { recursive: true });
    writeFileSync(fileFor(name), `${JSON.stringify(saved, null, 1)}\n`);
  } };
}

const ENDS = /remove|delete|revoke|clear|cancel|close|reset|dismiss|confirm/i;
const labelOf = (b: Element) => (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').replace(/\s+/g, ' ').trim();

export interface Visit { text: string; sent: Sent[]; crashes: string[]; silent: string[]; unanswered: string[]; labels: string[] }

/**
 * Open a panel, fill every field, press every button, and say what happened.
 * What a press reveals is tried before moving on, so each tab and dialog is
 * worked through while it is open; removing and closing come last.
 * `reopen` names a menu that shuts itself after each choice. `silent` lists the presses that sent
 * something and left the page exactly as it was.
 */
export async function visit(name: string, el: ReactElement, mode: Mode, opts: { fields?: [RegExp, string][]; skip?: RegExp; answers?: Record<string, unknown>; max?: number; reopen?: RegExp } = {}): Promise<Visit> {
  const net = network(name, mode, opts.answers ?? {});
  const crashes: string[] = [], silent: string[] = [], pressed = new Set<string>(), seen: string[] = [];
  const onError = (e: ErrorEvent) => { crashes.push(String(e.error?.message ?? e.message)); };
  const onRejection = (e: unknown) => { crashes.push(String((e as Error)?.message ?? e)); };
  window.addEventListener('error', onError);
  process.on('unhandledRejection', onRejection);
  vi.useFakeTimers({ toFake: ['Date'], now: HELD_NOW });
  vi.stubGlobal('confirm', () => true); vi.stubGlobal('alert', () => {}); vi.stubGlobal('open', () => null);
  // Pop-up messages count as something said; the store is watched because the shell that draws them isn't mounted here.
  const popups: string[] = [], { addToast } = useUIStore.getState();
  useUIStore.setState({ addToast: ((toast: { message: string }) => { popups.push(toast.message); }) as typeof addToast });
  const settle = () => act(async () => {
    for (let i = 0; i < 3; i++) { do { await new Promise((r) => { setTimeout(r, 4); }); } while (net.busy()); }
  });
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { container } = render(<QueryClientProvider client={client}>{el}</QueryClientProvider>);
    const body = () => (container.isConnected ? document.body : container);
    await settle();
    const fill = async () => {
      for (const f of Array.from(body().querySelectorAll<HTMLInputElement>('input:not([type=file]):not([type=range]):not([type=color]):not([type=checkbox]):not([type=radio]), textarea'))) {
        if (f.disabled || f.readOnly || (f.value && !(f.type === 'number' && f.value === '0'))) continue;
        const own = `${f.id} ${f.placeholder} ${f.getAttribute('aria-label') || ''} ${(f.closest('label') ?? f.parentElement?.querySelector('label'))?.textContent || ''}`;
        const value = opts.fields?.find(([re]) => re.test(own))?.[1] ?? plausible(f);
        await act(async () => { fireEvent.change(f, { target: { value } }); });
      }
      for (const s of Array.from(body().querySelectorAll('select'))) {
        const first = s.value ? null : Array.from(s.options).find((o) => o.value);
        if (first) await act(async () => { fireEvent.change(s, { target: { value: first.value } }); });
      }
    };
    const firstSeen = new Map<string, number>();
    let last = '';
    for (let round = 0; round < (opts.max ?? 80); round++) {
      await fill();
      const all = Array.from(body().querySelectorAll<HTMLButtonElement>('button, [role="tab"]')).filter((b) => !b.disabled && !opts.skip?.test(labelOf(b)));
      for (const b of all) if (!firstSeen.has(labelOf(b))) firstSeen.set(labelOf(b), round);
      const turn = (b: Element) => firstSeen.get(labelOf(b))! * 2 - (ENDS.test(labelOf(b)) ? 1 : 0);
      const next = all.filter((b) => !pressed.has(labelOf(b))).sort((a, b) => turn(b) - turn(a))[0]
        ?? (opts.reopen?.test(last) ? undefined : all.find((b) => opts.reopen?.test(labelOf(b))));
      if (!next) break;
      const label = last = labelOf(next), before = body().textContent, sentBefore = net.sent.length, saidBefore = popups.length;
      pressed.add(label);
      // A button renames itself while it works ("Mint" -> "Saved"): remember its place, not only its name.
      await act(async () => { fireEvent.click(next); });
      await settle();
      if (next.isConnected) pressed.add(labelOf(next));
      seen.push(body().textContent || '', ...popups.slice(saidBefore));
      if (net.sent.length > sentBefore && popups.length === saidBefore && body().textContent === before) silent.push(label);
    }
    net.save();
    return { text: seen.join('\n'), sent: net.sent, crashes, silent, unanswered: net.unanswered, labels: [...pressed] };
  } catch (e) {
    crashes.push(String((e as Error).message));
    return { text: seen.join('\n'), sent: net.sent, crashes, silent, unanswered: net.unanswered, labels: [...pressed] };
  } finally {
    cleanup();
    useUIStore.setState({ addToast });
    window.removeEventListener('error', onError);
    process.off('unhandledRejection', onRejection);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

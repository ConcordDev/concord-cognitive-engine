import { lensRun } from '@/lib/api/client';

export interface Factor { key: string; label: string; unit: string; scope: number; co2e: number; group?: string; source: string; edition: string; own?: boolean; grid?: string; note?: string }
export interface Activity {
  id: string; factorKey: string; label?: string; amount: number; unit: string; scope: number; co2eTonnes: number; date: string;
  facility?: string; evidenceSource?: string; notes?: string; source?: string; status?: string; reviewStatus?: string; supersedesId?: string | null;
  correctedById?: string | null; correctionReason?: string; voidReason?: string; importBatch?: string; supplierId?: string; loggedAt?: string;
  periodStart?: string; periodEnd?: string; factor?: { co2ePerUnit: number; unit: string; source: string; edition: string; own?: boolean };
}
export interface Credit { id: string; tonnes: number; project?: string; registry: string; vintage: string; serialNumber?: string; status: string; retiredAt?: string | null }
export interface Rec { id: string; mwh: number; tech: string; registry: string; vintage: string; certificateNumber?: string; status: string; retiredAt?: string | null }
export interface Target { id: string; name: string; baseYear: number; targetYear: number; baseCo2eTonnes: number; targetCo2eTonnes?: number; reductionPct: number; scopes: number[]; status: string }
export interface Project { id: string; name: string; status: string; expectedReductionTonnesPerYear: number; startDate?: string | null }
export interface Supplier { id: string; name: string; email: string; contactName?: string; spendUsd?: number; invitationStatus: string; reportedCo2eTonnes?: number | null; reportingYear?: string }
export interface AuditEvent { at?: string; activityId?: string | null; action: string; from?: string | null; to?: string | null; detail?: string; note?: string | null }
export interface Dashboard { currentYear: string; yoyPct: number | null; yoyPeriod?: { current: string; prior: string } }
export interface Scope2 { locationTonnes: number; marketTonnes: number; electricityKwh: number; coveredKwh: number; unusedRecMwh: number; note: string }
export interface UpdateRow { id: string; date: string; label: string; amount: number; unit: string; wasFactor: number; nowFactor: number; wasTonnes: number; nowTonnes: number; edition: string }
export interface LineItem { id: string; date: string; label?: string | null; factorKey: string; amount: number; unit: string; co2eTonnes: number; facility?: string | null; evidenceSource?: string; factorSource?: string; factorEdition?: string | null; reviewStatus?: string }
export interface Report {
  framework: string; organization: string; reportingYear: string; generatedAt: string; methodology: string; boundary: string; ownFactorLines?: number;
  scopes: Record<'scope1' | 'scope2' | 'scope3', { totalTonnes: number; lineItemCount: number; lineItems: LineItem[] }>;
  corrections: { id: string; date: string; factorKey: string; co2eTonnes: number; status: string }[];
  summary: { grossEmissionsTonnes: number; scope1Tonnes: number; scope2Tonnes: number; scope3Tonnes: number; retiredOffsetsTonnes: number; recsRetiredMwh: number; scope2?: Scope2; totalLineItems: number; selfReviewedLineItems: number; selfReviewedPct: number };
}
export interface SavedReport { id: string; savedAt: string; note?: string; year: string; framework: string; organization: string; grossTonnes: number; lines: number }
export interface Bill { ref: string; name: string; date: string; usd: number; suggestedFactorKey: string; unit: string }

export const GROSS_LINE = 'Gross emissions. Credits are reported separately and never subtracted.';
export const KINDS = [
  { id: 'electricity', label: 'Electricity' }, { id: 'fuel', label: 'Fuel' }, { id: 'travel', label: 'Travel' }, { id: 'freight', label: 'Freight' },
  { id: 'waste', label: 'Waste' }, { id: 'refrigerant', label: 'Refrigerant' }, { id: 'own', label: 'Your own' },
] as const;
export const SCOPES = [
  { n: 1, name: 'Scope 1', what: 'burned or leaked by you' }, { n: 2, name: 'Scope 2', what: 'electricity and heat you buy' }, { n: 3, name: 'Scope 3', what: 'travel, freight, waste, suppliers' },
];
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const thisYear = () => String(new Date().getFullYear());
export const num = (n: number, digits = 2) => n.toLocaleString(undefined, { maximumFractionDigits: digits });
/** Small records keep enough digits to be told apart from nothing. */
export const tonnes = (t: number) => `${num(t, t !== 0 && Math.abs(t) < 0.1 ? 4 : 2)} t`;
export const day = (iso?: string | null) => { const d = new Date(`${String(iso ?? '').slice(0, 10)}T12:00:00`); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };
export const counted = (a: Activity) => !a.status || a.status === 'active';
export const yearOf = (a: { date?: string }) => String(a.date ?? '').slice(0, 4);
export const sum = <T,>(list: T[], of: (x: T) => number) => list.reduce((n, x) => n + (of(x) || 0), 0);
export const words = (s: string) => s.replace(/_/g, ' ');
export const retiredIn = <T extends { status: string; retiredAt?: string | null }>(list: T[], year: string) => list.filter((x) => x.status === 'retired' && String(x.retiredAt ?? '').slice(0, 4) === year);

const plain = (e?: string | null) => (!e || /handler_error|STATE unavailable|HTTP \d|network error/i.test(e) ? 'Concord did not answer. Nothing was changed; try again in a minute.' : e.charAt(0).toUpperCase() + e.slice(1));
export async function ask<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Nothing was sent; your entry is still here.');
  const r = await lensRun<T>({ domain: 'environment', name, input, inlineError: true });
  if (!r.data?.ok) throw new Error(plain(r.data?.error));
  return r.data.result as T;
}

/** Quoted, and never a formula when a spreadsheet opens it. Real negative numbers stay numbers. */
const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+@\t\r]|^-(?![\d.]+$)/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n');
export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Commas, tabs or semicolons; quoted fields may hold any of them, or a line break. */
export function readCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', '\t', ';'].reduce((best, c) => (first.split(c).length > first.split(best).length ? c : best), ',');
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') field += c; else if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
    else if (c === '"' && !field.trim()) { quoted = true; field = ''; }
    else if (c === sep) { row.push(field.trim()); field = ''; }
    else if (c === '\n') { row.push(field.trim()); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  row.push(field.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}
export const IMPORT_COLUMNS = ['factor', 'amount', 'date', 'period start', 'period end', 'name', 'site', 'evidence', 'reference'];
const FIELD: [RegExp, string][] = [
  [/^(factor|factor ?key|type|source)$/, 'factorKey'], [/^(amount|quantity|usage|kwh|value)$/, 'amount'], [/^(date|activity date|bill date)$/, 'date'],
  [/^(period )?start( date)?$/, 'periodStart'], [/^(period )?end( date)?$/, 'periodEnd'], [/^(name|label|description)$/, 'label'],
  [/^(site|facility|location)$/, 'facility'], [/^(evidence|evidence ?source)$/, 'evidenceSource'], [/^(reference|ref|invoice|bill number)$/, 'sourceRef'],
];
const isoDate = (s: string) => { const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); return us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : s; };
/** Sheet rows as the server takes them. The factor may be its key or the name shown in the Factors room. */
export function sheetToRows(text: string, factors: Factor[]): Record<string, unknown>[] {
  const [head, ...body] = readCsv(text);
  const cols = (head ?? []).map((h) => FIELD.find(([re]) => re.test(h.toLowerCase().replace(/_/g, ' ').trim()))?.[1]);
  if (!cols.includes('factorKey') || !cols.includes('amount')) throw new Error('The first row needs column names, with at least “factor” and “amount”. The template has them all.');
  const byName = new Map(factors.flatMap((f) => [[f.key.toLowerCase(), f.key], [f.label.toLowerCase(), f.key]] as [string, string][]));
  return body.map((r) => {
    const row: Record<string, unknown> = {};
    cols.forEach((c, i) => { if (c && r[i]) row[c] = c === 'amount' ? Number(r[i].replace(/,/g, '')) : /date|period/i.test(c) ? isoDate(r[i]) : r[i]; });
    row.factorKey = byName.get(String(row.factorKey ?? '').toLowerCase()) ?? row.factorKey;
    return row;
  });
}

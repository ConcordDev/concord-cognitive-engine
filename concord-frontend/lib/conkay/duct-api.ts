/**
 * Client for the ConKay duct takeoff (server/domains/conkay-sheetmetal-duct.js):
 * duct-charts, duct-shop-output (compute only) and save-duct-output. The panel
 * sends only what the user typed: a blank field is left out, so the server
 * either asks for it (needs_input) or applies its own documented default, which
 * it reports back in toConfirm and assumptions. Nothing here computes a value.
 */

import { lensRun } from '@/lib/api/client';

export const DOMAIN = 'conkay_sheetmetal';

export type PieceKind =
  | 'rect_straight' | 'round_straight' | 'rect_elbow' | 'round_elbow'
  | 'rect_transition' | 'rect_round_transition' | 'rect_offset' | 'round_offset';

export interface FieldSpec {
  key: string; // dotted path in the piece or job object
  label: string;
  required?: boolean;
  integer?: boolean;
  options?: readonly string[];
  hint?: string;
}

export const PIECE_LABELS: Record<PieceKind, string> = {
  rect_straight: 'Rectangular straight',
  round_straight: 'Round straight',
  rect_elbow: 'Rectangular elbow',
  round_elbow: 'Round elbow (gored)',
  rect_transition: 'Rect-to-rect transition',
  rect_round_transition: 'Rect-to-round transition',
  rect_offset: 'Rectangular offset',
  round_offset: 'Round offset (two gored elbows)',
};

const off = [
  { key: 'offset.x', label: 'offset x', hint: 'blank = 0' },
  { key: 'offset.y', label: 'offset y', hint: 'blank = 0' },
];

/** The fields each piece kind takes (duct.js#checkPiece). rect_elbow's depend on its style. */
export function pieceFields(kind: PieceKind, style?: string): FieldSpec[] {
  const qty: FieldSpec = { key: 'qty', label: 'qty', integer: true, hint: 'blank = 1' };
  switch (kind) {
    case 'rect_straight': return [{ key: 'width', label: 'width', required: true }, { key: 'height', label: 'height', required: true }, { key: 'length', label: 'length', required: true }, qty];
    case 'round_straight': return [{ key: 'diameter', label: 'diameter', required: true }, { key: 'length', label: 'length', required: true }, qty];
    case 'rect_elbow':
      return style === 'square_throat'
        ? [{ key: 'width', label: 'width', required: true }, { key: 'height', label: 'height', required: true }, { key: 'legIn', label: 'inlet leg', hint: 'blank = 0' }, { key: 'legOut', label: 'outlet leg', hint: 'blank = 0' }, { key: 'vaneSpacing', label: 'vane spacing', hint: 'blank = the job’s' }, qty]
        : [{ key: 'width', label: 'width', required: true }, { key: 'height', label: 'height', required: true }, { key: 'throatRadius', label: 'throat radius', required: true }, { key: 'angleDeg', label: 'angle (°)', hint: 'blank = 90' }, qty];
    case 'round_elbow': return [{ key: 'diameter', label: 'diameter', required: true }, { key: 'centerlineRadius', label: 'centerline radius', required: true }, { key: 'gores', label: 'gores', required: true, integer: true }, { key: 'angleDeg', label: 'angle (°)', required: true }, qty];
    case 'round_offset': return [{ key: 'diameter', label: 'diameter', required: true }, { key: 'centerlineRadius', label: 'centerline radius', required: true }, { key: 'gores', label: 'gores', required: true, integer: true }, { key: 'offset', label: 'offset', required: true }, { key: 'length', label: 'length', required: true }, qty];
    case 'rect_transition': return [{ key: 'from.width', label: 'from width', required: true }, { key: 'from.height', label: 'from height', required: true }, { key: 'to.width', label: 'to width', required: true }, { key: 'to.height', label: 'to height', required: true }, { key: 'length', label: 'length', required: true }, ...off, qty];
    case 'rect_round_transition': return [{ key: 'from.width', label: 'from width', required: true }, { key: 'from.height', label: 'from height', required: true }, { key: 'toDiameter', label: 'to diameter', required: true }, { key: 'length', label: 'length', required: true }, ...off, { key: 'divisions', label: 'divisions per quarter', integer: true, hint: 'blank = 6' }, qty];
    case 'rect_offset': return [{ key: 'width', label: 'width', required: true }, { key: 'height', label: 'height', required: true }, { key: 'length', label: 'length', required: true }, ...off, qty];
    default: return [];
  }
}

/** The job fields (duct.js#ductTakeoff). Selects list the values the server accepts. */
export const JOB_FIELDS: FieldSpec[] = [
  { key: 'pressureClass', label: 'pressure class (chart units)' },
  { key: 'seam.type', label: 'seam', options: ['pittsburgh', 'snap_lock'] },
  { key: 'seam.pocket', label: 'seam pocket allowance' },
  { key: 'seam.flange', label: 'seam flange allowance' },
  { key: 'connector.type', label: 'connector', options: ['slip_drive'] },
  { key: 'connector.endAllowance', label: 'end allowance (each end)' },
  { key: 'connector.driveExtra', label: 'drive extra', hint: 'blank = none' },
  { key: 'stock.width', label: 'stock sheet width' },
  { key: 'stock.length', label: 'stock sheet length' },
  { key: 'sizeBasis', label: 'size basis', options: ['inside', 'outside'], hint: 'blank = inside' },
  { key: 'construction', label: 'straight construction', options: ['two_L', 'one_piece'], hint: 'blank = two_L' },
  { key: 'bend.insideRadius', label: 'brake inside radius', hint: 'blank = the chart’s' },
  { key: 'bend.kFactor', label: 'brake K-factor', hint: 'blank = the chart’s' },
  { key: 'vaneSpacing', label: 'vane spacing', hint: 'square-throat elbows' },
  { key: 'goreAllowance', label: 'gore allowance', hint: 'round elbows and offsets' },
];

export type FormValues = Record<string, string>;

function setPath(obj: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.');
  let o = obj;
  for (const p of parts.slice(0, -1)) {
    if (!o[p] || typeof o[p] !== 'object') o[p] = {};
    o = o[p] as Record<string, unknown>;
  }
  o[parts[parts.length - 1]] = value;
}

/**
 * Turn typed values into the object the server takes. Blank fields are left out (never filled in);
 * a number field that does not parse is an error naming the field.
 */
export function toInput(fields: FieldSpec[], values: FormValues, base: Record<string, unknown> = {}): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const out: Record<string, unknown> = JSON.parse(JSON.stringify(base));
  for (const f of fields) {
    const raw = (values[f.key] ?? '').trim();
    if (raw === '') continue;
    if (f.options) {
      if (!f.options.includes(raw)) return { ok: false, error: `${f.label}: choose one of ${f.options.join(', ')}` };
      setPath(out, f.key, raw);
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, error: `${f.label}: "${raw}" is not a number` };
    if (f.integer && !Number.isInteger(n)) return { ok: false, error: `${f.label}: must be a whole number` };
    setPath(out, f.key, n);
  }
  return { ok: true, value: out };
}

export interface PieceDraft { id: number; kind: PieceKind; style?: string; values: FormValues }

export function pieceInput(p: PieceDraft) {
  const label = (p.values.label ?? '').trim();
  const base: Record<string, unknown> = { kind: p.kind, ...(p.kind === 'rect_elbow' ? { style: p.style || 'radius' } : {}), ...(label ? { label } : {}) };
  return toInput(pieceFields(p.kind, p.style), p.values, base);
}

// ── server shapes (only the fields the panel reads) ──────────────────

export interface ShopChart { tableId: string; name: string; material: string; hasDuctConstruction: boolean; createdAt: string | null; source?: { kind: string; citation: string } }
export interface ReferenceChart { id: string; label: string; material: string; cite: string; scope: string; coverage: Record<string, { maxSizeIn: number; pressureClasses: number[] }>; reinforcement: string }
export interface DuctCharts { shop: ShopChart[]; shopError?: string; reference: { available: boolean; reason?: string; charts: ReferenceChart[] }; rule: string }
export interface Need { field: string; why: string }
export interface ConfirmItem { item: string; kind: string; value?: string; why: string }
export interface Formula { name: string; formula: string }
export interface TakeoffPiece { piece: number; kind: string; style?: string; label: string | null; qty: number; gauge: { gauge: string; thickness: number }; reinforcement: { none?: boolean; class?: string; spacing?: number; from: string }; assumptions: string[]; formulas: Formula[] }
export interface Takeoff {
  status: 'complete'; label?: string;
  chart: { name: string; material: string; role: string; label?: string; tableId?: string; referenceChart?: string; referenceNotUsed?: string; from?: string; source: { kind: string; citation: string } };
  pieces: TakeoffPiece[];
  totals: { sheets: number; scrapPercent: number | null; weight: { parts?: number; sheets?: number; units?: string; unavailable?: boolean; reason?: string }; doesNotFit?: string[] };
  units: { length: string; pressure: string };
  formulas: Record<string, string>;
  assumptions: string[];
}
export interface ShopOutputComplete { status: 'complete'; title: string; takeoff: Takeoff; cutList: { csv: string }; drawing: { svg: string; dxf: string; sheets: number; parts: number }; jobSheet: { html: string }; toConfirm: ConfirmItem[] }
export interface ShopOutputNeeds { status: 'needs_input'; needs: Need[]; message: string; toConfirm: ConfirmItem[] }
export type ShopOutput = ShopOutputComplete | ShopOutputNeeds;
export interface SavedOutput { kind: string; dtuId: string; title: string }

export type ChartPick = { kind: 'shop'; tableId: string } | { kind: 'reference'; id: string } | null;

export const chartParams = (pick: ChartPick) => (pick?.kind === 'shop' ? { tableId: pick.tableId } : pick?.kind === 'reference' ? { referenceChart: pick.id } : {});

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
async function call<T>(action: string, input: Record<string, unknown>): Promise<Res<T>> {
  const { data } = await lensRun<T>(DOMAIN, action, input);
  if (!data.ok || data.result == null) return { ok: false, error: String(data.message || data.error || 'the request failed') };
  return { ok: true, value: data.result };
}

export const fetchDuctCharts = () => call<DuctCharts>('duct-charts', {});
export const runShopOutput = (input: Record<string, unknown>) => call<ShopOutput>('duct-shop-output', input);
export const saveShopOutput = (input: Record<string, unknown>) => call<ShopOutput & { saved: SavedOutput[] }>('save-duct-output', input);

/** A browser download of text the server produced. */
export function downloadText(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  // The click has already handed the blob to the download, so the URL can go now.
  URL.revokeObjectURL(url);
}

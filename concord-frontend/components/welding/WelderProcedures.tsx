'use client';

/**
 * WelderProcedures — Lincoln Welding Procedures / Miller WPS-style
 * calculator suite. Four bespoke widgets:
 *
 *  1. JointStrengthCalc — material/type/thickness/length → tensile
 *                        load capacity with shear strength
 *  2. RodSelector       — base metal / position / joint / thickness
 *                        → ordered electrode card list with AWS
 *                        classifications and amperage ranges
 *  3. HeatInputCalc     — voltage / amperage / travel speed →
 *                        heat-input J/mm with HAZ-risk gauge
 *  4. WeldInspection    — code (AWS D1.1 etc.) + inspection items →
 *                        pass/fail card with NDT recommendations
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Wrench, Flame, ClipboardCheck, Plus, Trash2, Loader2,
  AlertTriangle, ShieldCheck, Cpu,
} from 'lucide-react';
import { apiHelpers, lensRun } from '@/lib/api/client';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';

async function callWeld<T>(action: string, data: Record<string, unknown>): Promise<T | null> {
  try {
    const r = await apiHelpers.lens.runDomain('welding', action, { input: { artifact: { data } } });
    const env = (r as { data?: { ok: boolean; result?: T } }).data;
    if (!env?.ok) return null;
    const raw = env.result as unknown as { ok?: boolean; result?: T } | T;
    if (raw && typeof raw === 'object' && 'result' in raw && (raw as { result?: T }).result) {
      return (raw as { result: T }).result;
    }
    return env.result as T;
  } catch { return null; }
}

// Field names below mirror server/domains/welding.js EXACTLY — every field
// rendered is one the handler genuinely returns (no fabricated fields).
interface JointResult {
  weldType?: string; material?: string; thickness?: string; length?: string;
  throatSize?: string; tensileStrength?: string; theoreticalCapacity?: string;
  safeWorkingLoad?: string; safetyFactor?: number; rating?: string;
}
interface RecommendedRod { rod: string; process: string; diameter: string; amperageRange: string; notes: string }
interface AltRod { rod: string; process: string; notes: string }
interface RodResult {
  baseMetal?: string; position?: string; jointType?: string; materialThickness?: string;
  recommended?: RecommendedRod; alternatives?: AltRod[]; tips?: string[];
}
interface HeatInputResult {
  voltage?: string; amperage?: string; travelSpeed?: string; efficiency?: number;
  heatInput?: string; heatInputJoules?: number; maxInterpassTemp?: string;
  distortionRisk?: string; recommendations?: string[];
}
interface ChecklistItem { item: string; category: string; required: boolean; status: 'pass' | 'fail' | 'pending' }
interface PreheatResult {
  carbonEquivalent?: number; thickness?: string; hydrogen?: string;
  recommendedPreheatC?: number; interpassMaxC?: number; band?: string; basis?: string;
}
interface ConsumableResult {
  jointType?: string; process?: string; thickness?: string; length?: string;
  crossSectionMm2?: number; weldMetalKg?: number; efficiency?: number;
  fillerKg?: number; fillerRatePerKg?: number; fillerCost?: number;
}
interface CostResult {
  laborHours?: number; laborRate?: number; laborCost?: number; fillerKg?: number;
  fillerRatePerKg?: number; fillerCost?: number; gasCost?: number; subtotal?: number;
  overheadPct?: number; overhead?: number; total?: number;
}
interface InspectionRecord { id: string; jobId: string; item: string; status: string; inspector?: string; notes?: string; createdAt?: string }
interface InspectionResult {
  weldType?: string; code?: string; totalItems?: number; passed?: number;
  failed?: number; pending?: number; passRate?: number;
  checklist?: ChecklistItem[]; verdict?: string;
}

const MATERIALS = ['mild-steel', 'stainless-steel', 'aluminum', 'high-strength', 'cast-iron'] as const;
const WELD_TYPES = ['fillet', 'groove', 'butt', 'lap', 'corner', 'edge'] as const;
const POSITIONS = ['flat', 'horizontal', 'vertical-up', 'vertical-down', 'overhead'] as const;
const WELD_CODES = ['AWS D1.1', 'AWS D1.6', 'ASME IX', 'API 1104', 'ISO 3834'];

function JointStrengthCalc() {
  const [weldType, setWeldType] = useState<typeof WELD_TYPES[number]>('fillet');
  const [material, setMaterial] = useState<typeof MATERIALS[number]>('mild-steel');
  const [thickness, setThickness] = useState(0);
  const [length, setLength] = useState(0);
  const [result, setResult] = useState<JointResult | null>(null);

  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<JointResult>('jointStrength', { weldType, material, thickness, length });
      setResult(r);
      return r;
    },
  });

  return (
    <div className="overflow-hidden rounded-xl border border-orange-500/20 bg-gradient-to-br from-zinc-950 via-orange-950/10 to-zinc-950">
      <header className="flex items-center justify-between border-b border-orange-500/20 bg-zinc-900/40 px-4 py-2">
        <div className="flex items-center gap-2">
          <Wrench className="h-4 w-4 text-orange-400" />
          <span className="text-sm font-semibold text-white">Joint strength</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.jointStrength</span>
        </div>
        {result && (
          <SaveAsDtuButton compact apiSource="concord-welding-joint"
            title={`${result.weldType} weld in ${result.material} — ${result.safeWorkingLoad} safe working load`}
            content={`Weld: ${result.weldType}\nMaterial: ${result.material}\nThickness: ${result.thickness}\nLength: ${result.length}\nThroat size: ${result.throatSize}\nTensile strength: ${result.tensileStrength}\nTheoretical capacity: ${result.theoreticalCapacity}\nSafe working load: ${result.safeWorkingLoad}\nSafety factor: ${result.safetyFactor}\nRating: ${result.rating}`}
            extraTags={['welding', 'joint-strength', weldType, material]} rawData={{ weldType, material, thickness, length, result }} />
        )}
      </header>

      <div className="grid gap-3 p-4 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Weld type</span>
            <select value={weldType} onChange={(e) => setWeldType(e.target.value as typeof weldType)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
              {WELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Material</span>
            <select value={material} onChange={(e) => setMaterial(e.target.value as typeof material)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
              {MATERIALS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Thickness (mm)</span>
            <input type="number" step="0.5" min={0} value={thickness || ''} onChange={(e) => setThickness(Number(e.target.value) || 0)} placeholder="e.g. 6" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Weld length (mm)</span>
            <input type="number" min={0} value={length || ''} onChange={(e) => setLength(Number(e.target.value) || 0)} placeholder="e.g. 100" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          {(thickness < 0 || length < 0) && <p role="note" className="text-[10px] text-amber-300">Negative values can't be used — enter 0 or more.</p>}
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending || thickness <= 0 || length <= 0} className="w-full rounded bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Calculate strength'}
          </button>
        </div>

        <div className="space-y-2">
          {!result && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">Enter thickness + length above.</div>}
          {result && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border-2 border-orange-500/40 bg-orange-500/10 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-orange-300">Safe working load</div>
                  <div className="font-mono text-2xl text-orange-100">{result.safeWorkingLoad}</div>
                </div>
                <div className="rounded-lg border-2 border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-amber-300">Theoretical capacity</div>
                  <div className="font-mono text-2xl text-amber-100">{result.theoreticalCapacity}</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5">
                  <span className="text-zinc-400">Throat size:</span> <span className="font-mono text-orange-200">{result.throatSize}</span>
                </div>
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5">
                  <span className="text-zinc-400">Tensile:</span> <span className="font-mono text-orange-200">{result.tensileStrength}</span>
                </div>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5 text-[11px]">
                <span className="text-zinc-400">Safety factor:</span> <span className="font-mono text-orange-200">{result.safetyFactor}×</span>
              </div>
              {result.rating && <div className="rounded border border-orange-500/30 bg-orange-500/5 px-2 py-1 text-[11px] text-orange-200">Rating: <span className="font-semibold capitalize">{result.rating}</span></div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RodSelector() {
  const [baseMetal, setBaseMetal] = useState<typeof MATERIALS[number]>('mild-steel');
  const [position, setPosition] = useState<typeof POSITIONS[number]>('flat');
  const [jointType, setJointType] = useState<typeof WELD_TYPES[number]>('fillet');
  const [thickness, setThickness] = useState(6);
  const [result, setResult] = useState<RodResult | null>(null);

  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<RodResult>('rodSelection', { baseMetal, position, jointType, thickness });
      setResult(r);
      return r;
    },
  });

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-500/30 bg-gradient-to-br from-zinc-950 via-stone-900/30 to-zinc-950">
      <header className="flex items-center justify-between border-b border-zinc-500/30 bg-zinc-900/40 px-4 py-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-zinc-300" />
          <span className="text-sm font-semibold text-white">Rod / electrode selector</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.rodSelection</span>
        </div>
        {result?.recommended && (
          <SaveAsDtuButton compact apiSource="concord-welding-rod"
            title={`Rod selection for ${result.baseMetal} ${result.position}`}
            content={`Base metal: ${result.baseMetal}\nPosition: ${result.position}\nThickness: ${result.materialThickness}\n\nRecommended: ${result.recommended.rod} (${result.recommended.process}) ${result.recommended.diameter}\n   amperage: ${result.recommended.amperageRange}\n   ${result.recommended.notes}\n\nAlternatives:\n${(result.alternatives || []).map((r, i) => `${i + 1}. ${r.rod} (${r.process}) — ${r.notes}`).join('\n')}\n\nTips:\n${(result.tips || []).map((t) => `  - ${t}`).join('\n')}`}
            extraTags={['welding', 'rod-selection', baseMetal]} rawData={{ baseMetal, position, jointType, thickness, result }} />
        )}
      </header>

      <div className="p-4 space-y-3">
        <div className="grid gap-2 sm:grid-cols-4">
          <select value={baseMetal} onChange={(e) => setBaseMetal(e.target.value as typeof baseMetal)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
            {MATERIALS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <select value={position} onChange={(e) => setPosition(e.target.value as typeof position)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
            {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select value={jointType} onChange={(e) => setJointType(e.target.value as typeof jointType)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
            {WELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <div className="grid grid-cols-[1fr_80px] gap-1">
            <input type="number" min={0} step="0.5" value={thickness || ''} onChange={(e) => setThickness(Number(e.target.value) || 0)} placeholder="thick mm" className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
            <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending || thickness < 0} className="rounded bg-zinc-500 px-2 py-1.5 text-xs font-semibold text-white hover:bg-zinc-400 disabled:opacity-50">
              {compute.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Pick'}
            </button>
          </div>
          {thickness < 0 && <p role="note" className="text-[10px] text-amber-300">Negative values can't be used — enter 0 or more.</p>}
        </div>

        {result?.recommended && (
          <div className="space-y-1.5">
            <div className="rounded-lg border border-zinc-400/40 bg-zinc-500/10 p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-lg font-semibold text-white">{result.recommended.rod}</span>
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">{result.recommended.process}</span>
                </div>
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-200">recommended</span>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-1 text-[10px]">
                <span className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 text-zinc-300">amps: <span className="font-mono text-zinc-100">{result.recommended.amperageRange}</span></span>
                <span className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 text-zinc-300">diameter: <span className="font-mono text-zinc-100">{result.recommended.diameter}</span></span>
              </div>
              {result.recommended.notes && <div className="mt-1 text-[10px] text-amber-300">{result.recommended.notes}</div>}
            </div>
            {(result.alternatives || []).map((r, i) => (
              <div key={i} className="rounded-lg border border-zinc-500/15 bg-zinc-950/40 p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-lg font-semibold text-white">{r.rod}</span>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">{r.process}</span>
                  </div>
                  <span className="rounded bg-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300">alternative</span>
                </div>
                {r.notes && <div className="mt-1 text-[10px] text-amber-300">{r.notes}</div>}
              </div>
            ))}
            {(result.tips || []).length > 0 && (
              <div className="rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-[10px] text-amber-200">
                <div className="mb-0.5 uppercase tracking-wider text-amber-300">Tips</div>
                <ul className="list-disc space-y-0.5 pl-4">{(result.tips || []).map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HeatInputCalc() {
  const [voltage, setVoltage] = useState(0);
  const [amperage, setAmperage] = useState(0);
  const [travelSpeed, setTravelSpeed] = useState(0);
  const [efficiency, setEfficiency] = useState(0.8);
  const [result, setResult] = useState<HeatInputResult | null>(null);

  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<HeatInputResult>('heatInput', { voltage, amperage, travelSpeed, efficiency });
      setResult(r);
      return r;
    },
  });

  return (
    <div className="overflow-hidden rounded-xl border border-red-500/20 bg-gradient-to-br from-zinc-950 via-red-950/10 to-zinc-950">
      <header className="flex items-center justify-between border-b border-red-500/20 bg-zinc-900/40 px-4 py-2">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-red-400" />
          <span className="text-sm font-semibold text-white">Heat input</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.heatInput</span>
        </div>
        {result && (
          <SaveAsDtuButton compact apiSource="concord-welding-heat"
            title={`Heat input — ${result.heatInput} (${result.distortionRisk} distortion risk)`}
            content={`V=${result.voltage} I=${result.amperage} v=${result.travelSpeed} η=${result.efficiency}\nHeat input: ${result.heatInput} (${result.heatInputJoules} J/mm)\nMax interpass temp: ${result.maxInterpassTemp}\nDistortion risk: ${result.distortionRisk}\n${(result.recommendations || []).map((r) => `  - ${r}`).join('\n')}`}
            extraTags={['welding', 'heat-input']} rawData={{ voltage, amperage, travelSpeed, efficiency, result }} />
        )}
      </header>

      <div className="grid gap-3 p-4 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Voltage (V)</span>
            <input type="number" min={0} value={voltage || ''} onChange={(e) => setVoltage(Number(e.target.value) || 0)} placeholder="e.g. 25" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Amperage (A)</span>
            <input type="number" min={0} value={amperage || ''} onChange={(e) => setAmperage(Number(e.target.value) || 0)} placeholder="e.g. 150" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Travel speed (mm/s)</span>
            <input type="number" min={0} step="0.5" value={travelSpeed || ''} onChange={(e) => setTravelSpeed(Number(e.target.value) || 0)} placeholder="e.g. 5" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Efficiency η ({(efficiency * 100).toFixed(0)}%)</span>
            <input type="range" min={0.5} max={1} step={0.05} value={efficiency} onChange={(e) => setEfficiency(Number(e.target.value))} className="mt-1 w-full" />
            <div className="text-[9px] text-zinc-400">SMAW 0.8 · GMAW 0.85 · GTAW 0.6</div>
          </label>
          {(voltage < 0 || amperage < 0 || travelSpeed < 0) && <p role="note" className="text-[10px] text-amber-300">Negative values can't be used — enter 0 or more.</p>}
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending || voltage <= 0 || amperage <= 0 || travelSpeed <= 0} className="w-full rounded bg-red-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Compute heat input'}
          </button>
        </div>

        <div className="space-y-2">
          {!result && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">Enter V/I/travel speed.</div>}
          {result && (
            <>
              <div className="rounded-lg border-2 border-red-500/40 bg-red-500/10 p-3">
                <div className="text-[10px] uppercase tracking-wider text-red-300">Heat input</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-mono text-3xl text-red-100">{result.heatInput}</span>
                </div>
                <div className="text-[10px] text-zinc-400">({result.heatInputJoules} J/mm absolute)</div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Max interpass</div><div className="font-mono text-red-200">{result.maxInterpassTemp}</div></div>
                <div className={`rounded border px-2 py-1.5 ${result.distortionRisk === 'low' ? 'border-emerald-500/30 bg-emerald-500/10' : result.distortionRisk === 'high' ? 'border-rose-500/30 bg-rose-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
                  <div className={`text-[9px] ${result.distortionRisk === 'low' ? 'text-emerald-300' : result.distortionRisk === 'high' ? 'text-rose-300' : 'text-amber-300'}`}>Distortion risk</div>
                  <div className="font-mono">{result.distortionRisk}</div>
                </div>
              </div>
              {(result.recommendations || []).length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
                  <ul className="list-disc space-y-0.5 pl-4">{(result.recommendations || []).map((r, i) => <li key={i}>{r}</li>)}</ul>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function WeldInspection() {
  const [weldType, setWeldType] = useState<typeof WELD_TYPES[number]>('fillet');
  const [code, setCode] = useState('AWS D1.1');
  const [items, setItems] = useState<Array<{ item: string; passed: boolean }>>([{ item: '', passed: true }]);
  const [result, setResult] = useState<InspectionResult | null>(null);

  const compute = useMutation({
    mutationFn: async () => {
      const inspections = items.filter((i) => i.item.trim()).map((i) => ({ item: i.item, passed: i.passed }));
      const r = await callWeld<InspectionResult>('inspectionChecklist', { weldType, code, inspections });
      setResult(r);
      return r;
    },
  });

  return (
    <div className="overflow-hidden rounded-xl border border-emerald-500/20 bg-gradient-to-br from-zinc-950 via-emerald-950/10 to-zinc-950">
      <header className="flex items-center justify-between border-b border-emerald-500/20 bg-zinc-900/40 px-4 py-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-emerald-400" />
          <span className="text-sm font-semibold text-white">Weld inspection</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.inspectionChecklist</span>
        </div>
        {result && (
          <SaveAsDtuButton compact apiSource="concord-welding-inspect"
            title={`Inspection — ${result.passed}/${result.totalItems} passed (${result.verdict})`}
            content={`Code: ${result.code}\nWeld type: ${result.weldType}\nTotal items: ${result.totalItems}\nPassed: ${result.passed}\nFailed: ${result.failed}\nPending: ${result.pending}\nPass rate: ${result.passRate}%\nVerdict: ${result.verdict}\n\nChecklist:\n${(result.checklist || []).map((it) => `  ${it.status === 'pass' ? '✓' : it.status === 'fail' ? '✗' : '○'} [${it.category}] ${it.item}${it.required ? ' (required)' : ''}`).join('\n')}`}
            extraTags={['welding', 'inspection', code, weldType]} rawData={{ weldType, code, items, result }} />
        )}
      </header>

      <div className="p-4 space-y-3">
        <div className="grid gap-2 sm:grid-cols-3">
          <select value={weldType} onChange={(e) => setWeldType(e.target.value as typeof weldType)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
            {WELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={code} onChange={(e) => setCode(e.target.value)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
            {WELD_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending} className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Run inspection'}
          </button>
        </div>

        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-zinc-400">Findings (your inspection items)</div>
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_70px_30px] gap-1.5">
              <input className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white" placeholder="Inspection item finding" value={it.item} onChange={(e) => setItems((is) => is.map((x, idx) => idx === i ? { ...x, item: e.target.value } : x))} />
              <label className="flex items-center justify-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-1 text-[10px] text-zinc-300">
                <input type="checkbox" checked={it.passed} onChange={(e) => setItems((is) => is.map((x, idx) => idx === i ? { ...x, passed: e.target.checked } : x))} />Pass
              </label>
              <button aria-label="Delete" type="button" onClick={() => setItems((is) => is.filter((_, idx) => idx !== i))} className="rounded border border-zinc-800 text-zinc-400 hover:text-rose-300"><Trash2 className="mx-auto h-3 w-3" /></button>
            </div>
          ))}
          <button type="button" onClick={() => setItems((is) => [...is, { item: '', passed: true }])} className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-300 hover:border-emerald-500/40"><Plus className="h-3 w-3" />Add finding</button>
        </div>

        {result && (() => {
          const checklist = result.checklist || [];
          const ndtItems = checklist.filter((c) => c.category === 'ndt');
          return (
            <>
              <div className={`rounded-lg border-2 p-3 text-center ${result.verdict?.includes('PASS') ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-rose-500/40 bg-rose-500/10'}`}>
                {result.verdict?.includes('PASS') ? <ShieldCheck className="mx-auto h-5 w-5 text-emerald-300" /> : <AlertTriangle className="mx-auto h-5 w-5 text-rose-300" />}
                <div className="mt-1 font-mono text-xl font-bold text-white">{result.verdict}</div>
                <div className="mt-0.5 text-[11px] text-zinc-300">{result.passed}/{result.totalItems} items passed · {result.passRate}% pass rate{result.failed ? ` · ${result.failed} failed` : ''}{result.pending ? ` · ${result.pending} pending` : ''}</div>
              </div>
              {ndtItems.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <div className="font-semibold">NDT required by {result.code}</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {ndtItems.map((r, i) => <li key={i}>{r.item}{r.status === 'fail' ? ' — FAILED' : r.status === 'pending' ? ' — pending' : ' — passed'}</li>)}
                  </ul>
                </div>
              )}
              {checklist.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">Full checklist</div>
                  {checklist.map((it, i) => (
                    <div key={i} className={`flex items-center justify-between rounded border px-2 py-1 ${it.status === 'pass' ? 'border-emerald-500/15 bg-emerald-500/5' : it.status === 'fail' ? 'border-rose-500/30 bg-rose-500/10' : 'border-zinc-700 bg-zinc-900/40'} text-[10px]`}>
                      <span className="text-zinc-100">{it.status === 'pass' ? '✓' : it.status === 'fail' ? '✗' : '○'} {it.item}</span>
                      <span className="flex items-center gap-1">
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">{it.category}</span>
                        {it.required && <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-200">required</span>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          );
        })()}
      </div>
    </div>
  );
}


function PreheatCalc() {
  const [carbon, setCarbon] = useState(0.18);
  const [manganese, setManganese] = useState(1.4);
  const [chromium, setChromium] = useState(0.2);
  const [molybdenum, setMolybdenum] = useState(0.05);
  const [vanadium, setVanadium] = useState(0);
  const [nickel, setNickel] = useState(0.3);
  const [copper, setCopper] = useState(0.2);
  const [thickness, setThickness] = useState(25);
  const [hydrogen, setHydrogen] = useState('low');
  const [result, setResult] = useState<PreheatResult | null>(null);
  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<PreheatResult>('preheatCalculator', { carbon, manganese, chromium, molybdenum, vanadium, nickel, copper, thickness, hydrogen });
      setResult(r);
      return r;
    },
  });
  const num = (label: string, value: number, set: (n: number) => void, step = 0.01) => (
    <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">{label} (%)</span>
      <input type="number" step={step} min={0} value={value || ''} onChange={(e) => set(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
    </label>
  );
  return (
    <div className="overflow-hidden rounded-xl border border-sky-500/20 bg-gradient-to-br from-zinc-950 via-sky-950/10 to-zinc-950">
      <header className="flex items-center gap-2 border-b border-sky-500/20 bg-zinc-900/40 px-4 py-2">
        <Flame className="h-4 w-4 text-sky-400" />
        <span className="text-sm font-semibold text-white">Preheat calculator</span>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.preheatCalculator</span>
      </header>
      <div className="grid gap-3 p-4 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          {num('Carbon', carbon, setCarbon)}
          {num('Manganese', manganese, setManganese)}
          {num('Chromium', chromium, setChromium)}
          {num('Molybdenum', molybdenum, setMolybdenum)}
          {num('Vanadium', vanadium, setVanadium)}
          {num('Nickel', nickel, setNickel)}
          {num('Copper', copper, setCopper)}
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Thickness (mm)</span>
            <input type="number" min={0} value={thickness || ''} onChange={(e) => setThickness(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Hydrogen level</span>
            <select value={hydrogen} onChange={(e) => setHydrogen(e.target.value)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
              {['low', 'medium', 'high'].map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending} className="w-full rounded bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Compute preheat'}
          </button>
        </div>
        <div className="space-y-2">
          {!result && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">Enter the steel composition and thickness.</div>}
          {result && (
            <>
              <div className="rounded-lg border-2 border-sky-500/40 bg-sky-500/10 p-3">
                <div className="text-[10px] uppercase tracking-wider text-sky-300">Recommended preheat</div>
                <div className="mt-1 font-mono text-3xl text-sky-100">{result.recommendedPreheatC}°C</div>
                <div className="text-[10px] text-zinc-400">{result.band}</div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Carbon equivalent (IIW)</div><div className="font-mono text-sky-200">{result.carbonEquivalent}</div></div>
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Max interpass</div><div className="font-mono text-sky-200">{result.interpassMaxC}°C</div></div>
              </div>
              <div className="text-[10px] text-zinc-400">{result.basis}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ConsumableCalc() {
  const [jointType, setJointType] = useState('fillet');
  const [thickness, setThickness] = useState(6);
  const [length, setLength] = useState(1000);
  const [process, setProcess] = useState('MIG');
  const [fillerRatePerKg, setFillerRatePerKg] = useState(12);
  const [result, setResult] = useState<ConsumableResult | null>(null);
  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<ConsumableResult>('consumableEstimate', { jointType, thickness, length, process, fillerRatePerKg });
      setResult(r);
      return r;
    },
  });
  return (
    <div className="overflow-hidden rounded-xl border border-amber-500/20 bg-gradient-to-br from-zinc-950 via-amber-950/10 to-zinc-950">
      <header className="flex items-center gap-2 border-b border-amber-500/20 bg-zinc-900/40 px-4 py-2">
        <Cpu className="h-4 w-4 text-amber-400" />
        <span className="text-sm font-semibold text-white">Filler &amp; consumable estimator</span>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.consumableEstimate</span>
      </header>
      <div className="grid gap-3 p-4 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Joint type</span>
            <select value={jointType} onChange={(e) => setJointType(e.target.value)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
              {['fillet', 'butt', 'groove'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Thickness (mm)</span>
            <input type="number" min={0} value={thickness || ''} onChange={(e) => setThickness(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Weld length (mm)</span>
            <input type="number" min={0} value={length || ''} onChange={(e) => setLength(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Process</span>
            <select value={process} onChange={(e) => setProcess(e.target.value)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white">
              {['MIG', 'SMAW', 'TIG', 'FCAW'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Filler rate ($/kg)</span>
            <input type="number" min={0} step="0.5" value={fillerRatePerKg || ''} onChange={(e) => setFillerRatePerKg(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending || thickness <= 0 || length <= 0} className="w-full rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Estimate consumables'}
          </button>
        </div>
        <div className="space-y-2">
          {!result && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">Enter joint geometry and process.</div>}
          {result && (
            <>
              <div className="rounded-lg border-2 border-amber-500/40 bg-amber-500/10 p-3">
                <div className="text-[10px] uppercase tracking-wider text-amber-300">Filler needed</div>
                <div className="mt-1 font-mono text-3xl text-amber-100">{result.fillerKg} kg</div>
                <div className="text-[10px] text-zinc-400">≈ ${result.fillerCost} at ${result.fillerRatePerKg}/kg</div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Weld metal</div><div className="font-mono text-amber-200">{result.weldMetalKg} kg</div></div>
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Deposition efficiency</div><div className="font-mono text-amber-200">{result.efficiency}</div></div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CostCalc() {
  const [laborHours, setLaborHours] = useState(4);
  const [laborRate, setLaborRate] = useState(45);
  const [fillerKg, setFillerKg] = useState(2);
  const [fillerRatePerKg, setFillerRatePerKg] = useState(12);
  const [gasCost, setGasCost] = useState(15);
  const [overheadPct, setOverheadPct] = useState(10);
  const [result, setResult] = useState<CostResult | null>(null);
  const compute = useMutation({
    mutationFn: async () => {
      const r = await callWeld<CostResult>('costEstimate', { laborHours, laborRate, fillerKg, fillerRatePerKg, gasCost, overheadPct });
      setResult(r);
      return r;
    },
  });
  const num = (label: string, value: number, set: (n: number) => void, step = 1) => (
    <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">{label}</span>
      <input type="number" min={0} step={step} value={value || ''} onChange={(e) => set(Number(e.target.value) || 0)} className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
    </label>
  );
  return (
    <div className="overflow-hidden rounded-xl border border-violet-500/20 bg-gradient-to-br from-zinc-950 via-violet-950/10 to-zinc-950">
      <header className="flex items-center gap-2 border-b border-violet-500/20 bg-zinc-900/40 px-4 py-2">
        <Wrench className="h-4 w-4 text-violet-400" />
        <span className="text-sm font-semibold text-white">Cost estimator</span>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.costEstimate</span>
      </header>
      <div className="grid gap-3 p-4 md:grid-cols-[220px_1fr]">
        <div className="space-y-2">
          {num('Labour hours', laborHours, setLaborHours, 0.5)}
          {num('Labour rate ($/h)', laborRate, setLaborRate)}
          {num('Filler (kg)', fillerKg, setFillerKg, 0.1)}
          {num('Filler rate ($/kg)', fillerRatePerKg, setFillerRatePerKg, 0.5)}
          {num('Shielding gas ($)', gasCost, setGasCost)}
          {num('Overhead (%)', overheadPct, setOverheadPct)}
          <button type="button" onClick={() => compute.mutate()} disabled={compute.isPending} className="w-full rounded bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-50">
            {compute.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Estimate cost'}
          </button>
        </div>
        <div className="space-y-2">
          {!result && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">Enter labour, filler, gas and overhead.</div>}
          {result && (
            <>
              <div className="rounded-lg border-2 border-violet-500/40 bg-violet-500/10 p-3">
                <div className="text-[10px] uppercase tracking-wider text-violet-300">Estimated total</div>
                <div className="mt-1 font-mono text-3xl text-violet-100">${result.total}</div>
                <div className="text-[10px] text-zinc-400">Subtotal ${result.subtotal} + overhead ${result.overhead} ({result.overheadPct}%)</div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Labour</div><div className="font-mono text-violet-200">${result.laborCost}</div></div>
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Filler</div><div className="font-mono text-violet-200">${result.fillerCost}</div></div>
                <div className="rounded border border-zinc-800 bg-zinc-950/40 px-2 py-1.5"><div className="text-[9px] text-zinc-400">Gas</div><div className="font-mono text-violet-200">${result.gasCost}</div></div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function InspectionRecords() {
  const [jobId, setJobId] = useState('');
  const [item, setItem] = useState('');
  const [passed, setPassed] = useState(true);
  const [inspector, setInspector] = useState('');
  const [records, setRecords] = useState<InspectionRecord[]>([]);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      const r = await lensRun('welding', 'inspectionRecordAdd', { jobId, item, passed, inspector });
      const env = (r as { data?: { ok: boolean; result?: { record?: InspectionRecord } } }).data;
      if (env?.ok && env.result?.record) { setRecords((rs) => [...rs, env.result!.record!]); setSaved(true); }
      return env;
    },
  });
  const load = useMutation({
    mutationFn: async () => {
      const r = await lensRun('welding', 'inspectionRecordList', { jobId });
      const env = (r as { data?: { ok: boolean; result?: { records?: InspectionRecord[] } } }).data;
      if (env?.ok) setRecords(env.result?.records || []);
      return env;
    },
  });
  return (
    <div className="overflow-hidden rounded-xl border border-teal-500/20 bg-gradient-to-br from-zinc-950 via-teal-950/10 to-zinc-950">
      <header className="flex items-center gap-2 border-b border-teal-500/20 bg-zinc-900/40 px-4 py-2">
        <ClipboardCheck className="h-4 w-4 text-teal-400" />
        <span className="text-sm font-semibold text-white">Inspection records</span>
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">welding.inspectionRecordAdd / inspectionRecordList</span>
      </header>
      <div className="space-y-3 p-4">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Job ID</span>
            <input value={jobId} onChange={(e) => setJobId(e.target.value)} placeholder="job_…" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white font-mono" />
          </label>
          <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Inspector</span>
            <input value={inspector} onChange={(e) => setInspector(e.target.value)} placeholder="Name" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white" />
          </label>
        </div>
        <label className="block"><span className="block text-[10px] uppercase tracking-wider text-zinc-400">Inspection item</span>
          <input value={item} onChange={(e) => setItem(e.target.value)} placeholder="e.g. Visual inspection — surface cracks" className="mt-1 w-full rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white" />
        </label>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-[11px] text-zinc-300">
            <input type="checkbox" checked={passed} onChange={(e) => setPassed(e.target.checked)} />Pass
          </label>
          <button type="button" onClick={() => save.mutate()} disabled={save.isPending || !jobId.trim() || !item.trim()} className="rounded bg-teal-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-400 disabled:opacity-50">
            {save.isPending ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin" /> : 'Save record'}
          </button>
          <button type="button" onClick={() => load.mutate()} disabled={load.isPending || !jobId.trim()} className="rounded border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 hover:border-teal-500/40 disabled:opacity-50">
            Load records
          </button>
          {saved && <span className="text-[11px] text-teal-300">Record saved — it persists per job.</span>}
        </div>
        {records.length > 0 && (
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400">Saved records for this job</div>
            {records.map((r) => (
              <div key={r.id} className={`flex items-center justify-between rounded border px-2 py-1 text-[11px] ${r.status === 'pass' ? 'border-teal-500/15 bg-teal-500/5' : 'border-rose-500/30 bg-rose-500/10'}`}>
                <span className="text-zinc-100">{r.status === 'pass' ? '✓' : '✗'} {r.item}</span>
                <span className="text-zinc-400">{r.inspector || '—'}{r.createdAt ? ` · ${new Date(r.createdAt).toLocaleDateString()}` : ''}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function WelderProcedures() {
  return (
    <div className="space-y-4">
      <JointStrengthCalc />
      <RodSelector />
      <HeatInputCalc />
      <PreheatCalc />
      <ConsumableCalc />
      <CostCalc />
      <WeldInspection />
      <InspectionRecords />
    </div>
  );
}

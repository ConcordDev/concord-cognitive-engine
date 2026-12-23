'use client';

/**
 * UnderTheHood — the Test place's receipt: every number the solver gave for
 * the beam study and where it came from, or how an opened design got made.
 */

import { cn } from '@/lib/utils';
import { utilizationColor } from '@/lib/conkay/beam-view';
import { LiveBuild } from '../designs/LiveBuild';
import { SweepTable } from './KayLog';
import type { WorkshopController } from './useWorkshopController';

export function HoodStudy({ c, onTable }: { c: WorkshopController; onTable: () => void }) {
  const { result, ws, lastSweep } = c;
  const fresh = Boolean(result) && !ws.stale;
  const r = fresh ? result : null;
  return (
    <section aria-label="Under the hood" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-4 sm:p-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">UNDER THE HOOD</h1>
          <p className="mt-1 text-[13px] text-[color:var(--ws-muted)]">The solver&rsquo;s receipt for what&rsquo;s on the proving ground — every number, where it came from, and what wasn&rsquo;t checked.</p>
        </div>
        <button type="button" onClick={onTable} className="rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[12px] text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)]">Back to Build</button>
      </header>
      {!r ? (
        <p className="ws-glass rounded-lg p-4 text-[13px] text-[color:var(--ws-muted)]">
          {result ? 'The inputs changed since the last solve, so its receipt no longer describes the build. Run FEA again.' : 'Nothing solved yet. Run FEA and the solver’s receipt lands here.'}
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <HoodCard title="Result">
            <Row k="Max bending stress" v={`${r.maxStressMPa.toFixed(1)} MPa`} />
            <Row k="Max deflection" v={`${r.maxDeflectionMm.toFixed(3)} mm`} />
            <Row k="Utilization" v={`${(r.utilization * 100).toFixed(1)} %`} />
            <Row k="Safety factor" v={r.safetyFactor.toFixed(2)} />
            <Row k="Verdict" v={r.pass ? 'PASS' : 'FAIL'} tone={r.pass ? 'go' : 'red'} />
            {typeof r.elapsedMs === 'number' && <Row k="Solve time" v={`${r.elapsedMs} ms`} />}
          </HoodCard>
          <HoodCard title="Hand check">
            <Row k="Agrees with FEA" v={r.handCheck.agrees ? 'yes' : 'no'} tone={r.handCheck.agrees ? 'go' : 'red'} />
            <Row k="Hand σ" v={`${r.handCheck.maxStressMPa.toFixed(1)} MPa`} />
            <Row k="Hand δ" v={`${r.handCheck.maxDeflectionMm.toFixed(3)} mm`} />
            <Row k="Stress error" v={`${(r.handCheck.stressError * 100).toFixed(2)} %`} />
            <Row k="Deflection error" v={`${(r.handCheck.deflectionError * 100).toFixed(2)} %`} />
            <Row k="Tolerance" v={`${(r.handCheck.tolerance * 100).toFixed(1)} %`} />
          </HoodCard>
          <HoodCard title="Section & material">
            <Row k="Material" v={r.material.label} />
            <Row k="E · yield" v={`${r.material.E.toLocaleString()} MPa · ${r.material.yield} MPa`} />
            <Row k="Area" v={`${r.section.areaMm2.toLocaleString()} mm²`} />
            <Row k="Ix" v={`${r.section.IxMm4.toExponential(3)} mm⁴`} />
            <Row k="Iy" v={`${r.section.IyMm4.toExponential(3)} mm⁴`} />
          </HoodCard>
          <HoodCard title="Utilization by member">
            <ul className="space-y-1">
              {r.utilizationByMember.map((m) => (
                <li key={m.id} className="flex items-center gap-2">
                  <span className="ws-num w-10 text-[11px] text-[color:var(--ws-muted)]">{m.id}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded bg-[color:var(--ws-line)]"><span className="block h-full" style={{ width: `${Math.min(100, m.utilization * 100)}%`, background: utilizationColor(m.utilization) }} /></span>
                  <span className="ws-num w-14 text-right text-[11px] text-[color:var(--ws-text)]">{(m.utilization * 100).toFixed(1)}%</span>
                </li>
              ))}
            </ul>
          </HoodCard>
          {r.analysisReceipt && (
            <HoodCard title="Receipt" wide>
              <Row k="Solver" v={r.analysisReceipt.solver} />
              <Row k="Input hash" v={r.analysisReceipt.inputHash} mono />
              <Row k="Units" v={r.analysisReceipt.units} />
              {r.analysisReceipt.assumptions.length > 0 && <List title="Assumes" items={r.analysisReceipt.assumptions} />}
              {r.analysisReceipt.outOfScope.length > 0 && <List title="Not checked" items={r.analysisReceipt.outOfScope} tone="amber" />}
            </HoodCard>
          )}
          {r.warnings.length > 0 && <HoodCard title="Warnings" wide><List items={r.warnings} tone="amber" /></HoodCard>}
          {lastSweep && <HoodCard title="Last sweep" wide><SweepTable sweep={lastSweep} /></HoodCard>}
        </div>
      )}
    </section>
  );
}

export function HoodDesign({ id, onBack }: { id: string; onBack: () => void }) {
  return (
    <section aria-label="Under the hood" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-4 sm:p-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">UNDER THE HOOD</h1>
          <p className="mt-1 text-[13px] text-[color:var(--ws-muted)]">How this design got made — each iteration, the check that failed, the candidates and what changed.</p>
        </div>
        <button type="button" onClick={onBack} className="rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[12px] text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)]">Back to Build</button>
      </header>
      <LiveBuild id={id} embedded />
    </section>
  );
}

function HoodCard({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn('ws-glass ws-corners rounded-lg p-4', wide && 'lg:col-span-2')}>
      <h2 className="ws-label mb-2">{title}</h2>
      <dl className="space-y-1">{children}</dl>
    </div>
  );
}

function Row({ k, v, tone, mono }: { k: string; v: string; tone?: 'go' | 'red'; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <dt className="text-[color:var(--ws-muted)]">{k}</dt>
      <dd className={cn('ws-num truncate text-right', mono && 'text-[11px]', tone === 'go' ? 'text-[color:var(--ws-go)]' : tone === 'red' ? 'text-[color:var(--ws-red)]' : 'text-[color:var(--ws-text)]')}>{v}</dd>
    </div>
  );
}

function List({ title, items, tone }: { title?: string; items: string[]; tone?: 'amber' }) {
  return (
    <div className="pt-1">
      {title && <div className="ws-label mb-1">{title}</div>}
      <ul className={cn('list-disc space-y-0.5 pl-4 text-[12px] leading-relaxed', tone === 'amber' ? 'text-[color:var(--ws-amber)]' : 'text-[color:var(--ws-muted)]')}>
        {items.map((it, i) => <li key={i}>{it}</li>)}
      </ul>
    </div>
  );
}

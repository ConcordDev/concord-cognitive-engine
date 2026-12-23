'use client';

/**
 * ConKay's strip in the shell's lens bar (concept B: the bar belongs to the
 * lens) — a drawing title block. Every cell reads the workshop's real state:
 * the model on the table, what the solvers said about it, its units and the
 * workspace. Nothing on the table → no block.
 */

import { isBuildReport, type BuildReport } from '@/lib/conkay/build-report';
import { LensBarSlot } from '@/components/shell/LensBarSlot';
import { studyIsOnTable, viewportTitle } from '@/lib/conkay/viewport-state';
import type { WorkshopController } from './useWorkshopController';

type Tone = 'go' | 'fail' | 'idle';

/** What the checks cell says, from a build report or a fresh beam solve. */
export function checksCell(report: BuildReport | null, result: { pass: boolean; safetyCheck?: { stated?: boolean; pass: boolean | null } } | null, stale: boolean): { text: string; tone: Tone } {
  if (report) {
    if (report.verdict === 'fails') return { text: 'Fails', tone: 'fail' };
    if (report.verdict === 'passes_checked') return { text: `Passes · ${report.checked.length} checked`, tone: 'go' };
    return { text: 'Not checked', tone: 'idle' };
  }
  if (result && !stale) {
    const pass = result.safetyCheck?.stated && result.safetyCheck.pass !== null ? result.safetyCheck.pass : result.pass;
    return pass ? { text: 'Passes', tone: 'go' } : { text: 'Fails', tone: 'fail' };
  }
  if (result && stale) return { text: 'Out of date', tone: 'idle' };
  return { text: 'Not run', tone: 'idle' };
}

const TONE: Record<Tone, string> = { go: 'text-emerald-300', fail: 'text-rose-300', idle: 'text-stone-400' };

function Cell({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex min-w-0 flex-col justify-center border-l border-stone-300/15 px-3 first:border-l-0 ${className ?? ''}`}>
      <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-stone-400">{label}</span>
      <span className="truncate text-[12.5px] font-medium leading-tight">{children}</span>
    </div>
  );
}

export function ConKayBarStrip({ c }: { c: WorkshopController }) {
  const report = c.build?.report && isBuildReport(c.build.report) ? c.build.report : null;
  // The drawing is what's on the table — a design is labelled by its own
  // name, never the stale study behind it; a blank table has no block.
  const title = viewportTitle(c.table);
  if (!title) return null;

  const checks = checksCell(report, studyIsOnTable(c.table) ? c.result : null, c.ws.stale);
  const units = report ? Array.from(new Set(Object.values(report.units))).join(' · ') : 'mm · N · MPa';

  return (
    <LensBarSlot>
      <div
        data-testid="conkay-bar-strip"
        className="flex h-10 min-w-0 max-w-xl items-stretch rounded-md border border-stone-300/20 bg-[linear-gradient(rgba(242,118,46,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(242,118,46,0.05)_1px,transparent_1px)] bg-[length:10px_10px] text-stone-100"
      >
        <Cell label="Drawing" className="max-w-[14rem] capitalize">{title || 'ConKay model'}</Cell>
        <Cell label="Checks"><span className={TONE[checks.tone]} data-testid="conkay-bar-checks">{checks.text}</span></Cell>
        <Cell label="Units" className="hidden xl:flex">{units || '—'}</Cell>
        <Cell label="Workspace" className="hidden xl:flex max-w-[10rem]">{c.workspaceName}</Cell>
      </div>
    </LensBarSlot>
  );
}

export default ConKayBarStrip;

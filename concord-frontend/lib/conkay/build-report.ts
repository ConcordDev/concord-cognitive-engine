/**
 * The report a ConKay build returns (server/lib/conkay/build/report.js):
 * what a solver checked, what it only computed, and what nothing checked —
 * every value already in the person's own units.
 */
export interface BuildCheck {
  solver: string; target: string; targetName: string; status: string;
  check: string; pass: boolean; demand: string; capacity: string;
  utilization: number | null; basis: string | null; method?: string | null;
  /** The part (node id) this check is about, when it is about one part. */
  part?: string;
}
/** A value the person can change on a build, as written (their units). */
export interface BuildParameter {
  id: string; node: string; nodeName: string; label: string; value: string;
  dim: 'length' | 'force' | 'force_per_length' | 'ratio' | 'material' | string;
  options?: string[];
}
export type PartStatus = 'pass' | 'warn' | 'fail' | 'unchecked';
export interface BuildGap { target: string; targetName: string; solver?: string; domain?: string; reason: string; needs?: string | null }
export interface BuildComputed { solver: string; target: string; targetName: string; outputs?: Array<{ name: string; value: string }>; note?: string }
export interface BuildPart { id: string; name: string; kind: string; material?: string; shape?: string; children: BuildPart[] }
export interface BuildReport {
  verdict: 'fails' | 'passes_checked' | 'unchecked' | 'mismatch';
  headline: string;
  units: Record<string, string>;
  parts: BuildPart[];
  masses: Array<{ id: string; name: string; mass: string | null }>;
  checked: BuildCheck[];
  partStatus?: Record<string, PartStatus>;
  parameters?: BuildParameter[];
  computed: BuildComputed[];
  gaps: BuildGap[];
  questions: Array<{ ask: string; blocking: boolean; default?: string }>;
  assumptions: string[];
  sources: Array<{ for: string; book: string; section: string; url?: string }>;
  /** Parts that touch nothing, have no place, or sit inside each other. */
  layout?: { loose: Array<{ ids: string[]; names: string[] }>; stacked: Array<{ id: string }>; buried: Array<{ id: string }> };
  /** What Kay changed after the solvers found something wrong, and what still stands. */
  repair?: BuildRepair | null;
  /** The parts as real joined solids in CalculiX, or why that was not run. */
  deepCheck?: BuildDeepCheck | null;
}

export interface BuildRepair { found: string[]; remaining: string[]; solved: boolean; stopped: string; changes: string[]; blocker?: string }
export interface BuildDeepCheck {
  status: 'done' | 'not_run'; reason?: string; engine?: string; assumes?: string;
  frames?: Array<{ name: string; reason?: string; elements?: number; where?: string; seconds?: number; notes?: string[] }>;
}

export function isBuildReport(v: unknown): v is BuildReport {
  const r = v as BuildReport | null;
  return Boolean(r && typeof r === 'object' && Array.isArray(r.checked) && Array.isArray(r.gaps) && Array.isArray(r.parts));
}

/** What the solvers did when asked to size a build (server/lib/conkay/build/size.js). */
/** How sure the checks are: Monte Carlo over material, load and size scatter (server: build/uncertainty.js). */
export interface UncertaintyProbability { p: number; low: number; high: number; zeroFailures?: boolean }
export interface UncertaintyCheck {
  solver: string; target: string; check: string; basis: string | null;
  nominalUtilization: number;
  utilization: { p05: number; p50: number; p95: number };
  failures: number; probabilityNotMet: UncertaintyProbability;
  driver: { input: string; correlation: number } | null;
}
export interface UncertaintyRun {
  samples: number; seed: number; mode: string;
  probabilityAnyNotMet: UncertaintyProbability;
  checks: UncertaintyCheck[];
  inputs: Array<{ input: string; cov: number; distribution: string; source: string }>;
  warnings: string[]; method: string; assumption: string;
}
export interface BuildUncertainty { asWritten: UncertaintyRun; withoutSafetyFactors: UncertaintyRun | null }

export interface BuildSizing {
  feasible: boolean;
  evaluations: number;
  before: { mass: number; feasible: boolean };
  after?: { mass: number; worstUtilization: number };
  changes?: Array<{ id: string; label: string; from: string; to: string; atBound: string | null }>;
  binding?: Array<{ check: string; target: string; utilization: number }>;
  failingAtLimits?: Array<{ check: string; target: string; utilization: number }>;
  message?: string;
  method?: string;
}

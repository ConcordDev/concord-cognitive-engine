'use client';

/* eslint-disable react-hooks/exhaustive-deps */

/**
 * MetricsAndAlerts — Datadog-style time-series metric charts plus
 * threshold alert rules.
 *
 * Wires the `debug` domain macros:
 *   metric-record · metric-series · alert-create · alert-list ·
 *   alert-update · alert-delete
 *
 * Metric samples are captured from real browser/runtime values
 * (performance.memory, navigation timing) — never seeded.
 */

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { useDebugProject } from './ProjectContext';
import { ChartKit } from '@/components/viz';
import {
  BellRing,
  Gauge,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

interface MetricPoint {
  at: string;
  value: number;
  max?: number;
  min?: number;
}
interface MetricStats {
  count: number;
  avg: number;
  min: number;
  max: number;
  latest: number;
}
interface AlertRule {
  id: string;
  name: string;
  kind?: 'metric' | 'issue' | 'regression';
  channel?: string;
  metric?: string;
  op?: string;
  threshold?: number;
  severity: 'critical' | 'warning' | 'info';
  enabled: boolean;
  state: 'ok' | 'alerting';
  triggerCount: number;
  lastTriggeredAt: string | null;
  lastValue: number | null;
}

// FIX-debug-005: the alert-rule form's state lives in this component,
// so every keystroke used to re-render the recharts area chart below —
// heavy lag under load, with keystrokes visibly landing late or in the
// wrong field. The chart is memoized and fed stable props, so form
// typing no longer re-renders it; it redraws only when the series data
// or the active metric actually changes.
const MemoChartKit = memo(ChartKit);

type PerfMemory = { usedJSHeapSize?: number };

// Capture genuine runtime metric values from the browser.
function sampleRuntime(): Array<{ metric: string; value: number; unit: string }> {
  const out: Array<{ metric: string; value: number; unit: string }> = [];
  const mem = (performance as Performance & { memory?: PerfMemory }).memory;
  if (mem?.usedJSHeapSize != null) {
    out.push({
      metric: 'heap_used_mb',
      value: Math.round((mem.usedJSHeapSize / 1048576) * 100) / 100,
      unit: 'MB',
    });
  }
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav) {
    out.push({
      metric: 'page_load_ms',
      value: Math.round(nav.duration),
      unit: 'ms',
    });
  }
  // Macro round-trip latency is captured by the caller and appended.
  return out;
}

export function MetricsAndAlerts() {
  const { projectId } = useDebugProject();
  const [metricNames, setMetricNames] = useState<string[]>([]);
  const [activeMetric, setActiveMetric] = useState('');
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [stats, setStats] = useState<MetricStats | null>(null);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [ruleForm, setRuleForm] = useState({
    name: '',
    kind: 'metric' as 'metric' | 'issue' | 'regression',
    metric: '',
    op: '>',
    threshold: '',
    severity: 'warning',
  });
  const [testNote, setTestNote] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Stable chart props (FIX-debug-005): rebuilt only when the series
  // or the active metric changes, never on rule-form keystrokes.
  const chartData = useMemo(
    () =>
      points.map((p) => ({
        t: new Date(p.at).toLocaleTimeString(),
        value: p.value,
        max: p.max ?? p.value,
      })),
    [points],
  );
  const chartSeries = useMemo(
    () => [
      { key: 'value', label: activeMetric || 'value', color: '#3b82f6' },
      { key: 'max', label: 'bucket max', color: '#f59e0b' },
    ],
    [activeMetric],
  );

  const loadSeries = useCallback(async (metric: string) => {
    const r = await lensRun('debug', 'metric-series', {
      projectId,
      metric: metric || undefined,
      buckets: 40,
    });
    if (r.data?.ok && r.data.result) {
      const names = r.data.result.metrics || [];
      setMetricNames(names);
      setPoints(r.data.result.points || []);
      setStats(r.data.result.stats || null);
      // The server answers an unnamed request with the metric list only,
      // so a first mount with no active metric would render "No samples
      // yet" over data that exists. Open on the first metric instead —
      // refresh re-runs with it named (the Datadog/Grafana shape).
      if (!metric && names.length > 0) setActiveMetric(names[0]);
    }
  }, [projectId]);

  const loadRules = useCallback(async () => {
    const r = await lensRun('debug', 'alert-list', { projectId });
    if (r.data?.ok && r.data.result) setRules(r.data.result.rules || []);
  }, [projectId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    await Promise.all([loadSeries(activeMetric), loadRules()]);
    setLoading(false);
  }, [activeMetric, loadSeries, loadRules]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Record a fresh runtime sample, then reload the series.
  const captureSample = useCallback(async () => {
    setBusy(true);
    setError(null);
    const t0 = performance.now();
    const probe = await lensRun('debug', 'alert-list', { projectId });
    const latency = Math.round(performance.now() - t0);
    const samples = sampleRuntime();
    samples.push({ metric: 'macro_latency_ms', value: latency, unit: 'ms' });
    let lastBreach = 0;
    for (const sm of samples) {
      const r = await lensRun('debug', 'metric-record', { ...sm, projectId });
      if (r.data?.ok && Array.isArray(r.data.result?.breaches)) {
        lastBreach += r.data.result.breaches.length;
      }
    }
    setBusy(false);
    if (!probe.data?.ok) setError('runtime probe failed');
    if (lastBreach > 0) setError(`${lastBreach} alert rule(s) breached`);
    const next = activeMetric || samples[0]?.metric || '';
    if (next !== activeMetric) setActiveMetric(next);
    else refresh();
  }, [activeMetric, refresh, projectId]);

  const resetRuleForm = useCallback(() => {
    setRuleForm({ name: '', kind: 'metric', metric: '', op: '>', threshold: '', severity: 'warning' });
    setEditingId(null);
    setError(null);
  }, []);

  const createRule = useCallback(async () => {
    // The note under the form names the missing field while the form
    // is incomplete (FIX-debug-003); these guards are the backstop and
    // answer in words instead of returning silently.
    if (!ruleForm.name.trim()) { setError('Rule name required'); return; }
    if (ruleForm.kind === 'metric' && !ruleForm.metric.trim()) { setError('Metric required'); return; }
    if (ruleForm.kind === 'metric' && ruleForm.threshold === '') { setError('Numeric threshold required'); return; }
    setBusy(true);
    const r = await lensRun('debug', 'alert-create', {
      projectId,
      name: ruleForm.name,
      kind: ruleForm.kind,
      ...(ruleForm.kind === 'metric'
        ? { metric: ruleForm.metric, op: ruleForm.op, threshold: Number(ruleForm.threshold) }
        : {}),
      severity: ruleForm.severity,
    });
    setBusy(false);
    if (r.data?.ok) {
      resetRuleForm();
      loadRules();
    } else {
      setError(r.data?.error || 'Rule create failed');
    }
  }, [ruleForm, loadRules, projectId, resetRuleForm]);

  // Edit an existing rule in place (FIX-debug-012): alert-update has
  // always accepted name / threshold / op / severity — the panel only
  // ever sent `enabled`. Metric and kind are create-only server-side,
  // so they render read-only while editing.
  const startEditRule = useCallback((rule: AlertRule) => {
    setEditingId(rule.id);
    setRuleForm({
      name: rule.name,
      kind: rule.kind || 'metric',
      metric: rule.metric || '',
      op: rule.op || '>',
      threshold: rule.threshold != null ? String(rule.threshold) : '',
      severity: rule.severity,
    });
  }, []);

  const saveRule = useCallback(async () => {
    if (!editingId) return;
    if (!ruleForm.name.trim()) { setError('Rule name required'); return; }
    if (ruleForm.kind === 'metric' && ruleForm.threshold === '') { setError('Numeric threshold required'); return; }
    setBusy(true);
    const r = await lensRun('debug', 'alert-update', {
      id: editingId,
      name: ruleForm.name,
      severity: ruleForm.severity,
      ...(ruleForm.kind === 'metric'
        ? { op: ruleForm.op, threshold: Number(ruleForm.threshold) }
        : {}),
    });
    setBusy(false);
    if (r.data?.ok) {
      resetRuleForm();
      loadRules();
    } else {
      setError(r.data?.error || 'Rule update failed');
    }
  }, [editingId, ruleForm, loadRules, resetRuleForm]);

  const clearSamples = useCallback(async () => {
    if (!activeMetric) return;
    const r = await lensRun('debug', 'metric-clear', { projectId, metric: activeMetric });
    if (r.data?.ok) refresh();
    else setError(r.data?.error || 'Clear failed');
  }, [activeMetric, projectId, refresh]);

  const testRule = useCallback(async (rule: AlertRule) => {
    setTestNote(null);
    const r = await lensRun('debug', 'alert-test', { id: rule.id });
    if (r.data?.ok) {
      setTestNote(`Test notification for "${rule.name}" sent — check your bell.`);
    } else {
      setError(r.data?.error || 'Test notification failed');
    }
  }, []);

  const toggleRule = useCallback(
    async (rule: AlertRule) => {
      const r = await lensRun('debug', 'alert-update', {
        id: rule.id,
        enabled: !rule.enabled,
      });
      if (r.data?.ok) loadRules();
    },
    [loadRules]
  );

  const deleteRule = useCallback(
    async (id: string) => {
      const r = await lensRun('debug', 'alert-delete', { id });
      if (r.data?.ok) loadRules();
    },
    [loadRules]
  );

  const alertingCount = rules.filter((r) => r.state === 'alerting' && r.enabled).length;

  return (
    <div className="space-y-5">
      {/* ── Time-series charts ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold flex items-center gap-2">
            <Gauge className="w-4 h-4 text-neon-blue" /> Time-Series Metrics
          </h3>
          <div className="flex items-center gap-2">
            <button
              onClick={captureSample}
              disabled={busy}
              className="text-xs px-2 py-1 rounded bg-neon-blue/10 border border-neon-blue/30 text-neon-blue hover:bg-neon-blue/20 flex items-center gap-1 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
              Sample Runtime
            </button>
            <button
              onClick={refresh}
              className="text-xs text-neon-cyan hover:underline flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
        </div>

        {metricNames.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            {metricNames.map((m) => (
              <button
                key={m}
                onClick={() => setActiveMetric(m)}
                className={`text-[11px] px-2 py-1 rounded font-mono border ${
                  activeMetric === m
                    ? 'bg-neon-blue/15 border-neon-blue/40 text-neon-blue'
                    : 'bg-lattice-surface border-lattice-border text-gray-400 hover:text-white'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="text-center py-8 text-gray-400 text-sm flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading...
          </div>
        ) : points.length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-sm border border-dashed border-lattice-border rounded-lg">
            <Gauge className="w-7 h-7 mx-auto mb-2 opacity-40" />
            No samples yet — click &ldquo;Sample Runtime&rdquo;
          </div>
        ) : (
          <>
            {stats && (
              <div className="grid grid-cols-5 gap-2">
                {[
                  ['Latest', stats.latest],
                  ['Avg', stats.avg],
                  ['Min', stats.min],
                  ['Max', stats.max],
                  ['Samples', stats.count],
                ].map(([label, v]) => (
                  <div key={label} className="p-2 bg-lattice-deep rounded text-center">
                    <p className="text-sm font-bold text-neon-blue">{String(v)}</p>
                    <p className="text-[10px] text-gray-400">{label}</p>
                  </div>
                ))}
              </div>
            )}
            <MemoChartKit
              kind="area"
              height={220}
              data={chartData}
              xKey="t"
              series={chartSeries}
            />
            <div className="flex justify-end">
              <StickyDeleteConfirm
                onConfirm={clearSamples}
                armLabel={`Clear ${activeMetric} samples`}
                confirmLabel="Clear samples?"
                armAriaLabel={`Clear ${activeMetric} samples`}
                confirmAriaLabel="Confirm clear samples"
                className="text-[11px] px-2 py-1 rounded border border-red-500/30 text-red-300 hover:bg-red-500/10"
              />
            </div>
          </>
        )}
      </div>

      {/* ── Alert rules ── */}
      <div className="space-y-3 pt-2 border-t border-white/5">
        <h3 className="font-semibold flex items-center gap-2">
          <BellRing className={`w-4 h-4 ${alertingCount > 0 ? 'text-red-400' : 'text-gray-400'}`} />
          Alert Rules
          {alertingCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400">
              {alertingCount} alerting
            </span>
          )}
        </h3>

        {/* Create rule */}
        <div className="bg-lattice-deep rounded-lg p-3 border border-lattice-border grid grid-cols-2 md:grid-cols-6 gap-2">
          <input
            name="ruleName"
            aria-label="Rule name"
            value={ruleForm.name}
            onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Rule name"
            className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs md:col-span-2"
          />
          <select
            name="ruleKind"
            aria-label="Rule kind"
            value={ruleForm.kind}
            onChange={(e) => setRuleForm((f) => ({ ...f, kind: e.target.value as typeof ruleForm.kind }))}
            className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs disabled:opacity-50"
            title={editingId ? 'Kind is fixed at creation' : 'What fires this rule'}
            disabled={!!editingId}
          >
            <option value="metric">Metric threshold</option>
            <option value="issue">New issue arrives</option>
            <option value="regression">Issue regresses</option>
          </select>
          {ruleForm.kind === 'metric' && (
            <>
              <input
                name="ruleMetric"
                aria-label="Metric name"
                value={ruleForm.metric}
                onChange={(e) => setRuleForm((f) => ({ ...f, metric: e.target.value }))}
                placeholder="metric"
                list="debug-metric-names"
                disabled={!!editingId}
                title={editingId ? 'Metric is fixed at creation' : undefined}
                className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs font-mono disabled:opacity-50"
              />
              <datalist id="debug-metric-names">
                {metricNames.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <select
                name="ruleOperator"
                aria-label="Comparison operator"
                value={ruleForm.op}
                onChange={(e) => setRuleForm((f) => ({ ...f, op: e.target.value }))}
                className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs font-mono"
              >
                {['>', '>=', '<', '<=', '=='].map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
              <input
                name="ruleThreshold"
                aria-label="Threshold"
                value={ruleForm.threshold}
                onChange={(e) => setRuleForm((f) => ({ ...f, threshold: e.target.value }))}
                placeholder="threshold"
                type="number"
                className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs font-mono"
              />
            </>
          )}
          <select
            name="ruleSeverity"
            aria-label="Rule severity"
            value={ruleForm.severity}
            onChange={(e) => setRuleForm((f) => ({ ...f, severity: e.target.value }))}
            className="px-2 py-1.5 bg-lattice-surface border border-lattice-border rounded text-xs"
          >
            <option value="critical">critical</option>
            <option value="warning">warning</option>
            <option value="info">info</option>
          </select>
          <p className="text-[10px] text-gray-500 md:col-span-6">
            Fires to <span className="text-gray-300">Concord notifications</span> (your bell) —
            metric rules notify when the threshold is crossed, not on every breaching sample.
          </p>
          <button
            onClick={editingId ? saveRule : createRule}
            disabled={busy || !ruleForm.name.trim() || (ruleForm.kind === 'metric' && !ruleForm.metric.trim()) || (ruleForm.kind === 'metric' && ruleForm.threshold === '')}
            className="px-3 py-1.5 text-xs rounded bg-neon-purple/15 border border-neon-purple/30 text-neon-purple-bright hover:bg-neon-purple/25 disabled:opacity-50 flex items-center justify-center gap-1 md:col-span-6"
          >
            <Plus className="w-3 h-3" /> {editingId ? 'Save changes' : 'Create Alert Rule'}
          </button>
          {editingId && (
            <button
              onClick={resetRuleForm}
              className="px-3 py-1.5 text-xs rounded border border-lattice-border text-gray-300 hover:text-white md:col-span-6"
            >
              Cancel edit
            </button>
          )}
          {(() => {
            const missing: string[] = [];
            if (!ruleForm.name.trim()) missing.push('a rule name');
            if (ruleForm.kind === 'metric' && !editingId && !ruleForm.metric.trim()) missing.push('a metric');
            if (ruleForm.kind === 'metric' && ruleForm.threshold === '') missing.push('a threshold');
            return missing.length > 0 ? (
              <p role="note" className="text-[11px] text-gray-400 md:col-span-6">
                Add {missing.join(', ')} to {editingId ? 'save the rule' : 'create the rule'}.
                {editingId ? ' Metric and kind are fixed at creation.' : ''}
              </p>
            ) : null;
          })()}
        </div>
        {testNote && <p className="text-xs text-neon-green">{testNote}</p>}

        {error && <p className="text-xs text-red-400">{error}</p>}

        {/* Rule list */}
        {rules.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-4">No alert rules configured</p>
        ) : (
          <div className="space-y-2">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className={`flex items-center gap-3 rounded-lg border p-2.5 ${
                  rule.state === 'alerting' && rule.enabled
                    ? 'border-red-500/30 bg-red-500/[0.05]'
                    : 'border-lattice-border bg-lattice-deep'
                }`}
              >
                <button
                  onClick={() => toggleRule(rule)}
                  title={rule.enabled ? 'Disable' : 'Enable'}
                  className={`w-9 h-5 rounded-full shrink-0 relative transition-colors ${
                    rule.enabled ? 'bg-neon-green/40' : 'bg-gray-600/40'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${
                      rule.enabled ? 'left-4' : 'left-0.5'
                    }`}
                  />
                </button>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-gray-200 truncate">{rule.name}</p>
                  <p className="text-[10px] text-gray-400 font-mono">
                    {(rule.kind || 'metric') === 'metric'
                      ? `${rule.metric} ${rule.op} ${rule.threshold}`
                      : (rule.kind === 'regression' ? 'on regression' : 'on new issue')}
                    {' · '}bell
                  </p>
                </div>
                <button
                  onClick={() => startEditRule(rule)}
                  className="px-2 py-1 rounded text-[10px] border border-lattice-border text-gray-300 hover:text-white shrink-0 flex items-center gap-1"
                  title="Edit this rule's name, threshold, operator and severity"
                >
                  <Pencil className="w-3 h-3" /> Edit
                </button>
                <button
                  onClick={() => testRule(rule)}
                  className="px-2 py-1 rounded text-[10px] border border-lattice-border text-gray-300 hover:text-white shrink-0"
                  title="Send a test notification through this rule's channel"
                >
                  Test
                </button>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded ${
                    rule.severity === 'critical'
                      ? 'bg-red-500/20 text-red-400'
                      : rule.severity === 'warning'
                        ? 'bg-yellow-500/20 text-yellow-400'
                        : 'bg-neon-blue/20 text-neon-blue'
                  }`}
                >
                  {rule.severity}
                </span>
                <div className="text-right shrink-0">
                  <p
                    className={`text-[10px] ${
                      rule.state === 'alerting' && rule.enabled
                        ? 'text-red-400'
                        : 'text-neon-green'
                    }`}
                  >
                    {rule.enabled ? rule.state : 'disabled'}
                  </p>
                  <p className="text-[10px] text-gray-400">
                    {rule.triggerCount}× fired
                    {rule.lastValue != null && ` · last ${rule.lastValue}`}
                  </p>
                </div>
                {/* FIX-debug-002: was an immediate delete behind the
                    trash icon — the two-step confirm now stands here. */}
                <StickyDeleteConfirm
                  onConfirm={() => deleteRule(rule.id)}
                  armLabel={<Trash2 className="w-3.5 h-3.5" />}
                  armAriaLabel="Delete"
                  confirmAriaLabel="Confirm delete"
                  cancelAriaLabel="Cancel delete"
                  className="p-1 rounded text-red-400 hover:bg-red-400/10 shrink-0"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

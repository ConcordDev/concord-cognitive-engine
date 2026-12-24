'use client';
/** The Lab's records and the one way to change them. Every screen reads this and nothing here is invented. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export interface DesignLink { product: string; id: string; version: string | number; name?: string }
export interface Entry {
  id: string; title: string; body: string; status: string; project?: string; tags?: string[]; revisions?: unknown[]; author?: string; mine?: boolean; canWitness?: boolean; sealHolds?: boolean | null;
  signedBy?: string | null; signedAt?: string | null; witnessedBy?: string | null; witnessedAt?: string | null; witness?: string | null; witnessRequestedAt?: string | null; witnessRequestedNote?: string | null;
  contentHash?: string; warnings?: string[]; sourceLink?: DesignLink | null; runId?: string; addenda?: { text: string; by: string; at: string }[]; createdAt?: string; updatedAt?: string;
}
export interface Step {
  order: number; text: string; durationMinutes?: number; critical?: boolean; why?: string; measure?: { quantity: string; share: number; label: string };
  done?: boolean; skipped?: boolean; skipReason?: string; reading?: string; at?: string; amended?: { was: string; reason: string; at: string }[]; finding?: string; agrees?: boolean; danger?: string | null;
}
export interface Protocol { id: string; name: string; category: string; description?: string; version: number; steps: Step[]; totalMinutes?: number; history?: unknown[]; warnings?: string[]; sourceLink?: DesignLink | null }
export interface SafetyRecord { checks: { label: string; confirmed: boolean }[]; allConfirmed: boolean; confirmedBy: string; at: string }
export interface Point { x: number; y: number; struck?: boolean }
export interface Run {
  id: string; kind?: string; name: string; protocolId?: string; protocolName?: string; protocolVersion?: number; steps: Step[]; currentStep: number; status?: string; startedAt?: string; stepStartedAt?: string; completedAt?: string;
  sourceLink?: DesignLink | null; warnings?: string[]; safetyChecks?: SafetyRecord | null; pageId?: string; used?: { itemId: string; name: string; lot: string | null; amount: number; unit: string; step: number }[]; points?: Point[]; axes?: { x: string; y: string };
  instrument?: string; headers?: string[]; records?: Record<string, unknown>[]; recordCount?: number; numericColumns?: string[]; summary?: Record<string, { n: number; min: number; max: number; mean: number }>; importedAt?: string;
}
export interface Hazards { found: boolean; classified?: boolean; compound: string; pictograms: { code: string; name: string }[]; signalWord: string | null; hazardStatements: string[]; precautions?: string[]; sources?: string[]; source: string; retrievedAt: string; url?: string }
export interface Item { id: string; name: string; quantity: number; unit: string; location: string; expiry?: string | null; expiryStatus?: string; daysToExpiry?: number | null; lowStock?: boolean; lowThreshold?: number; lot?: string; catalogNumber?: string; vendor?: string; hazard?: string; safety?: Hazards | null }
export interface Org { orgId: string; name: string; tier: string; memberCount?: number; description?: string }
export type Act = (action: string, params: Record<string, unknown>, okMsg?: string) => Promise<any | null>;

/** Records a shared bench keeps in common. Runs stay with the person who did them. */
const SHARED = /^(notebook-(list|create|update|delete|sign|witness-request|addendum)|protocol-(list|create|revise|run)|validate-protocol|inventory-|run-use-stock|run-write-up|safety-lookup)/;
const OFFLINE = 'Concord could not be reached. Check your connection and try again.';
export const plainError = (d?: { message?: string | null; error?: string | null } | null) => {
  const s = d?.message || d?.error || 'That did not go through. Try again.';
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};
const none = { entries: [] as Entry[], protocols: [] as Protocol[], runs: [] as Run[], items: [] as Item[] };

export function useBench() {
  const [bench, setBench] = useState('');
  const [data, setData] = useState(none);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [inbox, setInbox] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const at = bench ? { orgId: bench } : {};
    const got = await Promise.all([
      lensRun('lab', 'notebook-list', at), lensRun('lab', 'protocol-list', at), lensRun('lab', 'run-list', {}),
      lensRun('lab', 'inventory-list', at), lensRun('lab', 'org-list-mine', {}), lensRun('lab', 'notebook-witness-inbox', {}),
    ]);
    if (turn !== latest.current) return; // a newer bench was chosen while this one loaded
    const [nb, pr, rn, inv, og, wit] = got.map((r) => r.data?.result || {}) as any[];
    const refused = got.slice(0, 4).find((r) => r.data && r.data.ok === false)?.data;
    const out = /auth|sign.?in|log.?in|anon/i.test(`${refused?.error || ''}`);
    setSignedOut(out);
    if (refused && !out) setError(plainError(refused));
    setData({ entries: nb.entries || [], protocols: pr.protocols || [], runs: rn.runs || [], items: inv.items || [] });
    setOrgs(og.labs || []);
    setInbox(wit.entries || []);
    setReady(true);
  }, [bench]);
  useEffect(() => { load().catch(() => { setError(OFFLINE); setReady(true); }); }, [load]);

  const act: Act = useCallback(async (action, params, okMsg) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await lensRun('lab', action, bench && SHARED.test(action) ? { orgId: bench, ...params } : params);
      if (!r.data?.ok) { setError(plainError(r.data)); return null; }
      if (okMsg) setNotice(okMsg);
      await load().catch(() => {});
      return r.data.result ?? {};
    } catch { setError(OFFLINE); return null; } finally { setBusy(false); }
  }, [bench, load]);

  const org = orgs.find((o) => o.orgId === bench) || null;
  return {
    ...data, orgs, org, inbox, ready, signedOut, busy, error, notice, setError, setNotice, act,
    chooseBench: useCallback((id: string) => { setReady(false); setBench(id); }, []),
    /** A guest reads a shared bench; everyone writes on their own. */
    canWrite: !bench || (org ? org.tier !== 'guest' : false),
    /** The lead of a shared bench keeps its protocols. */
    canEditProtocols: !bench || org?.tier === 'pi',
  };
}
export type BenchState = ReturnType<typeof useBench>;
export const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

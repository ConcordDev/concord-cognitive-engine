'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, type Activity, type AuditEvent, type Credit, type Dashboard, type Factor, type Project, type Rec, type Supplier, type Target, type UpdateRow } from './data';

export interface Ice {
  factors: Factor[]; provenance: string; links?: { hub?: string; grid?: string }; activities: Activity[]; dashboard: Dashboard | null;
  credits: Credit[]; recs: Rec[]; targets: Target[]; projects: Project[]; suppliers: Supplier[]; audit: AuditEvent[]; updates: UpdateRow[];
}
const EMPTY: Ice = { factors: [], provenance: '', activities: [], dashboard: null, credits: [], recs: [], targets: [], projects: [], suppliers: [], audit: [], updates: [] };
/** Does one thing, reloads, and says how it went. Resolves true only when the server said yes. */
export type Act = (fn: () => Promise<string>) => Promise<boolean>;

export function useIce() {
  const [data, setData] = useState<Ice>(EMPTY);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [failure, setFailure] = useState('');
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const once = useRef(false);

  const load = useCallback(async () => {
    try {
      const [f, a, d, o, r, t, p, su, au, up] = await Promise.all([
        ask<{ factors: Factor[]; provenance?: string; links?: Ice['links'] }>('emission-factors-list'), ask<{ activities: Activity[] }>('activities-list'), ask<Dashboard>('dashboard-summary'),
        ask<{ offsets: Credit[] }>('offsets-list'), ask<{ recs: Rec[] }>('recs-list'), ask<{ targets: Target[] }>('targets-list'), ask<{ projects: Project[] }>('projects-list'),
        ask<{ suppliers: Supplier[] }>('suppliers-list'), ask<{ events: AuditEvent[] }>('audit-trail'), ask<{ rows: UpdateRow[] }>('factor-updates'),
      ]);
      setData({ factors: f.factors, provenance: f.provenance ?? '', links: f.links, activities: a.activities, dashboard: d, credits: o.offsets, recs: r.recs, targets: t.targets, projects: p.projects, suppliers: su.suppliers, audit: au.events, updates: up.rows });
      setState('ready'); once.current = true;
    } catch (e) {
      if (once.current) throw e; // a refresh that fails leaves what is on screen alone
      setFailure((e as Error).message); setState('failed');
    }
  }, []);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const act: Act = useCallback(async (fn) => {
    setSaid(null);
    let text: string;
    try { text = await fn(); } catch (e) { setSaid({ text: (e as Error).message, bad: true }); return false; }
    try { await load(); setSaid({ text }); } catch { setSaid({ text: `${text} The page could not refresh; reload to see it.` }); }
    return true;
  }, [load]);
  const retry = () => { setState('loading'); void load(); };
  return { ...data, state, failure, retry, said, setSaid, act };
}

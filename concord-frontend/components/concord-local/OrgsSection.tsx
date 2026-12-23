'use client';

/**
 * OrgsSection — Settings → Local files, orgs & cohorts (schools /
 * teams). Membership is granted by an owner/admin naming a user id;
 * there is no self-join. Org policy caps can only restrict Concord
 * Local further. Classroom assignments and packs can be scoped to an
 * org/cohort server-side; this section manages the people model.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FOCUS_RING } from './HelpSection';
import type { FetchFn } from './model';
import {
  canManageMembers,
  canTeach,
  describeOrgCaps,
  normalizeOrgs,
  type LocalOrg,
} from './orgs-model';

const BTN =
  `min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`;
const INPUT =
  `min-h-[44px] w-full min-w-0 rounded-lg border border-lattice-border bg-black/30 px-3 text-sm text-slate-100 ${FOCUS_RING}`;
const LABEL = 'block text-sm font-medium text-slate-200';

export default function OrgsSection({ fetchFn }: { fetchFn?: FetchFn }) {
  const doFetch: FetchFn = fetchFn ?? ((...args: Parameters<FetchFn>) => fetch(...args));
  const [orgs, setOrgs] = useState<LocalOrg[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [memberDraft, setMemberDraft] = useState<Record<string, { userId: string; role: string }>>({});
  const [cohortDraft, setCohortDraft] = useState<Record<string, string>>({});
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await doFetch('/api/local/orgs', { credentials: 'include' });
      if (res.status === 404) { if (mountedRef.current) setState('unavailable'); return; }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'Could not load orgs.');
      if (!mountedRef.current) return;
      setOrgs(normalizeOrgs(data));
      setState('ready');
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not load orgs.');
      setState('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (label: string, fn: () => Promise<void>) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await fn();
      await load();
      if (mountedRef.current) setNotice(label);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [load]);

  const post = useCallback(async (path: string, body: Record<string, unknown>) => {
    const res = await doFetch(path, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `Request failed (${res.status}).`);
    return data;
  }, [doFetch]);

  return (
    <section aria-labelledby="concord-local-orgs-h" className="min-w-0 space-y-3" data-testid="orgs-section">
      <h3 id="concord-local-orgs-h" className="text-base font-semibold text-slate-100">
        Orgs &amp; cohorts
      </h3>
      <p className="break-words text-sm text-slate-400">
        Schools and teams: members with roles (owner, admin, teacher, member), cohorts
        (classes), and policy caps that can only restrict local access further.
        Membership is granted by an owner/admin — there is no self-join.
      </p>
      {state === 'loading' && <p className="text-sm text-slate-400">Loading orgs…</p>}
      {state === 'unavailable' && (
        <p className="text-sm text-slate-400">Orgs are not available on this server yet.</p>
      )}
      {error && <p role="alert" className="break-words text-sm text-rose-200">{error}</p>}
      {notice && <p aria-live="polite" className="break-words text-sm text-cyan-200">{notice}</p>}
      {state === 'ready' && orgs.length === 0 && (
        <p className="text-sm text-slate-400">You are not in any org yet. Create one below.</p>
      )}
      {orgs.map((org) => (
        <div key={org.id} className="min-w-0 rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4">
          <p className="break-words text-sm font-semibold text-slate-100">
            {org.name} <span className="font-normal text-slate-400">· you are {org.myRole ?? 'not a member'} · {org.members.length} member(s)</span>
          </p>
          {describeOrgCaps(org) && (
            <p className="mt-1 break-words text-xs text-amber-200">{describeOrgCaps(org)}</p>
          )}
          <ul className="mt-2 space-y-1 text-sm text-slate-300">
            {org.members.map((m) => (
              <li key={m.userId} className="break-words">{m.userId} — {m.role}</li>
            ))}
          </ul>
          {org.cohorts.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm text-slate-300">
              {org.cohorts.map((c) => (
                <li key={c.id} className="break-words">
                  Cohort {c.name}: {c.memberIds.length} member(s){c.amMember ? ' · you are in it' : ''}
                </li>
              ))}
            </ul>
          )}
          {canManageMembers(org) && (
            <form
              className="mt-3 grid min-w-0 gap-2 sm:grid-cols-[1fr_auto_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                const draft = memberDraft[org.id] ?? { userId: '', role: 'member' };
                void act(`Member ${draft.userId} set to ${draft.role} in ${org.name}.`, async () => {
                  await post(`/api/local/orgs/${org.id}/members`, { memberId: draft.userId, role: draft.role });
                });
              }}
            >
              <label className={LABEL}>
                <span className="sr-only">User id to add to {org.name}</span>
                <input
                  className={INPUT} placeholder="User id" required
                  value={memberDraft[org.id]?.userId ?? ''}
                  onChange={(e) => setMemberDraft((d) => ({ ...d, [org.id]: { userId: e.target.value, role: d[org.id]?.role ?? 'member' } }))}
                />
              </label>
              <label className={LABEL}>
                <span className="sr-only">Role in {org.name}</span>
                <select
                  className={INPUT}
                  value={memberDraft[org.id]?.role ?? 'member'}
                  onChange={(e) => setMemberDraft((d) => ({ ...d, [org.id]: { userId: d[org.id]?.userId ?? '', role: e.target.value } }))}
                >
                  <option value="member">member</option>
                  <option value="teacher">teacher</option>
                  <option value="admin">admin</option>
                </select>
              </label>
              <button type="submit" className={BTN} disabled={busy}>Add / set role</button>
            </form>
          )}
          {canTeach(org) && (
            <form
              className="mt-2 grid min-w-0 gap-2 sm:grid-cols-[1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                const name = cohortDraft[org.id] ?? '';
                void act(`Cohort ${name} created in ${org.name}.`, async () => {
                  await post(`/api/local/orgs/${org.id}/cohorts`, { name, memberIds: [] });
                  setCohortDraft((d) => ({ ...d, [org.id]: '' }));
                });
              }}
            >
              <label className={LABEL}>
                <span className="sr-only">New cohort name in {org.name}</span>
                <input
                  className={INPUT} placeholder="New cohort (class) name" required
                  value={cohortDraft[org.id] ?? ''}
                  onChange={(e) => setCohortDraft((d) => ({ ...d, [org.id]: e.target.value }))}
                />
              </label>
              <button type="submit" className={BTN} disabled={busy}>Create cohort</button>
            </form>
          )}
        </div>
      ))}
      <form
        className="grid min-w-0 gap-2 sm:grid-cols-[1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void act(`Org ${newOrgName} created — you are its owner.`, async () => {
            await post('/api/local/orgs', { name: newOrgName });
            setNewOrgName('');
          });
        }}
      >
        <label className={LABEL}>
          <span className="sr-only">New org name</span>
          <input
            className={INPUT} placeholder="New org name (school, team…)" required
            value={newOrgName} onChange={(e) => setNewOrgName(e.target.value)}
          />
        </label>
        <button type="submit" className={BTN} disabled={busy}>Create org</button>
      </form>
    </section>
  );
}

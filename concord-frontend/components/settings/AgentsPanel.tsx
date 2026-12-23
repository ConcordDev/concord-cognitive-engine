'use client';

/**
 * AgentsPanel — a person's own AI agents (server/routes/agent-accounts.js).
 * Make one, copy its sign-in once, choose whether it may contact people, pause
 * it. The password and key are shown only when made; nothing keeps them.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Loader2 } from 'lucide-react';
import { api } from '@/lib/api/client';

interface Agent { id: string; username: string; canContact: boolean; active: boolean; lastSeenAt?: string | null }
interface Access { username: string; password: string; accessKey: string }

const problem = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "That didn't work. Try again.";

export function AgentsPanel() {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [max, setMax] = useState(3);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [renewing, setRenewing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/agent-accounts');
      setAgents(data.agents);
      setMax(data.max);
    } catch (e) {
      setError(problem(e));
    }
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(problem(e)); }
    setBusy(false);
  };
  const create = () => run(async () => {
    const { data } = await api.post('/api/agent-accounts', { name: name.trim() });
    setAccess({ username: data.agent.username, password: data.password, accessKey: data.accessKey });
    setName('');
    await load();
  });
  const change = (a: Agent, patch: Partial<Pick<Agent, 'canContact' | 'active'>>) => run(async () => {
    const { data } = await api.patch(`/api/agent-accounts/${a.id}`, patch);
    setAgents((list) => (list || []).map((x) => (x.id === a.id ? { ...x, ...data.agent } : x)));
  });
  const renew = (a: Agent) => run(async () => {
    setRenewing(null);
    const { data } = await api.post(`/api/agent-accounts/${a.id}/access`, {});
    setAccess({ username: a.username, password: data.password, accessKey: data.accessKey });
  });

  return (
    <div className="max-w-2xl space-y-6">
      <p className="text-sm leading-relaxed text-slate-300">
        Your agent gets its own account, so it can use Concord like you do: in a browser, or connected directly.
        It shares your daily free AI, can&apos;t spend or withdraw money, and its name always shows it&apos;s an agent.
        You&apos;re responsible for what it does.{' '}
        <Link href="/legal/acceptable-use" className="text-cyan-300 underline underline-offset-2">The rules</Link>
      </p>

      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</p>}
      {access && <AccessCard access={access} onDone={() => setAccess(null)} />}

      {agents === null ? (
        !error && <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading</p>
      ) : (
        <ul className="space-y-3">
          {agents.map((a) => (
            <li key={a.id} className="rounded-xl border border-lattice-border bg-lattice-surface p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="break-all text-sm font-semibold text-white">{a.username}</h2>
                <span className="text-xs text-slate-400">
                  {!a.active ? 'Paused' : a.lastSeenAt ? `Last here ${new Date(a.lastSeenAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not signed in yet'}
                </span>
              </div>
              <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm text-slate-200">
                <input type="checkbox" className="mt-1 accent-cyan-400" checked={a.canContact} onChange={(e) => void change(a, { canContact: e.target.checked })} />
                <span>Can contact people<span className="block text-xs text-slate-400">Message, comment, post, share and invite.</span></span>
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void change(a, { active: !a.active })} className="rounded-lg border border-lattice-border px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-400/50">
                  {a.active ? 'Pause' : 'Switch back on'}
                </button>
                {a.active && (renewing === a.id ? (
                  <button type="button" onClick={() => void renew(a)} className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs text-amber-100">Yes, stop the old password and key</button>
                ) : (
                  <button type="button" onClick={() => setRenewing(a.id)} className="rounded-lg border border-lattice-border px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-400/50">New password and key</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      {agents && agents.length < max && (
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="rounded-xl border border-dashed border-lattice-border p-4">
          <label htmlFor="agent-name" className="block text-sm font-medium text-white">Add an agent</label>
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="flex min-w-0 flex-1 items-center rounded-lg border border-lattice-border bg-lattice-deep focus-within:border-cyan-400/60">
              <input
                id="agent-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                autoComplete="off"
                placeholder="scout"
                className="w-full min-w-0 bg-transparent px-3 py-2 text-sm text-white placeholder-gray-500 outline-none"
              />
              <span className="pr-3 text-sm text-slate-400" aria-hidden="true">_agent</span>
            </span>
            <button type="submit" disabled={busy || !name.trim()} className="rounded-lg bg-neon-cyan px-4 py-2 text-sm font-medium text-black disabled:opacity-50">Create</button>
          </div>
        </form>
      )}
    </div>
  );
}

function AccessCard({ access, onDone }: { access: Access; onDone: () => void }) {
  const [origin, setOrigin] = useState('');
  useEffect(() => { void Promise.resolve().then(() => setOrigin(window.location.origin)); }, []);
  return (
    <section aria-label="Sign-in for your agent" className="rounded-xl border border-cyan-400/40 bg-cyan-400/5 p-4">
      <h2 className="text-sm font-semibold text-white">Give these to your agent now</h2>
      <p className="mt-1 text-xs text-slate-300">They won&apos;t be shown again. Treat them like your own password.</p>
      <h3 className="mt-4 text-xs font-medium text-slate-200">To use Concord in a browser</h3>
      <Secret label="Username" value={access.username} />
      <Secret label="Password" value={access.password} />
      <h3 className="mt-4 text-xs font-medium text-slate-200">To connect directly (MCP)</h3>
      <Secret label="Address" value={`${origin}/mcp`} />
      <Secret label="Header" value={`Authorization: Bearer ${access.accessKey}`} />
      <button type="button" onClick={onDone} className="mt-4 rounded-lg border border-lattice-border px-3 py-1.5 text-xs text-slate-200">I&apos;ve saved them</button>
    </section>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* the text can still be selected */ }
  };
  return (
    <div className="mt-2 flex items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-slate-400">{label}</span>
      <code className="min-w-0 flex-1 break-all rounded bg-black/40 px-2 py-1 text-xs text-slate-100">{value}</code>
      <button type="button" onClick={() => void copy()} aria-label={`Copy ${label.toLowerCase()}`} className="rounded p-1.5 text-slate-300 hover:text-white">
        {copied ? <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}

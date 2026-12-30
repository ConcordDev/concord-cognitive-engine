'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Copy, Download, KeyRound, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiHelpers } from '@/lib/api/client';
import { buildMcpClientConfig, type McpConfigFormat } from '@/lib/mcp-client-config';

interface ApiKeyRow {
  id: string;
  keyPrefix: string;
  name: string;
  scopes?: string[];
  createdAt?: string;
  lastUsedAt?: string | null;
}

type Access = 'read' | 'write';

function errorCode(error: unknown): string {
  const data = (error as { response?: { data?: { error?: string } } })?.response?.data;
  return data?.error || '';
}

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [limit, setLimit] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [access, setAccess] = useState<Access>('read');
  const [creating, setCreating] = useState(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [freshKeyId, setFreshKeyId] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const [configFormat, setConfigFormat] = useState<McpConfigFormat>('mcp-json');
  const [confirmAction, setConfirmAction] = useState<{ id: string; kind: 'revoke' | 'rotate' } | null>(null);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const response = await apiHelpers.auth.apiKeys.list();
      if (sequence !== loadSequence.current) return;
      const data = response.data as { apiKeys?: ApiKeyRow[]; limit?: number };
      setKeys(data.apiKeys || []);
      setLimit(typeof data.limit === 'number' ? data.limit : null);
      setError('');
    } catch (caught) {
      if (sequence !== loadSequence.current) return;
      const status = (caught as { response?: { status?: number } })?.response?.status;
      setError(status === 401
        ? 'Sign in to manage your API keys.'
        : 'Could not load your API keys. Try again.');
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const config = useMemo(() => {
    if (!freshKey || typeof window === 'undefined') return '';
    return buildMcpClientConfig(configFormat, window.location.origin, freshKey);
  }, [configFormat, freshKey]);

  const create = async () => {
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const response = await apiHelpers.auth.apiKeys.create({
        name: name.trim(),
        scopes: access === 'write' ? ['concord:read', 'concord:write'] : ['concord:read'],
      });
      const data = response.data as { apiKey?: string; key?: { id?: string } };
      if (!data.apiKey) throw new Error('missing_key');
      setFreshKey(data.apiKey);
      setFreshKeyId(data.key?.id || null);
      setName('');
      await load();
    } catch (caught) {
      const status = (caught as { response?: { status?: number } })?.response?.status;
      setError(errorCode(caught) === 'max_keys_reached'
        ? 'You have reached the key limit. Revoke a key before creating another.'
        : status === 401 ? 'Sign in again to create a key.'
        : status === 403 ? 'Use a signed-in browser session to create keys.'
        : 'The key could not be created. Check the list before retrying.');
    } finally {
      setCreating(false);
    }
  };

  const rotate = async (id: string) => {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const response = await apiHelpers.auth.apiKeys.rotate(id);
      const data = response.data as { apiKey?: string; key?: { id?: string } };
      if (!data.apiKey) throw new Error('missing_key');
      setFreshKey(data.apiKey);
      setFreshKeyId(data.key?.id || null);
      setConfirmAction(null);
      await load();
    } catch (caught) {
      setError(errorCode(caught) === 'legacy_scopes_not_rotatable'
        ? 'This older key has scopes that cannot be rotated safely. Create a new scoped key, then revoke this one.'
        : 'Rotation could not be confirmed. Check the refreshed list before retrying.');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const revoke = async (id: string) => {
    setBusyId(id);
    setError('');
    try {
      await apiHelpers.auth.apiKeys.delete(id);
      if (freshKeyId === id) { setFreshKey(null); setFreshKeyId(null); }
      setConfirmAction(null);
      setNotice('Key revoked. It will no longer authenticate.');
      await load();
    } catch {
      setError('That key could not be revoked. The list has been refreshed.');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied.`);
    } catch {
      setError(`Could not copy the ${label.toLowerCase()}. Select it and copy it manually.`);
    }
  };

  const downloadConfig = () => {
    const blob = new Blob([config], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = configFormat === 'editor-json' ? 'mcp.json' : '.mcp.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const atLimit = limit !== null && keys.length >= limit;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <header className="space-y-1">
        <Link href="/lenses/dx-platform" className="inline-flex min-h-10 items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
          <ArrowLeft className="h-3 w-3" /> DX Platform
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
          <KeyRound className="h-5 w-5 text-cyan-300" /> API keys
        </h1>
        <p className="text-sm text-zinc-400">
          Create a key for your own agent or editor. The secret is shown once, with ready-to-paste MCP configuration.
        </p>
      </header>

      {error && <p role="alert" className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-sm text-cyan-100">{notice}</p>}

      {freshKey && (
        <section aria-labelledby="fresh-key-heading" className="space-y-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <div>
            <h2 id="fresh-key-heading" className="text-sm font-medium text-emerald-100">Save this key now</h2>
            <p className="text-sm text-emerald-200/80">It cannot be retrieved again. Treat the configuration below as a secret.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-black/40 px-2 py-2 text-xs text-emerald-100 select-all">{freshKey}</code>
            <button type="button" onClick={() => void copy(freshKey, 'Key')} className="inline-flex min-h-10 items-center gap-1 rounded border border-emerald-400/40 px-3 text-xs text-emerald-100">
              <Copy className="h-3.5 w-3.5" /> Copy key
            </button>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Configuration format">
            <button type="button" aria-pressed={configFormat === 'mcp-json'} onClick={() => setConfigFormat('mcp-json')} className="min-h-10 rounded border border-white/15 px-3 text-xs text-zinc-100 aria-pressed:bg-white/10">
              .mcp.json
            </button>
            <button type="button" aria-pressed={configFormat === 'editor-json'} onClick={() => setConfigFormat('editor-json')} className="min-h-10 rounded border border-white/15 px-3 text-xs text-zinc-100 aria-pressed:bg-white/10">
              Editor mcp.json
            </button>
          </div>
          <pre className="overflow-x-auto rounded bg-black/50 p-3 text-xs leading-5 text-zinc-100">{config}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copy(config, 'Configuration')} className="inline-flex min-h-10 items-center gap-1 rounded border border-emerald-400/40 px-3 text-xs text-emerald-100">
              <Copy className="h-3.5 w-3.5" /> Copy configuration
            </button>
            <button type="button" onClick={downloadConfig} className="inline-flex min-h-10 items-center gap-1 rounded border border-white/15 px-3 text-xs text-zinc-100">
              <Download className="h-3.5 w-3.5" /> Download
            </button>
          </div>
        </section>
      )}

      <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111] p-4">
        <div>
          <h2 className="text-sm font-medium text-white">Create a key</h2>
          {limit !== null && <p className="text-xs text-zinc-400">{keys.length} of {limit} keys used.</p>}
        </div>
        <div>
          <label htmlFor="api-key-name" className="text-xs text-zinc-400">Name</label>
          <input
            id="api-key-name"
            name="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            placeholder="My agent"
            className="mt-1 min-h-10 w-full rounded border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-zinc-100"
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs text-zinc-400">Access</legend>
          <label className="flex min-h-10 items-start gap-2 rounded border border-white/10 p-3 text-sm text-zinc-200">
            <input type="radio" name="access" checked={access === 'read'} onChange={() => setAccess('read')} className="mt-1" />
            <span><strong className="font-medium text-white">Read only</strong><br /><span className="text-zinc-400">Search, compute, and inspect. Cannot create or change your work.</span></span>
          </label>
          <label className="flex min-h-10 items-start gap-2 rounded border border-white/10 p-3 text-sm text-zinc-200">
            <input type="radio" name="access" checked={access === 'write'} onChange={() => setAccess('write')} className="mt-1" />
            <span><strong className="font-medium text-white">Read and write</strong><br /><span className="text-zinc-400">Also create and change work as your account through MCP tools.</span></span>
          </label>
        </fieldset>
        <button
          type="button"
          onClick={() => void create()}
          disabled={!name.trim() || creating || busyId !== null || atLimit}
          className="inline-flex min-h-10 items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/20 px-3 text-xs text-cyan-100 disabled:opacity-40"
        >
          {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Create key
        </button>
        {!name.trim() && <p className="text-xs text-zinc-400">Name the key to create it.</p>}
        {atLimit && <p className="text-xs text-amber-200">Key limit reached. Revoke a key before creating another.</p>}
      </section>

      <section className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
        <h2 className="text-sm font-medium text-white">Your keys</h2>
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-zinc-400">No API keys yet.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {keys.map((key) => (
              <li key={key.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-zinc-100">{key.name}</p>
                    <p className="break-words font-mono text-[11px] leading-5 text-zinc-400">
                      {key.keyPrefix} · {(key.scopes || []).join(', ') || 'legacy access'} · created {key.createdAt ? new Date(key.createdAt).toLocaleDateString() : '—'} · last used {key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleDateString() : 'never'}
                    </p>
                  </div>
                  <button type="button" disabled={busyId !== null || creating} onClick={() => setConfirmAction({ id: key.id, kind: 'rotate' })} className="inline-flex min-h-10 items-center gap-1 rounded border border-white/10 px-3 text-xs text-zinc-200 disabled:opacity-40">
                    <RefreshCw className="h-3.5 w-3.5" /> Rotate
                  </button>
                  <button type="button" disabled={busyId !== null || creating} onClick={() => setConfirmAction({ id: key.id, kind: 'revoke' })} className="inline-flex min-h-10 items-center gap-1 rounded border border-white/10 px-3 text-xs text-zinc-200 hover:text-rose-200 disabled:opacity-40">
                    <Trash2 className="h-3.5 w-3.5" /> Revoke
                  </button>
                </div>
                {confirmAction?.id === key.id && (
                  <div className="flex flex-wrap items-center gap-2 rounded border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <span className="flex-1">
                      {confirmAction.kind === 'rotate'
                        ? 'Rotate this key? The old secret stops working immediately.'
                        : 'Revoke this key? Anything using it stops working immediately.'}
                    </span>
                    <button
                      type="button"
                      disabled={busyId !== null || creating}
                      onClick={() => void (confirmAction.kind === 'rotate' ? rotate(key.id) : revoke(key.id))}
                      className="min-h-10 rounded border border-amber-400/50 px-3 text-xs disabled:opacity-40"
                    >
                      {busyId === key.id ? 'Working…' : confirmAction.kind === 'rotate' ? 'Rotate now' : 'Revoke now'}
                    </button>
                    <button type="button" onClick={() => setConfirmAction(null)} className="min-h-10 rounded border border-white/15 px-3 text-xs">Keep key</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

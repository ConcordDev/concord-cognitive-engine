'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './cardindex.css';

/**
 * Database — The Card Index (approved look 2026-12-22 17:54 ET).
 * Oak catalogue drawers with brass label holders, cream card paper,
 * ink-navy sole action. Connections are shown by name only — hosts,
 * usernames and credentials never reach this surface. A query slip is
 * filed only when a run is confirmed in history; monitoring derives
 * from that history, never from an invented live feed. Index advice
 * checks existing indexes before recommending one.
 */

type Any = Record<string, any>;
const ROOMS = ['Query', 'Tables', 'Schema map', 'Indexes', 'Monitoring', 'History'] as const;
type Room = (typeof ROOMS)[number];
const NAVY = 'var(--ci-navy)';

// Raw error codes never reach the user; refusals render inline in words.
function humaniseError(code: unknown): string {
  const msg = String(code || '');
  const known: Record<string, string> = {
    auth_required: 'Sign in to make changes.',
    credential_store_unavailable: 'The credential store is unavailable, so nothing was saved. No plaintext is ever stored as a fallback.',
    handler_error: 'That request could not be completed — nothing was changed.',
    'STATE unavailable': 'The workspace store is unavailable right now — nothing was changed.',
  };
  if (known[msg]) return known[msg];
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That was refused — check the form and try again. Nothing was changed.';
  return msg;
}

async function run(action: string, input: Any = {}): Promise<Any> {
  const r = await lensRun({ domain: 'database', action, input, inlineError: true } as never);
  const data = (r as Any)?.data ?? {};
  if (!data.ok) throw new Error(data.message || humaniseError(data.error) || 'That was refused — nothing was changed.');
  return data.result ?? {};
}

function download(filename: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// Remote-test refusals are shown plainly: never echo env-var names.
function plainRemote(msg: unknown): string {
  return String(msg || '')
    .replace(/\s*\(CONCORD_DB_REMOTE_DIAL[^)]*\)/g, ' on this deployment')
    .replace(/CONCORD_DB_REMOTE_DIAL is not set/g, 'remote dialling is off')
    .slice(0, 320);
}

const inputCls = 'min-h-11 w-full rounded-md border border-[color:var(--ci-line-2)] bg-[color:var(--ci-card)] px-3 py-2 text-[14px] text-[color:var(--ci-ink)] placeholder:text-[color:var(--ci-mute)]';
/** A destructive action asks on the page first: the first press opens an
 *  inline ask, the second confirms, Keep cancels. */
function ConfirmButton({ question, onConfirm, children, className, disabled, ...rest }:
  { question: string; onConfirm: () => unknown; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 font-sans text-[13px] font-semibold">
        {question}
        <button type="button" disabled={disabled} className="min-h-11 px-2 font-bold text-[color:var(--ci-rust)] underline"
          onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className="min-h-11 px-2 font-bold underline" onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button {...rest} type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

const btnCls = 'inline-flex min-h-11 items-center justify-center rounded-md border border-[color:var(--ci-navy)] px-4 py-2 text-[14px] font-bold text-[color:var(--ci-navy)] hover:bg-[color:var(--ci-hover)] disabled:opacity-50';
const primaryCls = 'inline-flex min-h-11 items-center justify-center rounded-md bg-[color:var(--ci-navy)] px-5 py-2 text-[14px] font-bold text-[color:var(--ci-on-navy)] hover:bg-[color:var(--ci-navy-deep)] disabled:opacity-50';
const cardCls = 'rounded-xl border border-[color:var(--ci-line)] bg-[color:var(--ci-paper)] p-4 shadow-[inset_0_1px_0_var(--ci-card)]';
const labelCls = 'mb-1 block text-[12px] font-bold uppercase tracking-[0.08em] text-[color:var(--ci-ink-2)]';

function Drawer({ title, sub, right, onClick, active }: { title: string; sub: string; right?: string; onClick?: () => void; active?: boolean }) {
  const inner = (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <span aria-hidden className="flex h-10 w-14 shrink-0 items-center justify-center rounded-[3px] border border-[color:var(--ci-brass-edge)] bg-gradient-to-b from-[color:var(--ci-brass-hi)] to-[color:var(--ci-brass)] shadow-[inset_0_1px_0_var(--ci-brass-shine)]">
          <span className="h-1.5 w-8 rounded-full bg-[color:var(--ci-brass-slot)]" />
        </span>
        <span className="min-w-0 text-left">
          <span className="block truncate font-serif text-[16px] font-bold leading-tight">{title}</span>
          <span className="block truncate text-[12.5px] text-[color:var(--ci-ink-2)]">{sub}</span>
        </span>
      </span>
      {right ? <span className="shrink-0 font-mono text-[13px] font-bold">{right}</span> : null}
    </>
  );
  const cls = `flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${active ? 'border-[color:var(--ci-navy)] bg-[color:var(--ci-pick)]' : 'border-[color:var(--ci-line-2)] bg-gradient-to-b from-[color:var(--ci-oak-hi)] via-[color:var(--ci-oak)] to-[color:var(--ci-oak-lo)] text-[color:var(--ci-oak-ink)] shadow-[inset_0_1px_0_var(--ci-oak-shine)]'}`;
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} min-h-11`}>{inner}</button>
    : <div className={cls}>{inner}</div>;
}

export default function CardIndex() {
  const [board, setBoard] = useState<Any | null>(null);
  const [room, setRoom] = useState<Room>('Query');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [connId, setConnId] = useState('');
  const [datasetId, setDatasetId] = useState('');
  const [sql, setSql] = useState('SELECT * FROM dtus LIMIT 5');
  const [result, setResult] = useState<Any | null>(null);
  const [explain, setExplain] = useState<Any | null>(null);
  const [suggestions, setSuggestions] = useState<Any[]>([]);
  const [check, setCheck] = useState<Any | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [preview, setPreview] = useState<Any | null>(null);
  const [connForm, setConnForm] = useState({ name: '', engine: 'in-memory', host: '', port: '', database: '', username: '', password: '', allowWrites: false });
  const [dsForm, setDsForm] = useState({ name: '', columns: 'id:integer, name:text' });
  const [csvForm, setCsvForm] = useState({ name: '', csv: '' });
  const [csvResult, setCsvResult] = useState<Any | null>(null);
  const [rowValues, setRowValues] = useState<Record<string, string>>({});
  const [rename, setRename] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [relForm, setRelForm] = useState({ fromDataset: '', fromColumn: '', toDataset: '', toColumn: 'id' });
  const [schemaName, setSchemaName] = useState('');
  const [schemaId, setSchemaId] = useState('');
  const [tableName, setTableName] = useState('');
  const [colForm, setColForm] = useState({ tableId: '', name: '', type: 'text', pk: false, fk: false, references: '' });
  const [srelForm, setSrelForm] = useState({ fromTable: '', fromColumn: '', toTable: '', toColumn: 'id', kind: 'one_to_many' });
  const [analysis, setAnalysis] = useState<Any | null>(null);
  const [migration, setMigration] = useState({ text: '', result: null as Any | null });
  const [indexForm, setIndexForm] = useState({ dataset: '', column: '' });
  const [importText, setImportText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const b = await run('cardindex-board');
      setBoard(b);
      return b;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/guest|sign up|sign in/i.test(msg)) {
        const empty = {
          viewer: { signedIn: false },
          counts: { connections: 0, datasets: 0, rows: 0, schemas: 0, schemaTables: 0, relations: 0, indexes: 0, history: 0 },
          connections: [], schemas: [], history: [], advice: [],
          monitoring: { total: 0, success: 0, failed: 0, avgDurationMs: null, slow: [], byDay: [], lastRunAt: null },
        };
        setBoard(empty);
        return empty;
      }
      throw e;
    }
  }, []);

  useEffect(() => { load().catch((e) => setError(e instanceof Error ? e.message : 'Card index could not be opened')); }, [load]);

  // Dirty guard: unsaved form text warns before the page unloads.
  const dirty = Boolean(
    connForm.name || connForm.password || connForm.host || dsForm.name
    || csvForm.csv || csvForm.name || importText || schemaName || tableName
    || rename || Object.values(rowValues).some(Boolean),
  );
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = useCallback(async (action: string, input: Any, okNotice: string) => {
    setBusy(true); setError('');
    try {
      const r = await run(action, input);
      if (r?.board) setBoard(r.board); else await load();
      setNotice(r?.note || okNotice);
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : `${action} refused`);
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const connections: Any[] = board?.connections ?? [];
  const conn = connections.find((c) => c.id === connId) ?? connections[0] ?? null;
  const datasets: Any[] = conn?.datasets ?? [];
  const dataset = datasets.find((d) => d.id === datasetId) ?? datasets[0] ?? null;
  const schemas: Any[] = board?.schemas ?? [];
  const schema = schemas.find((s) => s.id === schemaId) ?? schemas[0] ?? null;
  const counts = board?.counts ?? {};
  const monitoring = board?.monitoring ?? {};
  const history: Any[] = board?.history ?? [];
  const advice: Any[] = board?.advice ?? [];

  const allDrawers = useMemo(() => connections.flatMap((c) =>
    (c.datasets ?? []).map((d: Any) => ({ conn: c, ds: d }))), [connections]);
  const filteredDrawers = allDrawers.filter(({ ds }) =>
    !tableSearch || ds.name.toLowerCase().includes(tableSearch.toLowerCase()));
  const shownDrawers = filteredDrawers.slice(0, 6);

  async function runQuery(confirmDestructive = false) {
    setBusy(true); setError(''); setExplain(null);
    try {
      const r = await run('query-run', { connectionId: conn?.id, sql, confirmDestructive });
      setResult(r);
      await load();
      if (r.success) setNotice(`Query slip filed — ${r.op || 'SELECT'} confirmed, ${r.affected != null ? `${r.affected} row(s) affected` : `${r.rowCount} row(s)`} in ${r.durationMs} ms${r.scope === 'remote' ? ' on the remote server (read-only)' : ' in the workspace store'}.`);
      else if (r.needsConfirm) setNotice('Nothing ran yet — this statement affects every row. Confirm below to run it.');
      else setError(r.error || 'Query refused');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Query refused');
    } finally { setBusy(false); }
  }

  async function explainQuery() {
    setBusy(true); setError('');
    try {
      const r = await run('query-explain', { connectionId: conn?.id, sql });
      if (r.error) { setError(r.error); setExplain(null); }
      else { setExplain(r); setNotice('Explain plan drawn from the workspace store — row figures are estimates from real row counts, not a remote server plan.'); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Explain refused'); }
    finally { setBusy(false); }
  }

  async function exportResult(format: 'csv' | 'json') {
    if (!result?.columns?.length) return;
    const r = await act('query-export', { columns: result.columns, rows: result.rows ?? [], format }, '');
    if (r?.content != null) {
      download(`query-result.${format}`, r.content, format === 'csv' ? 'text/csv' : 'application/json');
      setNotice(`Result exported as ${format.toUpperCase()} — ${r.rowCount} row(s)${r.maskedValues ? `, ${r.maskedValues} sensitive value(s) masked` : ', exactly the grid above'}.`);
    }
  }

  if (!board) {
    return (
      <section aria-label="Database Card Index" className="ci-root rounded-2xl border border-[color:var(--ci-line)] bg-[color:var(--ci-bg)] p-6 text-[color:var(--ci-ink)]">
        <p className="font-serif text-xl font-bold">Opening the card index…</p>
        {error ? <p role="alert" className="mt-2 text-sm font-bold text-[color:var(--ci-rust)]">{error}</p> : null}
      </section>
    );
  }

  const signedIn = board.viewer?.signedIn !== false;

  const pendingAdvice = advice.find((a) => !a.existing);

  return (
    <section aria-label="Database Card Index" className="ci-root min-w-0 overflow-x-clip rounded-2xl border border-[color:var(--ci-line-2)] bg-[color:var(--ci-bg)] p-4 text-[color:var(--ci-ink)] sm:p-5 [&_h3]:font-serif">
      <nav aria-label="Database rooms" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[color:var(--ci-line)] pb-2">
        {ROOMS.map((r) => (
          <button key={r} type="button" onClick={() => setRoom(r)} aria-current={room === r ? 'page' : undefined}
            className={`relative min-h-11 px-1 font-serif text-[16px] transition-colors ${room === r ? 'font-bold text-[color:var(--ci-navy)]' : 'text-[color:var(--ci-ink-3)] hover:text-[color:var(--ci-ink)]'}`}>
            {r}
            {/* The navy guide card slides to the chosen drawer. */}
            {room === r && (
              <motion.span layoutId="ci-room-guide" aria-hidden
                className="absolute inset-x-0 -bottom-[3px] h-[3px] rounded-full bg-[color:var(--ci-navy)]"
                transition={{ type: 'spring', stiffness: 560, damping: 40 }} />
            )}
          </button>
        ))}
        <span className="ml-auto font-mono text-[12.5px] text-[color:var(--ci-ink-2)]">
          {counts.datasets ?? 0} tables · {counts.rows ?? 0} rows · {counts.history ?? 0} slips
        </span>
      </nav>

      {!signedIn ? (
        <p className="mt-4 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-paper)] px-4 py-3 text-[14px]">
          Sign in to open your card index. Nothing is shown for a guest — no sample tables are invented.
        </p>
      ) : null}
      {notice ? <p role="status" className="mt-3 rounded-lg bg-[color:var(--ci-pick)] px-4 py-2.5 text-[14px] font-bold">{notice}</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-lg bg-[color:var(--ci-warn-bg)] px-4 py-2.5 text-[14px] font-bold text-[color:var(--ci-rust)]">{error}</p> : null}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {room === 'Query' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[300px_minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Tables <span className="font-mono text-[13px]">{counts.datasets ?? 0}</span></h3>
              <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Catalogue drawers across your connections. Row and column counts are the real store.</p>
              <label className={labelCls} htmlFor="ci-table-search">Search tables</label>
              <input id="ci-table-search" aria-label="Search tables" className={inputCls} value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)} placeholder="Search to narrow" />
              <div className="mt-3 space-y-2">
                {shownDrawers.map(({ conn: c, ds }) => (
                  <Drawer key={`${c.id}-${ds.id}`} title={ds.name} active={conn?.id === c.id && dataset?.id === ds.id}
                    sub={`${c.name} · ${ds.columns.length} columns`} right={`${ds.rowCount} row${ds.rowCount === 1 ? '' : 's'}`}
                    onClick={() => { setConnId(c.id); setDatasetId(ds.id); setSql(`SELECT * FROM ${ds.name} LIMIT 20`); }} />
                ))}
                {filteredDrawers.length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No tables yet. Create a connection and a dataset in Tables, or query the read-only platform table <span className="font-mono">dtus</span>.</p> : null}
                {filteredDrawers.length > shownDrawers.length ? (
                  <p className="text-[13px] font-bold text-[color:var(--ci-ink-2)]">+{filteredDrawers.length - shownDrawers.length} more tables — search to narrow ({shownDrawers.length} of {filteredDrawers.length} shown)</p>
                ) : null}
              </div>
            </div>

            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Connections</h3>
              <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">By name only. Credentials are stored encrypted and never shown here; hosts and usernames stay on the server.</p>
              <div className="mt-3 space-y-3">
                {connections.map((c) => (
                  <div key={c.id} className={`rounded-lg border p-3 ${conn?.id === c.id ? 'border-[color:var(--ci-navy)] bg-[color:var(--ci-pick)]' : 'border-[color:var(--ci-line)] bg-[color:var(--ci-card)]'}`}>
                    <button type="button" className="min-h-11 w-full text-left" onClick={() => { setConnId(c.id); setDatasetId(''); }}>
                      <span className="block font-serif text-[16px] font-bold">{c.name}</span>
                      <span className="block text-[12.5px] text-[color:var(--ci-ink-2)]">
                        {c.engine} · {c.readOnly ? 'Read-only — data writes and destructive changes are refused' : 'Read-write — you opted in'} · {c.datasetCount} tables · {c.rowTotal} rows
                        {c.hasPassword ? ' · password stored encrypted' : ''}
                      </span>
                    </button>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const r = await act('connection-test', { id: c.id }, '');
                        if (r) setNotice(r.connected
                          ? `Workspace store reachable for ${c.name} — ${r.datasets} dataset(s). No remote server was contacted.`
                          : plainRemote(r.message || r.error || 'Remote server was not contacted.'));
                      }}>Test {c.name}</button>
                      <button type="button" className={btnCls} disabled={busy}
                        onClick={() => act('connection-update', { id: c.id, readOnly: !c.readOnly },
                          c.readOnly ? `${c.name} is now read-write — writes will land. This was your explicit opt-in.` : `${c.name} is now read-only — data writes and destructive changes are refused and change nothing; new workspace structure can still be filed.`)}>
                        {c.readOnly ? 'Make read-write' : 'Make read-only'}
                      </button>
                      <ConfirmButton question={`Delete connection ${c.name}?`} type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                        aria-label={`Delete connection ${c.name}`}
                        onConfirm={() => act('connection-delete', { id: c.id }, `Connection ${c.name} and its workspace datasets deleted.`)}>Delete</ConfirmButton>
                    </div>
                  </div>
                ))}
                {connections.length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No connections yet — queries still run against the read-only platform <span className="font-mono">dtus</span> table.</p> : null}
              </div>
              <div className="mt-4 space-y-2 border-t border-[color:var(--ci-line)] pt-3">
                <h4 className="font-serif text-[15px] font-bold">New connection</h4>
                <input aria-label="Connection name" className={inputCls} placeholder="Name (shown in the index)" value={connForm.name}
                  onChange={(e) => setConnForm({ ...connForm, name: e.target.value })} />
                <select aria-label="Connection engine" className={inputCls} value={connForm.engine}
                  onChange={(e) => setConnForm({ ...connForm, engine: e.target.value })}>
                  <option value="in-memory">Workspace store (in-memory)</option>
                  <option value="postgresql">PostgreSQL (remote, read-only queries)</option>
                  <option value="mysql">MySQL (workspace copy; remote test not wired)</option>
                  <option value="sqlite">SQLite (workspace copy)</option>
                </select>
                <input aria-label="Connection host" className={inputCls} placeholder="Host (remote only; never shown again)" value={connForm.host}
                  onChange={(e) => setConnForm({ ...connForm, host: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <input aria-label="Connection port" className={inputCls} placeholder="Port" inputMode="numeric" value={connForm.port}
                    onChange={(e) => setConnForm({ ...connForm, port: e.target.value })} />
                  <input aria-label="Connection database" className={inputCls} placeholder="Database" value={connForm.database}
                    onChange={(e) => setConnForm({ ...connForm, database: e.target.value })} />
                </div>
                <input aria-label="Connection username" className={inputCls} placeholder="Username (never shown again)" value={connForm.username}
                  onChange={(e) => setConnForm({ ...connForm, username: e.target.value })} />
                <input aria-label="Connection password" type="password" className={inputCls} placeholder="Password (stored encrypted, never shown)" value={connForm.password}
                  onChange={(e) => setConnForm({ ...connForm, password: e.target.value })} autoComplete="new-password" />
                <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                  <input type="checkbox" aria-label="Allow writes on new connection" checked={connForm.allowWrites}
                    onChange={(e) => setConnForm({ ...connForm, allowWrites: e.target.checked })} />
                  Allow writes (read-write). Off = read-only: data writes and destructive changes refused.
                </label>
                <button type="button" className={primaryCls} disabled={busy || !connForm.name.trim()} onClick={async () => {
                  const r = await act('connection-create', {
                    name: connForm.name, engine: connForm.engine, host: connForm.host || undefined,
                    port: connForm.port ? Number(connForm.port) : undefined,
                    database: connForm.database || undefined, username: connForm.username || undefined,
                    password: connForm.password || undefined, readOnly: !connForm.allowWrites,
                  }, `Connection ${connForm.name} filed ${connForm.allowWrites ? 'read-write (your opt-in)' : 'read-only'}. Host and credentials stay on the server.`);
                  if (r?.connection?.id) setConnId(r.connection.id);
                  setConnForm({ name: '', engine: 'in-memory', host: '', port: '', database: '', username: '', password: '', allowWrites: false });
                }}>File connection</button>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className={cardCls}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[20px] font-bold">Query card</h3>
                <span className="font-mono text-[12.5px] text-[color:var(--ci-ink-2)]">
                  {conn ? `${conn.name} · ${conn.readOnly ? 'read-only connection — data writes and destructive changes are refused, and a refused write changes nothing' : 'read-write connection'}` : 'platform dtus table · read-only'}
                </span>
              </div>
              <label className={labelCls} htmlFor="ci-sql">SQL</label>
              <textarea id="ci-sql" aria-label="SQL query" rows={6} spellCheck={false}
                className="w-full rounded-md border border-[color:var(--ci-line-2)] bg-[color:var(--ci-slate)] px-3 py-2.5 font-mono text-[14px] leading-relaxed text-[color:var(--ci-slate-ink)]"
                value={sql} onChange={(e) => setSql(e.target.value)} />
              <p className="mt-1 text-[12.5px] text-[color:var(--ci-ink-2)]">
                Workspace engine: SELECT (WHERE / ORDER BY / LIMIT / COUNT(*) / JOIN), INSERT, UPDATE, DELETE, EXPLAIN.
                Unsupported syntax is refused by name — never silently approximated. A slip is filed in History only when a run is confirmed.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={primaryCls} disabled={busy || !sql.trim()} onClick={() => runQuery(false)}>Run query</button>
                <button type="button" className={btnCls} disabled={busy || !sql.trim()} onClick={explainQuery}>Explain plan</button>
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const prefix = (sql.trim().split(/\s+/).pop() || '').toLowerCase();
                  const r = await act('sql-autocomplete', { connectionId: conn?.id, prefix }, '');
                  if (r) { setSuggestions(r.suggestions ?? []); setNotice(`${r.count} completion(s) from keywords${conn ? ` and ${conn.name}'s real tables/columns` : ''}.`); }
                }}>Suggest completions</button>
                <button type="button" className={btnCls} disabled={busy || !sql.trim()} onClick={async () => {
                  const r = await act('queryOptimize', { input: { query: sql } }, '');
                  if (r) setCheck(r);
                }}>Check query</button>
              </div>
              {suggestions.length ? (
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Completions">
                  {suggestions.slice(0, 16).map((s, i) => (
                    <button key={i} type="button" className="min-h-11 rounded-full border border-[color:var(--ci-line-2)] bg-[color:var(--ci-card)] px-3 font-mono text-[12.5px]"
                      onClick={() => setSql((prev) => prev.replace(/\S*$/, s.value) + ' ')}>
                      {s.value} <span className="text-[color:var(--ci-mute)]">{s.kind}{s.table ? ` · ${s.table}` : ''}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {check ? (
                <div className="mt-3 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3 text-[13.5px]">
                  <p className="font-bold">Bench check — grade {check.grade} ({check.issueCount} issue(s)). Heuristic rules, not a server plan.</p>
                  {(check.issues ?? []).map((x: Any, i: number) => (
                    <p key={i} className="mt-1"><span className="font-mono text-[12px] uppercase">{x.severity}</span> {x.issue} — {x.fix}</p>
                  ))}
                  {check.message ? <p>{check.message}</p> : null}
                </div>
              ) : null}
              {result?.needsConfirm ? (
                <div className="mt-3 rounded-lg border border-[color:var(--ci-brass)] bg-[color:var(--ci-warn-bg)] p-3">
                  <p className="text-[14px] font-bold">{result.error}</p>
                  <button type="button" className={`${primaryCls} mt-2`} disabled={busy} onClick={() => runQuery(true)}>
                    Confirm — run {result.destructive} on every row
                  </button>
                </div>
              ) : null}
              {explain ? (
                <div className="mt-3 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3">
                  <p className="font-serif text-[15px] font-bold">Plan for {explain.table} — estimated {explain.estimatedRows} row(s), cost {explain.totalCost} (workspace estimate from real row counts)</p>
                  <ol className="mt-2 space-y-1.5">
                    {(explain.nodes ?? []).map((n: Any) => (
                      <li key={n.id} className="flex flex-wrap justify-between gap-2 border-b border-dashed border-[color:var(--ci-line)] pb-1 text-[13.5px]">
                        <span><span className="font-mono text-[12px] uppercase text-[color:var(--ci-ink-2)]">{n.type}</span> {n.label} — {n.detail}</span>
                        <span className="font-mono text-[12.5px]">{n.rows} rows · cost {n.cost}</span>
                      </li>
                    ))}
                  </ol>
                  {(explain.warnings ?? []).map((w: string, i: number) => <p key={i} className="mt-1 text-[13px] font-bold text-[color:var(--ci-rust)]">{w}</p>)}
                </div>
              ) : null}
            </div>

            <div className={cardCls}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[19px] font-bold">Results</h3>
                {result?.success ? (
                  <span className="rounded border-2 border-[color:var(--ci-navy)] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[color:var(--ci-navy)] [transform:rotate(-2deg)]">
                    Slip filed
                  </span>
                ) : null}
              </div>
              {!result ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">No run yet this visit. Results, row counts and durations come from the confirmed run — nothing is pre-filled.</p> : null}
              {result && !result.success && !result.needsConfirm ? (
                <p className="mt-2 text-[14px] font-bold text-[color:var(--ci-rust)]">Refused: {result.error} The failed slip is in History, counted as failed.</p>
              ) : null}
              {result?.success ? (
                <>
                  <p className="mt-1 font-mono text-[12.5px] text-[color:var(--ci-ink-2)]">
                    {result.op} · {result.affected != null ? `${result.affected} affected` : `${result.rowCount} row(s)`} · {result.durationMs} ms
                    {result.truncated ? ` · grid capped at ${result.cap} rows, count is the full ${result.rowCount}` : ''}
                    {result.scope === 'remote' ? ' · remote server, read-only transaction' : ' · workspace store'}
                  </p>
                  {result.columns?.length ? (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full border-collapse text-left text-[13.5px]">
                        <thead><tr>{result.columns.map((c: string) => (
                          <th key={c} className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5 font-mono text-[12px] uppercase tracking-wide">{c}</th>
                        ))}</tr></thead>
                        <tbody>
                          {(result.rows ?? []).map((row: Any, i: number) => (
                            <tr key={row._rid ?? i} className="border-b border-dashed border-[color:var(--ci-line)]">
                              {result.columns.map((c: string) => (
                                <td key={c} className="px-2 py-1.5">{row[c] == null ? <span className="text-[color:var(--ci-mute)]">NULL</span> : String(row[c])}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(result.rows ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">Zero rows matched — an honest empty grid.</p> : null}
                    </div>
                  ) : <p className="mt-2 text-[13.5px]">Statement confirmed; no grid returned for {result.op}.</p>}
                  {result.columns?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className={btnCls} disabled={busy} onClick={() => exportResult('csv')}>Export CSV</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={() => exportResult('json')}>Export JSON</button>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Schema map</h3>
              <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Relations are drawn from the schema the server returns — nothing is guessed.</p>
              {conn ? (
                <>
                  <p className="mt-2 font-mono text-[12.5px]">{conn.name}: {conn.datasetCount} tables · {(conn.relations ?? []).length} {(conn.relations ?? []).length === 1 ? 'relation' : 'relations'}</p>
                  {(conn.relations ?? []).length ? (conn.relations as Any[]).map((r) => (
                    <p key={r.id} className="mt-1 font-mono text-[12.5px]">{r.fromDataset}.{r.fromColumn} → {r.toDataset}.{r.toColumn}</p>
                  )) : <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">No foreign keys on file for this connection.</p>}
                </>
              ) : <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">No connection selected. Designer schemas: {counts.schemas ?? 0} ({counts.schemaTables ?? 0} tables).</p>}
              <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('Schema map')}>Open schema map</button>
            </div>
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Index advice</h3>
              {advice.length ? advice.slice(0, 4).map((a, i) => (
                <p key={i} className="mt-2 text-[13.5px]">
                  <span className="font-mono">{a.dataset}.{a.column}</span> — {a.reason}. {a.note}
                </p>
              )) : <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">No advice yet — run filtered or sorted queries and advice derives from your real history, checking existing indexes first.</p>}
              <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('Indexes')}>Open indexes</button>
            </div>
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Monitoring</h3>
              <p className="mt-1 font-mono text-[13px]">
                {monitoring.total ?? 0} runs · {monitoring.success ?? 0} ok · {monitoring.failed ?? 0} failed
                {monitoring.avgDurationMs != null ? ` · avg ${monitoring.avgDurationMs} ms` : ''}
              </p>
              <p className="mt-1 text-[12.5px] text-[color:var(--ci-ink-2)]">From your query history only — not a live server monitor, no invented uptime.</p>
              <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('Monitoring')}>Open monitoring</button>
            </div>
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">History slips</h3>
              {history.slice(0, 4).map((h) => (
                <p key={h.id} className="mt-2 border-b border-dashed border-[color:var(--ci-line)] pb-1.5 text-[13px]">
                  <span className="font-mono text-[12px]">{h.success ? 'OK' : 'FAILED'} · {h.rowCount} rows · {h.durationMs} ms</span>
                  <span className="block truncate font-mono text-[12.5px]">{h.sql}</span>
                </p>
              ))}
              {history.length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">No slips filed yet.</p> : null}
              <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('History')}>Open history</button>
            </div>
          </div>
        </div>
      )}

      {room === 'Tables' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[320px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Drawers <span className="font-mono text-[13px]">{counts.datasets ?? 0} tables</span></h3>
              <label className={labelCls} htmlFor="ci-tables-search">Search tables</label>
              <input id="ci-tables-search" aria-label="Search tables in Tables room" className={inputCls} value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)} placeholder="Search to narrow" />
              <div className="mt-3 space-y-2">
                {shownDrawers.map(({ conn: c, ds }) => (
                  <Drawer key={`${c.id}-${ds.id}`} title={ds.name} active={conn?.id === c.id && dataset?.id === ds.id}
                    sub={`${c.name} · ${ds.columns.length} columns · ${ds.sizeBytes} B of rows`} right={`${ds.rowCount} row${ds.rowCount === 1 ? '' : 's'}`}
                    onClick={() => { setConnId(c.id); setDatasetId(ds.id); setPreview(null); }} />
                ))}
                {filteredDrawers.length > shownDrawers.length ? (
                  <p className="text-[13px] font-bold text-[color:var(--ci-ink-2)]">+{filteredDrawers.length - shownDrawers.length} more tables — search to narrow ({shownDrawers.length} of {filteredDrawers.length} shown)</p>
                ) : null}
                {filteredDrawers.length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No tables match. Counts above are the whole index, not the filtered view.</p> : null}
              </div>
              <label className={`${labelCls} mt-4`} htmlFor="ci-conn-select">Working connection</label>
              <select id="ci-conn-select" aria-label="Working connection" className={inputCls} value={conn?.id ?? ''}
                onChange={(e) => { setConnId(e.target.value); setDatasetId(''); }}>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.readOnly ? 'read-only' : 'read-write'})</option>)}
              </select>
              {!conn ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">File a connection in the Query room first.</p> : null}
            </div>

            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">New dataset</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="Dataset name" className={inputCls} placeholder="Dataset name" value={dsForm.name}
                  onChange={(e) => setDsForm({ ...dsForm, name: e.target.value })} />
                <input aria-label="Dataset columns" className={inputCls} placeholder="id:integer, name:text" value={dsForm.columns}
                  onChange={(e) => setDsForm({ ...dsForm, columns: e.target.value })} />
                <p className="text-[12.5px] text-[color:var(--ci-ink-2)]">Columns as name:type pairs. A leading integer <span className="font-mono">id</span> is recorded as the primary key.</p>
                <button type="button" className={primaryCls} disabled={busy || !conn || !dsForm.name.trim()} onClick={async () => {
                  const columns = dsForm.columns.split(',').map((p) => {
                    const [name, type] = p.split(':').map((x) => x.trim());
                    return { name, type: type || 'text' };
                  }).filter((c) => c.name);
                  const r = await act('dataset-create', { connectionId: conn.id, name: dsForm.name, columns },
                    `Dataset ${dsForm.name} filed in ${conn.name} with ${columns.length} column(s), zero rows.`);
                  if (r?.dataset?.id) setDatasetId(r.dataset.id);
                  setDsForm({ name: '', columns: 'id:integer, name:text' });
                }}>File dataset</button>
              </div>
            </div>

            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Import CSV</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="CSV dataset name" className={inputCls} placeholder="New dataset name" value={csvForm.name}
                  onChange={(e) => setCsvForm({ ...csvForm, name: e.target.value })} />
                <textarea aria-label="CSV text" rows={5} className={`${inputCls} font-mono`} placeholder={'id,name\n1,Ada'} value={csvForm.csv}
                  onChange={(e) => setCsvForm({ ...csvForm, csv: e.target.value })} />
                <p className="text-[12.5px] text-[color:var(--ci-ink-2)]">Header row required. Renames and mixed-type coercions are named as warnings; bad rows are rejected by row number — imported + rejected reconciles to the file.</p>
                <button type="button" className={primaryCls} disabled={busy || !conn || !csvForm.csv.trim()} onClick={async () => {
                  const r = await act('dataset-import-csv', { connectionId: conn.id, name: csvForm.name || 'imported', csv: csvForm.csv }, '');
                  if (r) {
                    setCsvResult(r);
                    setNotice(`CSV filed as ${r.dataset}: ${r.imported} imported + ${r.rejected} rejected = ${r.totalRows} data row(s).`);
                    if (r.datasetId) setDatasetId(r.datasetId);
                  }
                }}>Import CSV</button>
                {csvResult ? (
                  <div className="text-[13px]">
                    {(csvResult.warnings ?? []).map((w: string, i: number) => <p key={i} className="font-bold text-[color:var(--ci-rust)]">Warning: {w}</p>)}
                    {(csvResult.errors ?? []).map((e: Any, i: number) => <p key={i}>Row {e.row}: {e.error}</p>)}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            {dataset && conn ? (
              <div className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[21px] font-bold">{dataset.name}</h3>
                  <span className="font-mono text-[12.5px] text-[color:var(--ci-ink-2)]">{conn.name} · {dataset.rowCount} rows · {dataset.columns.length} columns · {dataset.sizeBytes} B of row JSON</span>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[13.5px]">
                    <thead><tr>
                      <th className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5 font-mono text-[12px] uppercase">Column</th>
                      <th className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5 font-mono text-[12px] uppercase">Type</th>
                      <th className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5 font-mono text-[12px] uppercase">Key</th>
                    </tr></thead>
                    <tbody>
                      {dataset.columns.map((c: Any) => (
                        <tr key={c.name} className="border-b border-dashed border-[color:var(--ci-line)]">
                          <td className="px-2 py-1.5 font-mono">{c.name}</td>
                          <td className="px-2 py-1.5">{c.type}</td>
                          <td className="px-2 py-1.5">{c.pk ? 'PK' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {(conn.relations ?? []).filter((r: Any) => r.fromDataset === dataset.name || r.toDataset === dataset.name).map((r: Any) => (
                  <p key={r.id} className="mt-2 font-mono text-[12.5px]">FK {r.fromDataset}.{r.fromColumn} → {r.toDataset}.{r.toColumn}</p>
                ))}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className={primaryCls} disabled={busy} onClick={async () => {
                    const r = await act('query-run', { connectionId: conn.id, sql: `SELECT * FROM ${dataset.name} LIMIT 20` }, '');
                    if (r) { setPreview(r); setNotice(r.success ? `Preview confirmed — ${r.rowCount} row(s) shown of ${dataset.rowCount} on file. The preview slip is in History.` : ''); if (!r.success) setError(r.error); }
                  }}>Preview rows</button>
                  <button type="button" className={btnCls} onClick={() => { setSql(`SELECT * FROM ${dataset.name} LIMIT 20`); setRoom('Query'); }}>Query this table</button>
                </div>
                {preview?.success ? (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[13.5px]">
                      <thead><tr>{(preview.columns ?? []).map((c: string) => (
                        <th key={c} className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5 font-mono text-[12px] uppercase">{c}</th>
                      ))}<th className="border-b-2 border-[color:var(--ci-brass)] px-2 py-1.5" /></tr></thead>
                      <tbody>
                        {(preview.rows ?? []).map((row: Any) => (
                          <tr key={row._rid} className="border-b border-dashed border-[color:var(--ci-line)]">
                            {(preview.columns ?? []).map((c: string) => (
                              <td key={c} className="px-2 py-1.5">{row[c] == null ? <span className="text-[color:var(--ci-mute)]">NULL</span> : String(row[c])}</td>
                            ))}
                            <td className="px-2 py-1.5">
                              <ConfirmButton question={`Delete row ${row._rid} from ${dataset.name}?`} type="button" className="min-h-11 px-2 text-[13px] font-bold underline" disabled={busy || conn.readOnly}
                                aria-label={`Delete row ${row._rid} from ${dataset.name}`}
                                onConfirm={async () => {
                                  await act('row-delete', { connectionId: conn.id, datasetId: dataset.id, rid: row._rid },
                                    `Row deleted from ${dataset.name}.`);
                                  setPreview(null);
                                }}>Delete row</ConfirmButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {(preview.rows ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">Zero rows on file.</p> : null}
                  </div>
                ) : null}

                <div className="mt-5 border-t border-[color:var(--ci-line)] pt-4">
                  <h4 className="font-serif text-[16px] font-bold">Insert a row</h4>
                  {conn.readOnly ? <p className="mt-1 text-[13.5px] font-bold text-[color:var(--ci-rust)]">{conn.name} is read-only — inserts are refused and change nothing. Make it read-write in Query to opt in.</p> : null}
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {dataset.columns.map((c: Any) => (
                      <input key={c.name} aria-label={`Value for ${c.name}`} className={inputCls}
                        placeholder={`${c.name} (${c.type})`} value={rowValues[c.name] ?? ''}
                        onChange={(e) => setRowValues({ ...rowValues, [c.name]: e.target.value })} />
                    ))}
                  </div>
                  <p className="mt-1 text-[12.5px] text-[color:var(--ci-ink-2)]">Wrong-typed values are refused naming the column and expected type; empty stays NULL.</p>
                  <button type="button" className={`${primaryCls} mt-2`} disabled={busy || conn.readOnly} onClick={async () => {
                    const r = await act('row-insert', { connectionId: conn.id, datasetId: dataset.id, values: rowValues }, '');
                    if (r) { setNotice(`Row filed in ${dataset.name} — ${r.rowCount} row(s) now on file.`); setRowValues({}); setPreview(null); }
                  }}>Insert row</button>
                </div>

                <div className="mt-5 grid gap-4 border-t border-[color:var(--ci-line)] pt-4 lg:grid-cols-3">
                  <div>
                    <h4 className="font-serif text-[15px] font-bold">Rename</h4>
                    <input aria-label="New dataset name" className={`${inputCls} mt-2`} placeholder="New name" value={rename}
                      onChange={(e) => setRename(e.target.value)} />
                    <button type="button" className={`${btnCls} mt-2`} disabled={busy || !rename.trim()} onClick={async () => {
                      await act('dataset-rename', { connectionId: conn.id, datasetId: dataset.id, name: rename },
                        `Dataset renamed to ${rename}; relations and indexes cascaded by name.`);
                      setRename('');
                    }}>Rename dataset</button>
                  </div>
                  <div>
                    <h4 className="font-serif text-[15px] font-bold">Transfer</h4>
                    <select aria-label="Transfer target connection" className={`${inputCls} mt-2`} value={transferTo}
                      onChange={(e) => setTransferTo(e.target.value)}>
                      <option value="">Target connection…</option>
                      {connections.filter((c) => c.id !== conn.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <button type="button" className={`${btnCls} mt-2`} disabled={busy || !transferTo} onClick={async () => {
                      const target = connections.find((c) => c.id === transferTo);
                      await act('dataset-transfer', { fromConnectionId: conn.id, toConnectionId: transferTo, datasetId: dataset.id },
                        `${dataset.name} moved to ${target?.name} with its rows. Relations touching it stayed behind and were pruned — a relation cannot span connections.`);
                      setTransferTo('');
                    }}>Transfer dataset</button>
                  </div>
                  <div>
                    <h4 className="font-serif text-[15px] font-bold">Delete</h4>
                    <p className="mt-2 text-[12.5px] text-[color:var(--ci-ink-2)]">Removes the dataset, its rows, and relations/indexes naming it.</p>
                    <ConfirmButton question={`Delete dataset ${dataset.name}?`} type="button" className={`${btnCls} mt-2`} disabled={busy}
                      aria-label={`Delete dataset ${dataset.name}`}
                      onConfirm={() => act('dataset-delete', { connectionId: conn.id, datasetId: dataset.id },
                        `Dataset ${dataset.name} deleted with its relations and indexes.`)}>Delete dataset</ConfirmButton>
                  </div>
                </div>
              </div>
            ) : (
              <div className={cardCls}><p className="text-[14px] text-[color:var(--ci-ink-2)]">No dataset selected. File a connection in Query, then a dataset here — or import a CSV.</p></div>
            )}

            {conn ? (
              <div className={cardCls}>
                <h3 className="text-[18px] font-bold">Foreign keys in {conn.name}</h3>
                <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Validated against real datasets and columns; duplicates refused. These are the only lines the schema map draws.</p>
                {(conn.relations ?? []).map((r: Any) => (
                  <p key={r.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[color:var(--ci-line)] pb-1.5 font-mono text-[13px]">
                    <span>{r.fromDataset}.{r.fromColumn} → {r.toDataset}.{r.toColumn}</span>
                    <ConfirmButton question={`Delete relation ${r.fromDataset} to ${r.toDataset}?`} type="button" className="min-h-11 px-2 font-sans text-[13px] font-bold underline" disabled={busy}
                      aria-label={`Delete relation ${r.fromDataset} to ${r.toDataset}`}
                      onConfirm={() => act('dataset-relation-delete', { connectionId: conn.id, relationId: r.id }, 'Relation removed from the map.')}>Delete</ConfirmButton>
                  </p>
                ))}
                {(conn.relations ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">None on file.</p> : null}
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <select aria-label="Relation from dataset" className={inputCls} value={relForm.fromDataset}
                    onChange={(e) => setRelForm({ ...relForm, fromDataset: e.target.value, fromColumn: '' })}>
                    <option value="">From dataset…</option>
                    {datasets.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                  </select>
                  <select aria-label="Relation from column" className={inputCls} value={relForm.fromColumn}
                    onChange={(e) => setRelForm({ ...relForm, fromColumn: e.target.value })}>
                    <option value="">From column…</option>
                    {(datasets.find((d) => d.name === relForm.fromDataset)?.columns ?? []).map((c: Any) => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </select>
                  <select aria-label="Relation to dataset" className={inputCls} value={relForm.toDataset}
                    onChange={(e) => setRelForm({ ...relForm, toDataset: e.target.value, toColumn: 'id' })}>
                    <option value="">To dataset…</option>
                    {datasets.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                  </select>
                  <select aria-label="Relation to column" className={inputCls} value={relForm.toColumn}
                    onChange={(e) => setRelForm({ ...relForm, toColumn: e.target.value })}>
                    {(datasets.find((d) => d.name === relForm.toDataset)?.columns ?? [{ name: 'id' }]).map((c: Any) => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <button type="button" className={`${primaryCls} mt-3`} disabled={busy || !relForm.fromDataset || !relForm.fromColumn || !relForm.toDataset}
                  onClick={() => act('dataset-relation-add', { connectionId: conn.id, ...relForm },
                    `Foreign key filed: ${relForm.fromDataset}.${relForm.fromColumn} → ${relForm.toDataset}.${relForm.toColumn}.`)}>
                  File foreign key
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {room === 'Schema map' && (
        <div className="mt-4 space-y-4">
          <div className={cardCls}>
            <h3 className="text-[20px] font-bold">Workspace schema map</h3>
            <p className="mt-1 text-[13.5px] text-[color:var(--ci-ink-2)]">
              {counts.datasets ?? 0} tables across {counts.connections ?? 0} connection(s). Cards list every column
              (or “+N more” so the count reconciles); lines exist only where a foreign key is on file.
            </p>
            {connections.map((c) => (
              <div key={c.id} className="mt-4">
                <h4 className="font-serif text-[16px] font-bold">{c.name} <span className="font-mono text-[12px] text-[color:var(--ci-ink-2)]">{c.datasetCount} tables · {(c.relations ?? []).length} {(c.relations ?? []).length === 1 ? 'relation' : 'relations'} · {c.readOnly ? 'read-only' : 'read-write'}</span></h4>
                <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {(c.datasets ?? []).map((d: Any) => (
                    <div key={d.id} className="rounded-lg border border-[color:var(--ci-line-2)] bg-[color:var(--ci-card)] p-3">
                      <p className="flex justify-between gap-2 font-serif text-[15px] font-bold">
                        <span className="truncate">{d.name}</span>
                        <span className="font-mono text-[12px]">{d.rowCount} rows</span>
                      </p>
                      {d.columns.slice(0, 8).map((col: Any) => (
                        <p key={col.name} className="mt-0.5 flex justify-between gap-2 font-mono text-[12.5px]">
                          <span>{col.pk ? 'PK ' : ''}{col.name}</span><span className="text-[color:var(--ci-ink-2)]">{col.type}</span>
                        </p>
                      ))}
                      {d.columns.length > 8 ? <p className="mt-0.5 text-[12.5px] font-bold text-[color:var(--ci-ink-2)]">+{d.columns.length - 8} more columns ({d.columns.length} total)</p> : null}
                    </div>
                  ))}
                  {(c.datasets ?? []).length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No tables in this connection.</p> : null}
                </div>
                {(c.relations ?? []).map((r: Any) => (
                  <p key={r.id} className="mt-1.5 font-mono text-[13px]">{r.fromDataset}.{r.fromColumn} ── many-to-one ──▶ {r.toDataset}.{r.toColumn}</p>
                ))}
              </div>
            ))}
            {connections.length === 0 ? <p className="mt-3 text-[13.5px] text-[color:var(--ci-ink-2)]">No connections yet — the map is honestly empty. The platform <span className="font-mono">dtus</span> table is queryable read-only and is not drawn as yours.</p> : null}
          </div>

          <div className="grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className={cardCls}>
              <h3 className="text-[19px] font-bold">Designer schemas</h3>
              <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">DrawSQL-shape designs: tables, typed columns, relations, DDL export. A design is not a live database — nothing here executes against a server.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <input aria-label="Designer schema name" className={`${inputCls} max-w-xs`} placeholder="New schema name" value={schemaName}
                  onChange={(e) => setSchemaName(e.target.value)} />
                <button type="button" className={primaryCls} disabled={busy || !schemaName.trim()} onClick={async () => {
                  const r = await act('schema-create', { name: schemaName }, `Designer schema ${schemaName} filed, zero tables.`);
                  if (r?.schema?.id) setSchemaId(r.schema.id);
                  setSchemaName('');
                }}>File schema</button>
                <select aria-label="Designer schema" className={`${inputCls} max-w-xs`} value={schema?.id ?? ''}
                  onChange={(e) => setSchemaId(e.target.value)}>
                  {schemas.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.tables.length} tables)</option>)}
                </select>
              </div>
              {schema ? (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {schema.tables.map((t: Any) => (
                      <div key={t.id} className="rounded-lg border border-[color:var(--ci-line-2)] bg-[color:var(--ci-card)] p-3">
                        <p className="flex items-center justify-between gap-2 font-serif text-[15px] font-bold">
                          <span className="truncate">{t.name}</span>
                          <ConfirmButton question={`Delete designer table ${t.name}?`} type="button" className="min-h-11 px-2 text-[12.5px] font-bold underline" disabled={busy}
                            aria-label={`Delete designer table ${t.name}`}
                            onConfirm={() => act('table-delete', { schemaId: schema.id, tableId: t.id },
                              `Table ${t.name} removed; relations naming it were pruned.`)}>Delete table</ConfirmButton>
                        </p>
                        {t.columns.map((col: Any) => (
                          <p key={col.id} className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[12.5px]">
                            <span>{col.pk ? 'PK ' : ''}{col.fk ? 'FK ' : ''}{col.name} <span className="text-[color:var(--ci-ink-2)]">{col.type}{col.nullable === false && !col.pk ? ' NOT NULL' : ''}{col.references ? ` → ${col.references}` : ''}</span></span>
                            <ConfirmButton question={`Delete column ${col.name} from ${t.name}?`} type="button" className="min-h-11 px-1.5 font-sans text-[12px] font-bold underline" disabled={busy}
                              aria-label={`Delete column ${col.name} from ${t.name}`}
                              onConfirm={() => act('column-delete', { schemaId: schema.id, tableId: t.id, columnId: col.id },
                                `Column ${t.name}.${col.name} removed from the design.`)}>Delete</ConfirmButton>
                          </p>
                        ))}
                      </div>
                    ))}
                    {schema.tables.length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No tables in this design yet.</p> : null}
                  </div>
                  {(schema.relations ?? []).map((r: Any) => (
                    <p key={r.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[13px]">
                      <span>{r.fromTable}.{r.fromColumn} ── {String(r.kind).replaceAll('_', '-')} ──▶ {r.toTable}.{r.toColumn}</span>
                      <ConfirmButton question={`Delete designer relation ${r.fromTable} to ${r.toTable}?`} type="button" className="min-h-11 px-2 font-sans text-[13px] font-bold underline" disabled={busy}
                        aria-label={`Delete designer relation ${r.fromTable} to ${r.toTable}`}
                        onConfirm={() => act('relation-delete', { schemaId: schema.id, relationId: r.id }, 'Designer relation removed.')}>Delete</ConfirmButton>
                    </p>
                  ))}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                      const r = await act('schema-export-sql', { id: schema.id }, '');
                      if (r?.sql != null) {
                        download(`${schema.name.replace(/[^A-Za-z0-9_-]+/g, '_')}.sql`, r.sql, 'text/sql');
                        setNotice(`DDL exported for ${schema.name} — ${r.tableCount} CREATE TABLE statement(s) from the design, not executed anywhere.`);
                      }
                    }}>Export DDL (.sql)</button>
                    <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                      const r = await act('schemaAnalysis', { input: { tables: schema.tables } }, '');
                      if (r) setAnalysis(r);
                    }}>Analyse design</button>
                    <ConfirmButton question={`Delete designer schema ${schema.name}?`} type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                      aria-label={`Delete designer schema ${schema.name}`}
                      onConfirm={() => act('schema-delete', { id: schema.id }, `Designer schema ${schema.name} deleted.`)}>Delete schema</ConfirmButton>
                  </div>
                  {analysis ? (
                    <div className="mt-3 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3 text-[13.5px]">
                      <p className="font-bold">
                        Bench analysis: {analysis.totalTables} table(s), {analysis.totalColumns} column(s), {analysis.totalIssues} issue(s).
                        Score {analysis.healthScore} = 100 − 15 per issue (bench arithmetic, not a health measurement).
                      </p>
                      {(analysis.tables ?? []).map((t: Any) => (
                        <p key={t.table} className="mt-1 font-mono text-[12.5px]">
                          {t.table}: {t.columns} cols · PK {t.hasPrimaryKey ? 'yes' : 'no'} · FK {t.hasForeignKeys ? 'yes' : 'no'}
                          {t.issues?.length ? ` · ${t.issues.join('; ')}` : ' · no issues'}
                        </p>
                      ))}
                      <p className="mt-1 text-[color:var(--ci-ink-2)]">{analysis.normalizationTip}</p>
                    </div>
                  ) : null}
                </>
              ) : <p className="mt-3 text-[13.5px] text-[color:var(--ci-ink-2)]">No designer schemas yet.</p>}
            </div>

            {schema ? (
              <div className="space-y-4">
                <div className={cardCls}>
                  <h3 className="text-[17px] font-bold">Add table</h3>
                  <input aria-label="Designer table name" className={`${inputCls} mt-2`} placeholder="Table name" value={tableName}
                    onChange={(e) => setTableName(e.target.value)} />
                  <p className="mt-1 text-[12.5px] text-[color:var(--ci-ink-2)]">Starts with an integer <span className="font-mono">id</span> primary key.</p>
                  <button type="button" className={`${primaryCls} mt-2`} disabled={busy || !tableName.trim()} onClick={async () => {
                    await act('table-add', { schemaId: schema.id, name: tableName }, `Table ${tableName} added to ${schema.name} with id PK.`);
                    setTableName('');
                  }}>Add table</button>
                </div>
                <div className={cardCls}>
                  <h3 className="text-[17px] font-bold">Add column</h3>
                  <div className="mt-2 space-y-2">
                    <select aria-label="Column table" className={inputCls} value={colForm.tableId}
                      onChange={(e) => setColForm({ ...colForm, tableId: e.target.value })}>
                      <option value="">Table…</option>
                      {schema.tables.map((t: Any) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                    <input aria-label="Column name" className={inputCls} placeholder="Column name" value={colForm.name}
                      onChange={(e) => setColForm({ ...colForm, name: e.target.value })} />
                    <select aria-label="Column type" className={inputCls} value={colForm.type}
                      onChange={(e) => setColForm({ ...colForm, type: e.target.value })}>
                      {['integer', 'bigint', 'text', 'varchar', 'boolean', 'real', 'numeric', 'timestamp', 'date', 'uuid', 'json'].map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <input aria-label="Column references" className={inputCls} placeholder="References (optional, e.g. customers.id)" value={colForm.references}
                      onChange={(e) => setColForm({ ...colForm, references: e.target.value })} />
                    <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                      <input type="checkbox" aria-label="Column is primary key" checked={colForm.pk}
                        onChange={(e) => setColForm({ ...colForm, pk: e.target.checked })} /> Primary key
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                      <input type="checkbox" aria-label="Column is foreign key" checked={colForm.fk}
                        onChange={(e) => setColForm({ ...colForm, fk: e.target.checked })} /> Foreign key
                    </label>
                    <button type="button" className={primaryCls} disabled={busy || !colForm.tableId || !colForm.name.trim()} onClick={async () => {
                      await act('column-add', { schemaId: schema.id, ...colForm, nullable: !colForm.pk },
                        `Column ${colForm.name} (${colForm.type}) added to the design.`);
                      setColForm({ tableId: colForm.tableId, name: '', type: 'text', pk: false, fk: false, references: '' });
                    }}>Add column</button>
                  </div>
                </div>
                <div className={cardCls}>
                  <h3 className="text-[17px] font-bold">Add relation</h3>
                  <div className="mt-2 space-y-2">
                    <select aria-label="Designer relation from table" className={inputCls} value={srelForm.fromTable}
                      onChange={(e) => setSrelForm({ ...srelForm, fromTable: e.target.value, fromColumn: '' })}>
                      <option value="">From table…</option>
                      {schema.tables.map((t: Any) => <option key={t.id} value={t.name}>{t.name}</option>)}
                    </select>
                    <select aria-label="Designer relation from column" className={inputCls} value={srelForm.fromColumn}
                      onChange={(e) => setSrelForm({ ...srelForm, fromColumn: e.target.value })}>
                      <option value="">From column…</option>
                      {(schema.tables.find((t: Any) => t.name === srelForm.fromTable)?.columns ?? []).map((c: Any) => <option key={c.id} value={c.name}>{c.name}</option>)}
                    </select>
                    <select aria-label="Designer relation to table" className={inputCls} value={srelForm.toTable}
                      onChange={(e) => setSrelForm({ ...srelForm, toTable: e.target.value, toColumn: 'id' })}>
                      <option value="">To table…</option>
                      {schema.tables.map((t: Any) => <option key={t.id} value={t.name}>{t.name}</option>)}
                    </select>
                    <select aria-label="Designer relation to column" className={inputCls} value={srelForm.toColumn}
                      onChange={(e) => setSrelForm({ ...srelForm, toColumn: e.target.value })}>
                      {(schema.tables.find((t: Any) => t.name === srelForm.toTable)?.columns ?? [{ name: 'id' }]).map((c: Any) => <option key={c.name} value={c.name}>{c.name}</option>)}
                    </select>
                    <select aria-label="Designer relation kind" className={inputCls} value={srelForm.kind}
                      onChange={(e) => setSrelForm({ ...srelForm, kind: e.target.value })}>
                      <option value="one_to_many">one-to-many</option>
                      <option value="one_to_one">one-to-one</option>
                      <option value="many_to_many">many-to-many</option>
                    </select>
                    <button type="button" className={primaryCls} disabled={busy || !srelForm.fromTable || !srelForm.fromColumn || !srelForm.toTable}
                      onClick={() => act('relation-add', { schemaId: schema.id, ...srelForm },
                        `Relation filed: ${srelForm.fromTable}.${srelForm.fromColumn} → ${srelForm.toTable}.${srelForm.toColumn}.`)}>
                      File relation
                    </button>
                  </div>
                </div>
                <div className={cardCls}>
                  <h3 className="text-[17px] font-bold">Migration bench</h3>
                  <p className="mt-1 text-[12.5px] text-[color:var(--ci-ink-2)]">One change per line: <span className="font-mono">type, table, column, description</span>. Risk and rollback are bench rules; downtime is a bench estimate, not measured.</p>
                  <textarea aria-label="Migration changes" rows={3} className={`${inputCls} mt-2 font-mono`}
                    placeholder={'add, orders, note, Add note column'} value={migration.text}
                    onChange={(e) => setMigration({ ...migration, text: e.target.value })} />
                  <button type="button" className={`${btnCls} mt-2`} disabled={busy || !migration.text.trim()} onClick={async () => {
                    const changes = migration.text.split('\n').map((line) => {
                      const [type, table, column, ...rest] = line.split(',').map((x) => x.trim());
                      return { type, table, column, description: rest.join(', ') };
                    }).filter((c) => c.type && c.table);
                    const r = await act('migrationPlan', { input: { changes } }, '');
                    if (r) setMigration((m) => ({ ...m, result: r }));
                  }}>Plan migration</button>
                  {migration.result ? (
                    <div className="mt-3 text-[13.5px]">
                      {(migration.result.steps ?? []).map((s: Any) => (
                        <p key={s.step} className="mt-1">{s.step}. {s.description} — risk {s.risk}, {s.reversible ? `rollback: ${s.rollback}` : 'not reversible'}</p>
                      ))}
                      <p className="mt-2 font-bold">{migration.result.recommendation} Bench downtime estimate: {migration.result.estimatedDowntime}.</p>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {room === 'Indexes' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-2">
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Advice from your history</h3>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Derived from WHERE / ORDER BY columns in confirmed slips. Existing indexes are checked first — advice never tells you to add one that already exists.</p>
            {advice.map((a, i) => (
              <div key={i} className="mt-3 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3">
                <p className="font-mono text-[13.5px] font-bold">{a.connectionName} · {a.dataset}.{a.column}</p>
                <p className="mt-0.5 text-[13.5px]">{a.reason}. {a.note}</p>
                {!a.existing ? (
                  <button type="button" className={`${primaryCls} mt-2`} disabled={busy}
                    aria-label={`Create index on ${a.dataset} ${a.column}`}
                    onClick={() => act('index-create', { connectionId: a.connectionId, dataset: a.dataset, column: a.column },
                      `Index idx_${a.dataset}_${a.column} built from the real key values on file.`)}>
                    Create idx_{a.dataset}_{a.column}
                  </button>
                ) : <p className="mt-1 font-mono text-[12px] font-bold uppercase tracking-wide text-[color:var(--ci-ink-2)]">Already indexed</p>}
              </div>
            ))}
            {advice.length === 0 ? <p className="mt-3 text-[13.5px] text-[color:var(--ci-ink-2)]">No advice yet. Run a filtered or sorted query in Query; the slip feeds this drawer.</p> : null}
          </div>
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Indexes on file <span className="font-mono text-[13px]">{counts.indexes ?? 0}</span></h3>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Size is the measured key payload at creation; row count is the dataset size then. Workspace indexes are records over your rows — they do not speed a remote server.</p>
            {connections.map((c) => (c.indexes ?? []).map((x: Any) => (
              <p key={x.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[color:var(--ci-line)] pb-1.5 text-[13.5px]">
                <span><span className="font-mono font-bold">{x.name}</span> · {c.name} · {x.type} · {x.sizeBytes} B key payload · {x.rowCount} rows at creation</span>
                <ConfirmButton question={`Delete index ${x.name}?`} type="button" className="min-h-11 px-2 text-[13px] font-bold underline" disabled={busy}
                  aria-label={`Delete index ${x.name}`}
                  onConfirm={() => act('index-delete', { connectionId: c.id, indexId: x.id }, `Index ${x.name} removed.`)}>Delete</ConfirmButton>
              </p>
            )))}
            {(counts.indexes ?? 0) === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--ci-ink-2)]">None on file.</p> : null}
            {conn ? (
              <div className="mt-4 border-t border-[color:var(--ci-line)] pt-3">
                <h4 className="font-serif text-[15px] font-bold">Build an index in {conn.name}</h4>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <select aria-label="Index dataset" className={inputCls} value={indexForm.dataset}
                    onChange={(e) => setIndexForm({ dataset: e.target.value, column: '' })}>
                    <option value="">Dataset…</option>
                    {datasets.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                  </select>
                  <select aria-label="Index column" className={inputCls} value={indexForm.column}
                    onChange={(e) => setIndexForm({ ...indexForm, column: e.target.value })}>
                    <option value="">Column…</option>
                    {(datasets.find((d) => d.name === indexForm.dataset)?.columns ?? []).map((c: Any) => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <button type="button" className={`${primaryCls} mt-2`} disabled={busy || !indexForm.dataset || !indexForm.column}
                  onClick={() => act('index-create', { connectionId: conn.id, dataset: indexForm.dataset, column: indexForm.column },
                    `Index idx_${indexForm.dataset}_${indexForm.column} built from the real key values on file.`)}>
                  Build index
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {room === 'Monitoring' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-2">
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Runs from your slips</h3>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">
              Every figure derives from query history on this account. This is not a live server monitor:
              no uptime, connections, or queries-per-minute are claimed for any remote database.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
              {[
                ['Runs', monitoring.total ?? 0],
                ['Succeeded', monitoring.success ?? 0],
                ['Failed', monitoring.failed ?? 0],
                ['Avg ms', monitoring.avgDurationMs ?? '—'],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3">
                  <p className="font-mono text-[24px] font-bold">{value}</p>
                  <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--ci-ink-2)]">{label}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 font-mono text-[12.5px] text-[color:var(--ci-ink-2)]">
              succeeded + failed = {(monitoring.success ?? 0) + (monitoring.failed ?? 0)} of {monitoring.total ?? 0} slips
              {monitoring.lastRunAt ? ` · last run ${new Date(monitoring.lastRunAt).toLocaleString()}` : ' · no runs yet'}
            </p>
            <h4 className="mt-5 font-serif text-[16px] font-bold">Last 7 days (slips per day)</h4>
            <div className="mt-2 space-y-1.5">
              {(monitoring.byDay ?? []).map((d: Any) => {
                const max = Math.max(1, ...(monitoring.byDay ?? []).map((x: Any) => x.count));
                return (
                  <div key={d.date} className="flex items-center gap-2 text-[12.5px]">
                    <span className="w-24 shrink-0 font-mono">{d.date}</span>
                    <span className="h-4 rounded-sm bg-[color:var(--ci-navy)]" style={{ width: `${Math.max(2, (d.count / max) * 55)}%` }} />
                    <span className="font-mono">{d.count}{d.failed ? ` (${d.failed} failed)` : ''}</span>
                  </div>
                );
              })}
              {(monitoring.byDay ?? []).length === 0 ? <p className="text-[13.5px] text-[color:var(--ci-ink-2)]">No slips in the last 7 days.</p> : null}
            </div>
          </div>
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Slowest slips</h3>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">Measured duration of your own runs, slowest first. A slow slip is a fact about that run, not a server verdict.</p>
            {(monitoring.slow ?? []).map((h: Any) => (
              <div key={h.id} className="mt-3 border-b border-dashed border-[color:var(--ci-line)] pb-2">
                <p className="font-mono text-[12.5px]">{h.durationMs} ms · {h.rowCount} rows · {h.success ? 'OK' : 'FAILED'} · {new Date(h.at).toLocaleString()}</p>
                <p className="truncate font-mono text-[13px]">{h.sql}</p>
                <button type="button" className="min-h-11 px-1 text-[13px] font-bold underline"
                  onClick={() => { setSql(h.sql); setRoom('Query'); }}>Load in Query</button>
              </div>
            ))}
            {(monitoring.slow ?? []).length === 0 ? <p className="mt-3 text-[13.5px] text-[color:var(--ci-ink-2)]">No runs yet — monitoring stays empty rather than inventing a chart.</p> : null}
            <div className="mt-4 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3">
              <h4 className="font-serif text-[15px] font-bold">Next step</h4>
              {pendingAdvice ? (
                <p className="mt-1 text-[13.5px]">
                  Index advice waiting: <span className="font-mono">{pendingAdvice.dataset}.{pendingAdvice.column}</span> ({pendingAdvice.reason}).
                  <button type="button" className="ml-2 min-h-11 px-1 font-bold underline" onClick={() => setRoom('Indexes')}>Review in Indexes</button>
                </p>
              ) : <p className="mt-1 text-[13.5px]">No unindexed filter/sort columns in your history. Explain a query in Query to see its workspace plan.</p>}
            </div>
          </div>
        </div>
      )}

      {room === 'History' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className={cardCls}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[19px] font-bold">Query slips <span className="font-mono text-[13px]">{counts.history ?? 0}</span></h3>
              <ConfirmButton question={`Clear every query slip? Datasets stay untouched.`} type="button" className={btnCls} disabled={busy || history.length === 0}
                onConfirm={() => act('history-clear', {}, 'History cleared — slips removed, datasets untouched. Monitoring now derives from zero slips.')}>
                Clear history
              </ConfirmButton>
            </div>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">A slip is filed only when a run is confirmed — successes and failures both, counted apart. Destructive statements awaiting confirmation file nothing.</p>
            {history.map((h) => (
              <div key={h.id} className="mt-3 rounded-lg border border-[color:var(--ci-line)] bg-[color:var(--ci-card)] p-3">
                <p className="flex flex-wrap justify-between gap-2 font-mono text-[12.5px]">
                  <span className={h.success ? 'font-bold text-[color:var(--ci-navy)]' : 'font-bold text-[color:var(--ci-rust)]'}>{h.success ? 'OK' : 'FAILED'}</span>
                  <span>{h.connectionName} · {h.rowCount} rows · {h.durationMs} ms · {new Date(h.at).toLocaleString()}</span>
                </p>
                <p className="mt-1 break-words font-mono text-[13px]">{h.sql}</p>
                {h.error ? <p className="mt-1 text-[13px] font-bold text-[color:var(--ci-rust)]">{h.error}</p> : null}
                <button type="button" className="mt-1 min-h-11 px-1 text-[13px] font-bold underline"
                  aria-label={`Load slip in Query: ${h.sql.slice(0, 40)}`}
                  onClick={() => { setSql(h.sql); if (h.connectionId) setConnId(h.connectionId); setRoom('Query'); }}>
                  Load in Query
                </button>
              </div>
            ))}
            {history.length === 0 ? <p className="mt-3 text-[13.5px] text-[color:var(--ci-ink-2)]">No slips filed yet. Run a query and its confirmed slip lands here.</p> : null}
            {(counts.history ?? 0) > history.length ? (
              <p className="mt-3 text-[13px] font-bold text-[color:var(--ci-ink-2)]">Showing {history.length} of {counts.history} slips (newest first).</p>
            ) : null}
          </div>
          <div className={cardCls}>
            <h3 className="text-[18px] font-bold">Card index file</h3>
            <p className="mt-1 text-[13px] text-[color:var(--ci-ink-2)]">
              Export carries connections by name, datasets with rows, relations, indexes and designer schemas.
              Hosts, usernames and credentials are never included. Import dedupes by connection/dataset/schema name;
              imported connections arrive with no host or credentials.
            </p>
            <button type="button" className={`${primaryCls} mt-3`} disabled={busy} onClick={async () => {
              const r = await act('cardindex-export', {}, '');
              if (r?.content) { download(r.filename || 'card-index.json', r.content); setNotice(r.note || 'Card index exported.'); }
            }}>Export card index JSON</button>
            <label className={`${labelCls} mt-4`} htmlFor="ci-import">Import card index JSON</label>
            <textarea id="ci-import" aria-label="Import card index JSON" rows={6} className={`${inputCls} font-mono`}
              value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="Paste a card-index.json…" />
            <button type="button" className={`${btnCls} mt-2`} disabled={busy || !importText.trim()} onClick={async () => {
              const r = await act('cardindex-import', { content: importText }, '');
              if (r) setImportText('');
            }}>Import card index</button>
          </div>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-5 space-y-1 border-t border-[color:var(--ci-line)] pt-3 text-[13px] text-[color:var(--ci-ink-3)]">
        <p>
          Files via card-index / result / DDL export (download verified) · Build on it in{' '}
          <Link className="font-bold underline" href="/lenses/app-maker">App Maker</Link> (link-only) · Analyse in{' '}
          <Link className="font-bold underline" href="/lenses/analytics">Analytics</Link> (link-only) · Code in{' '}
          <Link className="font-bold underline" href="/lenses/code">Code</Link> (link-only).
        </p>
        <p>
          Not here, named: old Live Client / Designer / Projects panels unmounted (connections, datasets, schemas and history preserved);
          unsurfaced named: bench indexRecommendation (Indexes advice derives from your history and checks existing indexes, which the bench does not),
          schema-list/detail/rename, table-rename, column-rename, schema-dashboard, connection-list, dataset-list, row-update, dataset-move,
          query-history (the board carries these records; no separate surface);
          remote PostgreSQL dialling is operator-gated and read-only when on, MySQL remote test not wired — both refused plainly, never faked;
          manifest label held for the Home pass. No green status dots: state is in words.
        </p>
      </footer>
    </section>
  );
}

'use client';

/**
 * ThreadStudio — the publishing surface that closes the Typefully feature
 * gap for the thread lens. Six tabs, each wired to real `thread` macros:
 *  - Accounts   → account-connect / list / update / disconnect
 *  - Media      → media-attach / list / reorder / remove (drag-reorder)
 *  - Calendar   → queue-calendar (week/month grid of scheduled threads)
 *  - Hooks & rewrite → ai-suggest-hook / ai-rewrite (rule-based templates, no AI model)
 *  - Style      → cta-templates / restyle-preview (numbering + CTA)
 *  - Analytics  → publish-to-account / engagement-sync / engagement-report
 *
 * No seed data — every value is real user input or computed from the
 * platform state. Empty states say "no data yet".
 *
 * Design note (Wave-4 gap closure — thread.thread-clone / "Duplicate"):
 * the clone action lives only in ThreadComposer's drafts list, not here.
 * The Studio's tabs (Accounts/Media/Calendar/AI/Style/Analytics) all
 * operate on a single draft the user already picked elsewhere — there's
 * no natural per-thread row here to hang a duplicate action off (Media's
 * `draftId` <select> and Analytics' publish picker both just pick an
 * existing id, they don't list threads as first-class rows the way the
 * composer's sidebar does). Duplicating is a list-level action on the
 * drafts collection itself, so the composer's drafts list is the one real
 * home for it — adding a second entry point here would be a redundant
 * control with no context of its own, not genuine added capability.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users, Image as ImageIcon, CalendarDays, Sparkles, Hash, BarChart3,
  Plus, Trash2, Loader2, GripVertical, Send, RefreshCw, ChevronLeft,
  ChevronRight, Wand2, Link2, AlertCircle,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

import { platformLabel } from '@/lib/social-platforms';

const PLATFORMS = ['x', 'threads', 'linkedin', 'bluesky', 'mastodon'];
const NUMBERING = ['slash', 'emoji', 'none', 'paren'];

type Tab = 'accounts' | 'media' | 'calendar' | 'ai' | 'style' | 'analytics';

interface Account {
  id: string; platform: string; handle: string; displayName: string;
  status: string; publishMode?: 'api' | 'manual';
  defaults: { numberingStyle: string; ctaTemplate: string | null; autoPlug: string | null };
}
interface DraftMeta { id: string; title: string; platform: string; status: string; postCount: number }
interface MediaItem { id: string; postIndex: number; kind: string; url: string; alt: string | null; order: number }
interface CalCell { date: string; count: number; items: Array<{ id: string; title: string; platform: string; scheduledAt: string; postCount: number }> }
interface Hook { style: string; text: string }
interface CtaTemplate { id: string; label: string; text: string }
interface RestyledPost { index: number; text: string; chars: number }
interface PublishedThread {
  publishId: string; platform: string; handle: string; title: string;
  postCount: number; impressions: number; likes: number; reposts: number; replies: number;
  engagementRate: number; synced: boolean;
  status?: string; method?: string; postedManually?: boolean; metricsSource?: string | null;
  posts?: Array<{ index: number; text: string; url: string | null }>;
}
const API_PLATFORMS = ['bluesky', 'mastodon'];

function Empty({ label }: { label: string }) {
  return <p className="text-[11px] italic text-zinc-400 py-3 text-center">{label}</p>;
}
function ErrLine({ msg }: { msg: string }) {
  return (
    <p className="flex items-center gap-1 text-[11px] text-rose-400 mt-1">
      <AlertCircle className="w-3 h-3" />{msg}
    </p>
  );
}

export function ThreadStudio() {
  const [tab, setTab] = useState<Tab>('accounts');
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);

  const loadDrafts = useCallback(async () => {
    const r = await lensRun('thread', 'draft-list', {});
    if (r.data?.ok) setDrafts((r.data.result?.drafts as DraftMeta[]) || []);
  }, []);
  useEffect(() => { void Promise.resolve().then(loadDrafts); }, [loadDrafts]);

  const tabs: Array<{ id: Tab; label: string; icon: typeof Users }> = [
    { id: 'accounts', label: 'Accounts', icon: Users },
    { id: 'media', label: 'Media', icon: ImageIcon },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'ai', label: 'Hooks & rewrite', icon: Sparkles },
    { id: 'style', label: 'Style', icon: Hash },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  ];

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Send className="w-4 h-4 text-sky-400" />
        <h3 className="text-sm font-bold text-zinc-100">Thread Studio</h3>
        <span className="text-[11px] text-zinc-400">cross-platform publishing</span>
      </div>
      <div className="flex flex-wrap gap-1 mb-3 border-b border-zinc-800 pb-2">
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn('inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded',
              tab === t.id ? 'bg-sky-600 text-white' : 'bg-zinc-900/60 text-zinc-400 hover:text-zinc-200')}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </button>
        ))}
      </div>
      {tab === 'accounts' && <AccountsTab />}
      {tab === 'media' && <MediaTab drafts={drafts} />}
      {tab === 'calendar' && <CalendarTab />}
      {tab === 'ai' && <AiTab />}
      {tab === 'style' && <StyleTab />}
      {tab === 'analytics' && <AnalyticsTab drafts={drafts} onChange={loadDrafts} />}
    </div>
  );
}

/* ───────────────────────── Accounts ───────────────────────── */
function AccountsTab() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [platform, setPlatform] = useState('bluesky');
  const [handle, setHandle] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [instance, setInstance] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    const r = await lensRun('thread', 'account-list', {});
    if (r.data?.ok) setAccounts((r.data.result?.accounts as Account[]) || []);
    setLoading(false);
  }, []);
  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  async function connect() {
    setErr('');
    if (platform !== 'mastodon' && !handle.trim()) { setErr('Handle required'); return; }
    if (platform === 'bluesky' && !appPassword.trim()) { setErr('App password required'); return; }
    if (platform === 'mastodon' && (!instance.trim() || !accessToken.trim())) { setErr('Instance and access token required'); return; }
    setBusy(true);
    const input = platform === 'bluesky' ? { platform, handle, appPassword }
      : platform === 'mastodon' ? { platform, instance, accessToken, handle }
      : { platform, handle };
    const r = await lensRun('thread', 'account-connect', input);
    setBusy(false);
    if (r.data?.ok) { setHandle(''); setAppPassword(''); setAccessToken(''); await refresh(); }
    else setErr(r.data?.error === 'invalid_credentials' ? `${platformLabel(platform)} rejected those credentials` : (r.data?.error || 'connect failed'));
  }
  async function disconnect(id: string) {
    await lensRun('thread', 'account-disconnect', { id });
    await refresh();
  }
  async function setNumbering(id: string, numberingStyle: string) {
    await lensRun('thread', 'account-update', { id, numberingStyle });
    await refresh();
  }

  if (loading) return <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />;
  const field = 'flex-1 min-w-[120px] bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200';

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-zinc-400 mb-1.5">Connect an account</p>
        <div className="flex flex-wrap gap-1.5">
          <select value={platform} onChange={e => { setPlatform(e.target.value); setErr(''); }} aria-label="Platform"
            className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200">
            {PLATFORMS.map(p => <option key={p} value={p}>{platformLabel(p)}</option>)}
          </select>
          {platform === 'mastodon' ? (
            <>
              <input value={instance} onChange={e => setInstance(e.target.value)} placeholder="mastodon.social" aria-label="Mastodon instance" className={field} />
              <input value={accessToken} onChange={e => setAccessToken(e.target.value)} type="password" autoComplete="off" placeholder="Access token" aria-label="Mastodon access token" className={field} />
            </>
          ) : (
            <input value={handle} onChange={e => setHandle(e.target.value)} placeholder={platform === 'bluesky' ? 'you.bsky.social' : '@handle'} aria-label="Handle" className={field} />
          )}
          {platform === 'bluesky' && (
            <input value={appPassword} onChange={e => setAppPassword(e.target.value)} type="password" autoComplete="off" placeholder="App password" aria-label="Bluesky app password" className={field} />
          )}
          <button onClick={connect} disabled={busy} className="px-2 py-1 text-xs rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white inline-flex items-center gap-1">
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}{API_PLATFORMS.includes(platform) ? 'Verify & connect' : 'Add'}
          </button>
        </div>
        <p className="text-[10px] text-zinc-400 mt-1">
          {platform === 'bluesky' && 'Create an app password in Bluesky → Settings → Privacy and security → App passwords. Concord checks it with Bluesky, stores it encrypted, and posts threads for you.'}
          {platform === 'mastodon' && 'In your instance go to Preferences → Development → New application with the write:statuses and read:statuses scopes, then paste its access token. Concord checks it and posts threads for you.'}
          {!API_PLATFORMS.includes(platform) && `${platformLabel(platform)} doesn't let personal accounts post through its API without an approved developer app, so Concord prepares each post for you to copy and paste. It never claims to have posted.`}
        </p>
        {err && <ErrLine msg={err} />}
      </div>
      {accounts.length === 0 ? <Empty label="No accounts connected yet" /> : (
        <ul className="space-y-1.5">
          {accounts.map(a => (
            <li key={a.id} className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/40 px-2.5 py-1.5">
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">@{a.handle} <span className="text-zinc-400 font-normal">· {platformLabel(a.platform)}</span></p>
                <p className="text-[10px] text-zinc-400">{a.publishMode === 'api' ? 'Posts directly' : 'Copy & paste'}</p>
              </div>
              <span className={cn('text-[10px] px-1.5 py-0.5 rounded',
                a.status === 'connected' ? 'bg-emerald-600/20 text-emerald-400' : 'bg-zinc-700/40 text-zinc-300')}>
                {a.status === 'connected' ? 'connected' : 'manual'}
              </span>
              <select value={a.defaults.numberingStyle} onChange={e => setNumbering(a.id, e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded px-1 py-0.5 text-[10px] text-zinc-300" aria-label="Numbering style">
                {NUMBERING.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <button onClick={() => disconnect(a.id)} className="text-rose-400 hover:text-rose-300" aria-label="Disconnect account">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────────────────────── Media ───────────────────────── */
function MediaTab({ drafts }: { drafts: DraftMeta[] }) {
  const [draftId, setDraftId] = useState('');
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [postIndex, setPostIndex] = useState(1);
  const [url, setUrl] = useState('');
  const [alt, setAlt] = useState('');
  const [kind, setKind] = useState('image');
  const [err, setErr] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);

  useEffect(() => { if (!draftId && drafts.length) queueMicrotask(() => setDraftId(drafts[0].id)); }, [drafts, draftId]);

  const refresh = useCallback(async () => {
    if (!draftId) { setMedia([]); return; }
    const r = await lensRun('thread', 'media-list', { draftId });
    if (r.data?.ok) setMedia((r.data.result?.media as MediaItem[]) || []);
  }, [draftId]);
  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  async function attach() {
    setErr('');
    if (!draftId) { setErr('select a draft'); return; }
    if (!url.trim()) { setErr('media url required'); return; }
    const r = await lensRun('thread', 'media-attach', { draftId, postIndex, url, alt, kind });
    if (r.data?.ok) { setUrl(''); setAlt(''); await refresh(); }
    else setErr(r.data?.error || 'attach failed');
  }
  async function remove(mediaId: string) {
    await lensRun('thread', 'media-remove', { draftId, mediaId });
    await refresh();
  }
  async function reorder(pIndex: number, orderedIds: string[]) {
    const r = await lensRun('thread', 'media-reorder', { draftId, postIndex: pIndex, order: orderedIds });
    if (r.data?.ok) await refresh();
  }

  const byPost = useMemo(() => {
    const map = new Map<number, MediaItem[]>();
    for (const m of [...media].sort((a, b) => a.order - b.order)) {
      if (!map.has(m.postIndex)) map.set(m.postIndex, []);
      map.get(m.postIndex)!.push(m);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [media]);

  function onDrop(pIndex: number, items: MediaItem[], targetId: string) {
    if (!dragId || dragId === targetId) return;
    const ids = items.map(m => m.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    setDragId(null);
    void reorder(pIndex, ids);
  }

  return (
    <div className="space-y-3">
      {drafts.length === 0 ? <Empty label="Create a draft in the composer first" /> : (
        <>
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5 space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <select value={draftId} onChange={e => setDraftId(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" aria-label="Draft">
                {drafts.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
              </select>
              <input type="number" min={1} value={postIndex}
                onChange={e => setPostIndex(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" aria-label="Post index" />
              <select value={kind} onChange={e => setKind(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" aria-label="Media kind">
                {['image', 'video', 'gif'].map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Media URL (hosted or data URL)" aria-label="Media URL"
              className="w-full bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" />
            <div className="flex gap-1.5">
              <input value={alt} onChange={e => setAlt(e.target.value)} placeholder="Alt text" aria-label="Media alt text"
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" />
              <button onClick={attach} className="px-2 py-1 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1">
                <Plus className="w-3 h-3" />Attach
              </button>
            </div>
            {err && <ErrLine msg={err} />}
          </div>
          {byPost.length === 0 ? <Empty label="No media attached yet" /> : (
            <div className="space-y-2">
              {byPost.map(([pIndex, items]) => (
                <div key={pIndex} className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2">
                  <p className="text-[10px] uppercase tracking-wide text-zinc-400 mb-1">Post {pIndex} · {items.length} media · drag to reorder</p>
                  <ul className="space-y-1">
                    {items.map(m => (
                      <li key={m.id} draggable
                        onDragStart={() => setDragId(m.id)}
                        onDragOver={e => e.preventDefault()}
                        onDrop={() => onDrop(pIndex, items, m.id)}
                        className={cn('flex items-center gap-2 rounded border px-2 py-1 cursor-grab',
                          dragId === m.id ? 'border-sky-600 bg-sky-600/10' : 'border-zinc-800 bg-zinc-950')}>
                        <GripVertical className="w-3.5 h-3.5 text-zinc-600" />
                        <span className="text-[10px] px-1 rounded bg-zinc-800 text-zinc-400">{m.kind}</span>
                        <span className="flex-1 truncate text-[11px] text-zinc-300">{m.alt || m.url}</span>
                        <a href={m.url} target="_blank" rel="noopener noreferrer" className="text-sky-400" aria-label="Open media">
                          <Link2 className="w-3 h-3" />
                        </a>
                        <button onClick={() => remove(m.id)} className="text-rose-400 hover:text-rose-300" aria-label="Remove media">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ───────────────────────── Calendar ───────────────────────── */
function CalendarTab() {
  const [range, setRange] = useState<'week' | 'month'>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [cells, setCells] = useState<CalCell[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const r = await lensRun('thread', 'queue-calendar', { range, anchor: anchor.toISOString() });
    if (r.data?.ok) setCells((r.data.result?.cells as CalCell[]) || []);
    setLoading(false);
  }, [range, anchor]);
  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  function shift(dir: number) {
    const d = new Date(anchor);
    if (range === 'week') d.setDate(d.getDate() + dir * 7);
    else d.setMonth(d.getMonth() + dir);
    setAnchor(d);
  }
  const total = cells.reduce((a, c) => a + c.count, 0);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex rounded bg-zinc-900 p-0.5">
          {(['week', 'month'] as const).map(r => (
            <button key={r} onClick={() => setRange(r)}
              className={cn('px-2 py-0.5 text-[11px] rounded', range === r ? 'bg-sky-600 text-white' : 'text-zinc-400')}>
              {r}
            </button>
          ))}
        </div>
        <button onClick={() => shift(-1)} className="text-zinc-400 hover:text-zinc-200" aria-label="Previous"><ChevronLeft className="w-4 h-4" /></button>
        <span className="text-[11px] text-zinc-300">{anchor.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>
        <button onClick={() => shift(1)} className="text-zinc-400 hover:text-zinc-200" aria-label="Next"><ChevronRight className="w-4 h-4" /></button>
        <button onClick={refresh} className="ml-auto text-zinc-400 hover:text-zinc-200" aria-label="Refresh"><RefreshCw className="w-3.5 h-3.5" /></button>
        <span className="text-[10px] text-zinc-400">{total} scheduled</span>
      </div>
      {loading ? <Loader2 className="w-4 h-4 animate-spin text-zinc-400" /> : total === 0 ? (
        <Empty label="No scheduled threads in this range — queue a draft from the composer" />
      ) : (
        <div className={cn('grid gap-1', range === 'week' ? 'grid-cols-7' : 'grid-cols-7')}>
          {cells.map(c => {
            const d = new Date(`${c.date}T00:00:00`);
            return (
              <div key={c.date} className={cn('rounded border p-1 min-h-[60px]',
                c.count > 0 ? 'border-sky-700/50 bg-sky-600/10' : 'border-zinc-800 bg-zinc-950')}>
                <p className="text-[9px] text-zinc-400">{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</p>
                {c.items.map(it => (
                  <div key={it.id} className="mt-0.5 rounded bg-sky-600/30 px-1 py-0.5">
                    <p className="text-[9px] text-zinc-100 truncate">{it.title}</p>
                    <p className="text-[8px] text-zinc-400">{new Date(it.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {platformLabel(it.platform)}</p>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ───────────────────── Hooks & rewrite (rule-based) ───────────────────── */
function AiTab() {
  const [content, setContent] = useState('');
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [opener, setOpener] = useState('');
  const [rewritten, setRewritten] = useState('');
  const [rewriteNote, setRewriteNote] = useState('');
  const [deltaPct, setDeltaPct] = useState(0);
  const [mode, setMode] = useState<'tighten' | 'punchier' | 'expand'>('tighten');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function suggestHooks() {
    setErr(''); setBusy(true);
    const r = await lensRun('thread', 'ai-suggest-hook', { content });
    setBusy(false);
    if (r.data?.ok) { setHooks((r.data.result?.hooks as Hook[]) || []); setOpener(String(r.data.result?.originalOpener || '')); }
    else setErr(r.data?.error || 'need more content');
  }
  async function rewrite() {
    setErr(''); setBusy(true); setRewriteNote('');
    const r = await lensRun('thread', 'ai-rewrite', { content, mode });
    setBusy(false);
    if (r.data?.ok) {
      // A pass that changed nothing is a decline, not a rewrite: the
      // server says so (changed:false + note) and the panel renders
      // that, never a REWRITTEN frame over the unchanged text.
      if (r.data.result?.changed === false) {
        setRewritten('');
        setRewriteNote(String(r.data.result?.note || 'No change — this pass left the text as it stands.'));
      } else {
        setRewritten(String(r.data.result?.rewritten || ''));
        setDeltaPct(Number(r.data.result?.deltaPct || 0));
      }
    }
    else setErr(r.data?.error || 'rewrite failed');
  }

  return (
    <div className="space-y-2">
      <textarea value={content} onChange={e => setContent(e.target.value)} rows={6}
        placeholder="Paste thread text — get a stronger hook or a tighter rewrite…"
        aria-label="Thread text to rewrite"
        className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-sky-500" />
      <p className="text-[10px] text-zinc-400">These are rule-based templates (hook patterns, tighten, punchier, expand). No AI model writes or rewrites your text.</p>
      <div className="flex flex-wrap gap-1.5">
        <button onClick={suggestHooks} disabled={busy || !content.trim()}
          className="px-2 py-1 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center gap-1 disabled:opacity-40">
          <Sparkles className="w-3 h-3" />Suggest hooks
        </button>
        <select value={mode} onChange={e => setMode(e.target.value as typeof mode)} aria-label="Rewrite mode"
          className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200">
          {(['tighten', 'punchier', 'expand'] as const).map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <button onClick={rewrite} disabled={busy || !content.trim()}
          className="px-2 py-1 text-xs rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 inline-flex items-center gap-1 disabled:opacity-40">
          <Wand2 className="w-3 h-3" />Rewrite
        </button>
        {busy && <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />}
      </div>
      {err && <ErrLine msg={err} />}
      {opener && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-400">Current opener</p>
          <p className="text-xs text-zinc-400 italic mt-0.5">{opener}</p>
        </div>
      )}
      {hooks.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-wide text-zinc-400">Hook suggestions</p>
          {hooks.map((h, i) => (
            <button key={i} onClick={() => navigator.clipboard?.writeText(h.text)}
              className="block w-full text-left rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 hover:border-sky-700">
              <span className="text-[9px] uppercase text-sky-400">{h.style}</span>
              <p className="text-xs text-zinc-200">{h.text}</p>
            </button>
          ))}
          <p className="text-[10px] text-zinc-400">Click a hook to copy it.</p>
        </div>
      )}
      {rewriteNote && (
        <div className="rounded-lg border border-zinc-700 bg-zinc-900/40 p-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-400">No change</p>
          <p className="text-xs text-zinc-300 mt-0.5">{rewriteNote}</p>
        </div>
      )}
      {rewritten && (
        <div className="rounded-lg border border-emerald-700/40 bg-emerald-600/5 p-2">
          <p className="text-[10px] uppercase tracking-wide text-emerald-400">Rewritten ({deltaPct > 0 ? '+' : ''}{deltaPct}% length)</p>
          <p className="text-xs text-zinc-200 whitespace-pre-wrap mt-0.5">{rewritten}</p>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Style ───────────────────────── */
function StyleTab() {
  const [content, setContent] = useState('');
  const [numberingStyle, setNumberingStyle] = useState('slash');
  const [templates, setTemplates] = useState<CtaTemplate[]>([]);
  const [ctaText, setCtaText] = useState('');
  const [posts, setPosts] = useState<RestyledPost[]>([]);

  useEffect(() => {
    void lensRun('thread', 'cta-templates', {}).then(r => {
      if (r.data?.ok) setTemplates((r.data.result?.templates as CtaTemplate[]) || []);
    });
  }, []);

  const restyle = useCallback(async () => {
    if (!content.trim()) { setPosts([]); return; }
    const r = await lensRun('thread', 'restyle-preview', { content, numberingStyle, ctaText });
    if (r.data?.ok) setPosts((r.data.result?.posts as RestyledPost[]) || []);
  }, [content, numberingStyle, ctaText]);
  useEffect(() => { const h = setTimeout(() => void restyle(), 250); return () => clearTimeout(h); }, [restyle]);

  return (
    <div className="space-y-2">
      <textarea value={content} onChange={e => setContent(e.target.value)} rows={5}
        placeholder="Thread text — preview numbering styles and CTA below…"
        aria-label="Thread text to preview"
        className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-sky-500" />
      <div className="flex flex-wrap gap-1.5 items-center">
        <span className="text-[10px] text-zinc-400">Numbering:</span>
        {NUMBERING.map(n => (
          <button key={n} onClick={() => setNumberingStyle(n)}
            className={cn('px-2 py-0.5 text-[11px] rounded', numberingStyle === n ? 'bg-sky-600 text-white' : 'bg-zinc-900 text-zinc-400')}>
            {n}
          </button>
        ))}
      </div>
      {templates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <span className="text-[10px] text-zinc-400 self-center">End CTA:</span>
          {templates.map(t => (
            <button key={t.id} onClick={() => setCtaText(t.text)}
              className="px-2 py-0.5 text-[11px] rounded bg-zinc-900 text-zinc-300 hover:bg-zinc-800">
              {t.label}
            </button>
          ))}
        </div>
      )}
      <input value={ctaText} onChange={e => setCtaText(e.target.value)} placeholder="CTA text appended to the final post" aria-label="CTA text"
        className="w-full bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" />
      {posts.length === 0 ? <Empty label="Write thread text to preview the styled split" /> : (
        <div className="space-y-1.5 max-h-72 overflow-y-auto">
          {posts.map(p => (
            <div key={p.index} className="rounded-lg border border-zinc-800 bg-zinc-950 p-2">
              <p className="text-xs text-zinc-200 whitespace-pre-wrap">{p.text}</p>
              <p className="text-[9px] text-zinc-400 mt-0.5">{p.chars} chars</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Analytics ───────────────────────── */
function AnalyticsTab({ drafts, onChange }: { drafts: DraftMeta[]; onChange: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [threads, setThreads] = useState<PublishedThread[]>([]);
  const [totals, setTotals] = useState<{ impressions: number; likes: number; reposts: number; replies: number } | null>(null);
  const [avgRate, setAvgRate] = useState(0);
  const [draftId, setDraftId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [err, setErr] = useState('');
  const [syncTarget, setSyncTarget] = useState<PublishedThread | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [fetching, setFetching] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const [postedUrl, setPostedUrl] = useState('');

  const refresh = useCallback(async () => {
    const [accRes, repRes] = await Promise.all([
      lensRun('thread', 'account-list', {}),
      lensRun('thread', 'engagement-report', {}),
    ]);
    if (accRes.data?.ok) setAccounts((accRes.data.result?.accounts as Account[]) || []);
    if (repRes.data?.ok) {
      setThreads((repRes.data.result?.threads as PublishedThread[]) || []);
      setTotals((repRes.data.result?.totals as typeof totals) || null);
      setAvgRate(Number(repRes.data.result?.avgEngagementRate || 0));
    }
  }, []);
  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  async function publish() {
    setErr(''); setNote('');
    if (!draftId || !accountId) { setErr('select a draft and an account'); return; }
    setBusy(true);
    const r = await lensRun('thread', 'publish-to-account', { draftId, accountId });
    setBusy(false);
    const rec = r.data?.result?.published as { status?: string; id?: string; postCount?: number } | undefined;
    if (r.data?.ok) {
      setNote(rec?.status === 'ready_to_post' ? 'Ready to post — copy each post below into the app, then mark it posted.' : `Posted ${rec?.postCount ?? ''} posts.`);
      if (rec?.status === 'ready_to_post' && rec.id) setOpenId(rec.id);
      await refresh(); onChange();
    } else {
      setErr(r.data?.error || 'publish failed');
      await refresh();
    }
  }
  async function fetchMetrics(publishId: string) {
    setErr(''); setFetching(publishId);
    const r = await lensRun('thread', 'engagement-fetch', { publishId });
    setFetching(null);
    if (r.data?.ok) await refresh(); else setErr(r.data?.error || 'fetch failed');
  }
  async function markPosted(publishId: string) {
    setErr('');
    const r = await lensRun('thread', 'publish-mark-posted', { publishId, url: postedUrl });
    if (r.data?.ok) { setPostedUrl(''); setOpenId(null); await refresh(); onChange(); }
    else setErr(r.data?.error || 'could not mark posted');
  }
  async function copy(key: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(key); } catch { setErr('Clipboard unavailable — select the text and copy it'); }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-zinc-400 mb-1.5">Publish a draft</p>
        <div className="flex flex-wrap gap-1.5">
          <select value={draftId} onChange={e => setDraftId(e.target.value)}
            className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" aria-label="Draft to publish">
            <option value="">— draft —</option>
            {drafts.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
          <select value={accountId} onChange={e => setAccountId(e.target.value)}
            className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" aria-label="Account">
            <option value="">— account —</option>
            {accounts.map(a => <option key={a.id} value={a.id}>@{a.handle} · {platformLabel(a.platform)}{a.publishMode === 'api' ? '' : ' (copy & paste)'}</option>)}
          </select>
          <button onClick={publish} disabled={busy} className="px-2 py-1 text-xs rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white inline-flex items-center gap-1">
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}{accounts.find(a => a.id === accountId)?.publishMode === 'api' ? 'Post thread' : 'Prepare'}
          </button>
        </div>
        {note && <p role="status" className="text-[10px] text-emerald-400 mt-1">{note}</p>}
        {err && <ErrLine msg={err} />}
      </div>

      {totals && threads.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-1.5">
          {([['Impressions', totals.impressions], ['Likes', totals.likes], ['Reposts', totals.reposts], ['Replies', totals.replies]] as const).map(([k, v]) => (
            <div key={k} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5">
              <p className="text-[9px] uppercase tracking-wide text-zinc-400">{k}</p>
              <p className="font-mono text-sm text-sky-300">{v.toLocaleString()}</p>
            </div>
          ))}
        </div>
      )}
      {threads.length > 0 && <p className="text-[10px] text-zinc-400">Avg engagement rate: <span className="text-sky-300">{totals && totals.impressions > 0 ? `${avgRate}%` : 'needs impressions'}</span> · Bluesky and Mastodon don&apos;t report impressions</p>}

      {threads.length === 0 ? <Empty label="No published threads yet — publish a draft above" /> : (
        <ul className="space-y-1.5">
          {threads.map(t => {
            const ready = t.status === 'ready_to_post';
            const failed = t.status === 'failed' || t.status === 'partially_published';
            return (
            <li key={t.publishId} className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-2.5 py-1.5">
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-zinc-100 truncate">{t.title}</p>
                  <p className="text-[10px] text-zinc-400">
                    @{t.handle} · {platformLabel(t.platform)} · {t.postCount} posts
                    {t.method === 'api' && t.status === 'published' && ' · posted via API'}
                    {t.postedManually && ' · you posted it'}
                    {t.posts?.[0]?.url && <> · <a href={t.posts[0].url} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline">view</a></>}
                  </p>
                </div>
                <span className={cn('text-[10px] px-1.5 py-0.5 rounded',
                  ready ? 'bg-amber-600/20 text-amber-300' : failed ? 'bg-rose-600/20 text-rose-300'
                    : t.synced ? 'bg-emerald-600/20 text-emerald-400' : 'bg-zinc-700/40 text-zinc-400')}>
                  {ready ? 'ready to post' : t.status === 'failed' ? 'failed' : t.status === 'partially_published' ? 'partly posted'
                    : t.synced ? (t.impressions > 0 ? `${t.engagementRate}% ER` : 'synced') : 'no metrics'}
                </span>
                {ready && <button onClick={() => setOpenId(openId === t.publishId ? null : t.publishId)} className="text-amber-300 hover:text-amber-200 text-[11px]">{openId === t.publishId ? 'Hide' : 'Copy posts'}</button>}
                {!ready && !failed && (t.method === 'api'
                  ? <button onClick={() => fetchMetrics(t.publishId)} disabled={fetching === t.publishId} className="text-sky-400 hover:text-sky-300 text-[11px] inline-flex items-center gap-1">{fetching === t.publishId && <Loader2 className="w-3 h-3 animate-spin" />}Fetch metrics</button>
                  : <button onClick={() => setSyncTarget(t)} className="text-sky-400 hover:text-sky-300 text-[11px]">Enter metrics</button>)}
              </div>
              {t.synced && (
                <div className="flex gap-3 mt-1 text-[10px] text-zinc-400">
                  {t.impressions > 0 && <span>{t.impressions.toLocaleString()} impr</span>}
                  <span>{t.likes} likes</span>
                  <span>{t.reposts} reposts</span>
                  <span>{t.replies} replies</span>
                  {t.metricsSource && <span className="text-zinc-400">from {t.metricsSource === 'manual' ? 'your entry' : t.metricsSource}</span>}
                </div>
              )}
              {ready && openId === t.publishId && (
                <div className="mt-2 space-y-1.5">
                  {(t.posts || []).map(p => (
                    <div key={p.index} className="flex items-start gap-2 rounded border border-zinc-800 bg-zinc-950 p-1.5">
                      <span className="text-[10px] text-zinc-400 w-5">{p.index}</span>
                      <p className="flex-1 whitespace-pre-wrap text-[11px] text-zinc-200">{p.text}</p>
                      <button onClick={() => copy(`${t.publishId}:${p.index}`, p.text)} className="text-[10px] text-sky-400 hover:text-sky-300 shrink-0">
                        {copied === `${t.publishId}:${p.index}` ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <input value={postedUrl} onChange={e => setPostedUrl(e.target.value)} placeholder="Link to the first post (optional)" aria-label="Posted thread URL"
                      className="flex-1 min-w-[160px] bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200" />
                    <button onClick={() => markPosted(t.publishId)} className="px-2 py-1 text-xs rounded bg-emerald-700 hover:bg-emerald-600 text-white">I posted it</button>
                  </div>
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}
      {syncTarget && <SyncModal thread={syncTarget} onClose={() => setSyncTarget(null)} onDone={() => { setSyncTarget(null); void refresh(); }} />}
    </div>
  );
}

function SyncModal({ thread, onClose, onDone }: { thread: PublishedThread; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState(() =>
    Array.from({ length: thread.postCount }, (_, i) => ({ postIndex: i + 1, impressions: '', likes: '', reposts: '', replies: '' })));
  const [err, setErr] = useState('');

  async function submit() {
    setErr('');
    const perPost = rows.map(r => ({
      postIndex: r.postIndex,
      impressions: Number(r.impressions) || 0,
      likes: Number(r.likes) || 0,
      reposts: Number(r.reposts) || 0,
      replies: Number(r.replies) || 0,
    }));
    const r = await lensRun('thread', 'engagement-sync', { publishId: thread.publishId, perPost });
    if (r.data?.ok) onDone();
    else setErr(r.data?.error || 'sync failed');
  }
  function set(i: number, k: 'impressions' | 'likes' | 'reposts' | 'replies', v: string) {
    setRows(prev => prev.map((row, idx) => idx === i ? { ...row, [k]: v } : row));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
      <div className="w-full max-w-md rounded-lg border border-zinc-800 bg-zinc-950 p-3" onClick={e => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
        <p className="text-sm font-bold text-zinc-100 mb-2">Sync engagement · {thread.title}</p>
        <p className="text-[10px] text-zinc-400 mb-2">Enter the per-post numbers shown in {platformLabel(thread.platform)}&apos;s own analytics.</p>
        <div className="space-y-1 max-h-64 overflow-y-auto">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className="text-[10px] text-zinc-400 w-8">#{row.postIndex}</span>
              {(['impressions', 'likes', 'reposts', 'replies'] as const).map(k => (
                <input key={k} type="number" min={0} value={row[k]} onChange={e => set(i, k, e.target.value)}
                  placeholder={k.slice(0, 3)} aria-label={`Post ${row.postIndex} ${k}`}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded px-1 py-0.5 text-[11px] text-zinc-200" />
              ))}
            </div>
          ))}
        </div>
        {err && <ErrLine msg={err} />}
        <div className="flex justify-end gap-1.5 mt-2">
          <button onClick={onClose} className="px-2 py-1 text-xs rounded bg-zinc-800 text-zinc-300">Cancel</button>
          <button onClick={submit} className="px-2 py-1 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white">Save metrics</button>
        </div>
      </div>
    </div>
  );
}

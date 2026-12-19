'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Search, PanelRight } from 'lucide-react';
import { api, lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { MessageStream, type Message } from '@/components/message/MessageStream';
import { ThreadPane } from '@/components/message/ThreadPane';
import { MessageRequests } from '@/components/message/MessageRequests';
import { SafetyBar, MESSAGES_PRIVACY_LINE } from '@/components/message/SafetyBar';
import { ActivityFeed, ScheduledList, SnoozedList } from '@/components/message/SidePanels';
import { HuddlePanel } from '@/components/message/HuddlePanel';
import { FilesPanel } from '@/components/message/FilesPanel';
import { IntegrationsPanel } from '@/components/message/IntegrationsPanel';
import { NotificationPrefsPanel } from '@/components/message/NotificationPrefsPanel';
import { DirectoryPanel } from '@/components/message/DirectoryPanel';
import { RecipientSearchInput, type UserResult } from '@/components/message/RecipientSearchInput';
import { plainSendError } from '@/components/message/sendErrors';
import { Avatar } from './shared';
import { TubeComposer } from './Composer';
import { TubeDmThread } from './TubeDmThread';
import { NewChat } from './NewChat';
import './tube.css';

interface DmConv { id: string; otherUserId: string; otherDisplayName?: string | null; otherHandle?: string | null; lastMessage?: { content?: string; createdAt?: string | number; at?: string | number }; unreadCount?: number }
interface Chan { id: string; name: string; kind: 'channel' | 'dm' | 'group_dm'; isPrivate?: boolean; topic?: string; unread: number; lastTs: string | null; lastPreview: string; archived?: boolean; participants?: string[]; createdBy?: string }
type Tab = 'chats' | 'activity' | 'files' | 'people' | 'scheduled' | 'huddles' | 'snoozed' | 'alerts' | 'apps';
type Sel = { kind: 'dm'; id: string } | { kind: 'channel'; id: string } | { kind: 'newdm'; userId: string } | null;

interface Row { key: string; sel: NonNullable<Sel>; name: string; preview: string; ts: number; unread: number; avatarKind: 'person' | 'channel'; group: 'People' | 'Channels' | 'Groups' }

const TABS: { id: Tab; label: string }[] = [
  { id: 'chats', label: 'Chats' }, { id: 'activity', label: 'Mentions' }, { id: 'files', label: 'Files' }, { id: 'people', label: 'People' },
];
const MORE: { id: Tab; label: string }[] = [
  { id: 'scheduled', label: 'Scheduled' }, { id: 'snoozed', label: 'Snoozed' }, { id: 'huddles', label: 'Huddles' },
  { id: 'alerts', label: 'Notifications' }, { id: 'apps', label: 'Apps' },
];

function when(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts); const now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function TubeDesk({ composeSignal = 0 }: { composeSignal?: number }) {
  const { user } = useAuth();
  const myId = user?.id ?? null;
  const [tab, setTab] = useState<Tab>('chats');
  const [convos, setConvos] = useState<DmConv[]>([]);
  const [chans, setChans] = useState<Chan[]>([]);
  const [sel, setSel] = useState<Sel>(null);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [pane, setPane] = useState<'list' | 'chat'>('list');
  const [threadRootId, setThreadRootId] = useState<string | null>(null);
  const [threadRoot, setThreadRoot] = useState<Message | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string | null; handle: string | null; isYou: boolean; isCreator: boolean }[]>([]);
  const [addQuery, setAddQuery] = useState('');
  const [drawerNote, setDrawerNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get('/api/social/dm/conversations');
      setConvos(((r.data?.conversations ?? []) as DmConv[]).filter((c) => c && c.otherUserId));
    } catch { /* stays as it was */ }
    try {
      const r = await lensRun('message', 'channels-list', {});
      if (r.data?.ok) setChans(((r.data.result?.channels ?? []) as Chan[]).filter((c) => !c.archived));
    } catch { /* stays as it was */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useSmartPolling(load, 8000, { enabled: true, immediate: false });
  useEffect(() => { if (composeSignal > 0) { setTab('chats'); setCreating(true); setPane('list'); } }, [composeSignal]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const c of convos) {
      const raw = c.lastMessage?.createdAt ?? c.lastMessage?.at;
      out.push({ key: `dm:${c.id}`, sel: { kind: 'dm', id: c.id }, name: c.otherDisplayName || 'Someone', preview: c.lastMessage?.content || '', ts: raw ? new Date(raw).getTime() : 0, unread: c.unreadCount ?? 0, avatarKind: 'person', group: 'People' });
    }
    for (const c of chans) {
      const person = c.kind !== 'channel';
      out.push({ key: `ch:${c.id}`, sel: { kind: 'channel', id: c.id }, name: person ? c.name : `#${c.name}`, preview: c.lastPreview, ts: c.lastTs ? new Date(c.lastTs).getTime() : 0, unread: c.unread, avatarKind: person ? 'person' : 'channel', group: person ? 'Groups' : 'Channels' });
    }
    const q = filter.trim().toLowerCase();
    return out
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.preview.toLowerCase().includes(q))
      .sort((a, b) => (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0) || b.ts - a.ts);
  }, [convos, chans, filter]);

  const unreadTotal = rows.reduce((n, r) => n + r.unread, 0);
  const activeChan = sel?.kind === 'channel' ? chans.find((c) => c.id === sel.id) ?? null : null;
  const activeDm = sel?.kind === 'dm' ? convos.find((c) => c.id === sel.id) ?? null : null;

  // The member list for the open channel, by name.
  useEffect(() => {
    setMembers([]); setDrawerNote(null);
    if (!activeChan) return;
    void lensRun('message', 'channels-members', { channelId: activeChan.id }).then((r) => {
      if (r.data?.ok) setMembers(r.data.result?.members ?? []);
    }).catch(() => {});
  }, [activeChan?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function open(s: NonNullable<Sel>) {
    setSel(s); setTab('chats'); setPane('chat'); setThreadRootId(null); setThreadRoot(null); setDrawer(false);
  }
  function openThread(rootId: string) {
    setThreadRootId(rootId);
    if (!activeChan) return;
    void lensRun('message', 'messages-list', { channelId: activeChan.id, limit: 200 }).then((r) => {
      setThreadRoot(((r.data?.result?.messages || []) as Message[]).find((m) => m.id === rootId) || null);
    });
  }
  async function addPerson(u: UserResult) {
    if (!activeChan) return;
    setAddQuery('');
    const r = await lensRun('message', 'channels-members-add', { channelId: activeChan.id, userIds: [u.id] });
    if (r.data?.ok === false) { setDrawerNote("That person can't be added."); return; }
    setDrawerNote(`${u.displayName || u.username} was added.`);
    const m = await lensRun('message', 'channels-members', { channelId: activeChan.id });
    if (m.data?.ok) setMembers(m.data.result?.members ?? []);
  }
  async function leave() {
    if (!activeChan || !confirm(`Leave ${activeChan.name}?`)) return;
    await lensRun('message', 'channels-leave', { channelId: activeChan.id });
    setSel(null); setPane('list'); setDrawer(false); void load();
  }

  const dmName = sel?.kind === 'newdm' ? 'New message' : activeDm?.otherDisplayName || 'Someone';
  const channelPanel = activeChan ?? chans[0] ?? null;
  const inChat = tab === 'chats' && sel;

  async function startDm(userId: string) {
    const existing = convos.find((c) => c.otherUserId === userId);
    if (existing) { open({ kind: 'dm', id: existing.id }); return; }
    open({ kind: 'newdm', userId });
  }

  return (
    <div className="tube" data-drawer={drawer && inChat ? 'open' : 'closed'} data-pane={pane}>
      <aside className="tube-list" aria-label="Conversations">
        <div className="tube-list-head">
          <h1 className="tube-title">Messages</h1>
          <button type="button" className="tube-new" onClick={() => setCreating((v) => !v)} aria-expanded={creating}><Plus size={16} aria-hidden /> New</button>
        </div>
        {creating && <NewChat onClose={() => setCreating(false)} onCreated={(id) => { void load(); open({ kind: 'channel', id }); }} onOpenDm={(uid) => void startDm(uid)} />}
        <div className="tube-search">
          <Search size={16} aria-hidden />
          <input aria-label="Search conversations" placeholder="Search conversations" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <nav className="tube-tabs" aria-label="Messages sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" className="tube-tab" aria-pressed={tab === t.id} onClick={() => { setTab(t.id); setPane('chat'); }}>
              {t.label}{t.id === 'chats' && unreadTotal > 0 ? <span className="tube-count">{unreadTotal}</span> : null}
            </button>
          ))}
          <label className="tube-tab" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span className="sr-only">More sections</span>
            <select aria-label="More sections" value={MORE.some((m) => m.id === tab) ? tab : ''} onChange={(e) => { if (e.target.value) { setTab(e.target.value as Tab); setPane('chat'); } }} style={{ background: 'transparent', color: 'inherit', border: 0, font: 'inherit' }}>
              <option value="" style={{ color: '#000' }}>More</option>
              {MORE.map((m) => <option key={m.id} value={m.id} style={{ color: '#000' }}>{m.label}</option>)}
            </select>
          </label>
        </nav>
        <MessageRequests onChanged={load} />
        {rows.length === 0 ? (
          <div className="tube-empty">
            <strong>{filter ? 'Nothing matches' : 'No conversations yet'}</strong>
            {filter ? 'Try another name.' : 'Press New to message someone, make a group, or start a channel.'}
          </div>
        ) : (
          <ul className="tube-rows">
            {rows.map((r) => (
              <li key={r.key}>
                <button type="button" className="tube-row" data-unread={r.unread > 0} aria-current={sel?.kind === r.sel.kind && 'id' in sel && 'id' in r.sel && sel.id === r.sel.id} onClick={() => open(r.sel)}>
                  <Avatar name={r.name} kind={r.avatarKind} />
                  <span className="tube-row-main">
                    <span className="tube-row-name" style={r.unread ? { fontWeight: 700 } : undefined}>{r.name}</span>
                    <span className="tube-row-preview">{r.preview || (r.group === 'Channels' ? 'No messages yet' : 'Say hello')}</span>
                  </span>
                  <span className="tube-row-meta">
                    <span>{when(r.ts)}</span>
                    {r.unread > 0 && <span className="tube-dot" aria-label={`${r.unread} unread`}>{r.unread}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="tube-fine" style={{ padding: '0 14px 12px' }} data-testid="privacy-line">{MESSAGES_PRIVACY_LINE}</p>
      </aside>

      <section className="tube-main" aria-label="Conversation">
        {tab !== 'chats' ? (
          <>
            <header className="tube-head">
              <button type="button" className="tube-back" onClick={() => setPane('list')} aria-label="Back to conversations"><ArrowLeft size={20} aria-hidden /></button>
              <h2>{[...TABS, ...MORE].find((t) => t.id === tab)?.label}</h2>
            </header>
            <div className="tube-panel">
              {tab === 'activity' && <ActivityFeed />}
              {tab === 'scheduled' && <ScheduledList onChanged={load} />}
              {tab === 'snoozed' && <SnoozedList />}
              {tab === 'people' && <DirectoryPanel />}
              {tab === 'files' && (channelPanel ? <FilesPanel channelId={channelPanel.id} channelName={channelPanel.name} /> : <p className="tube-empty">Open a channel first. Files are kept per channel.</p>)}
              {tab === 'huddles' && (channelPanel ? <HuddlePanel channelId={channelPanel.id} channelName={channelPanel.name} /> : <p className="tube-empty">Open a channel first to start a huddle.</p>)}
              {tab === 'apps' && (channelPanel ? <IntegrationsPanel channelId={channelPanel.id} channelName={channelPanel.name} /> : <p className="tube-empty">Open a channel first to use apps.</p>)}
              {tab === 'alerts' && <NotificationPrefsPanel channels={chans.map((c) => ({ id: c.id, name: c.name }))} />}
            </div>
          </>
        ) : !sel ? (
          <div className="tube-empty" style={{ margin: 'auto' }}>
            <strong>Pick a conversation</strong>
            Choose one from the list, or press New to start one.
          </div>
        ) : (
          <>
            {sel.kind === 'channel' && activeChan && (
              <div style={{ display: 'contents' }}>
                <MessageStream channel={activeChan} onOpenThread={openThread} onMessageActivity={load} onBack={() => setPane('list')} onDetails={() => setDrawer((v) => !v)} detailsOpen={drawer} />
              </div>
            )}
            {(sel.kind === 'dm' || sel.kind === 'newdm') && (
              <>
                <header className="tube-head">
                  <button type="button" className="tube-back" onClick={() => setPane('list')} aria-label="Back to conversations"><ArrowLeft size={20} aria-hidden /></button>
                  <Avatar name={dmName} />
                  <h2>{dmName}</h2>
                  {sel.kind === 'dm' && activeDm?.otherHandle && <small>@{activeDm.otherHandle}</small>}
                  <button type="button" className="tube-icon-btn" style={{ marginLeft: 'auto' }} aria-pressed={drawer} aria-label="Details" onClick={() => setDrawer((v) => !v)}><PanelRight size={18} aria-hidden /></button>
                </header>
                {sel.kind === 'dm' && activeDm ? (
                  <TubeDmThread key={activeDm.id} conversationId={activeDm.id} otherUserId={activeDm.otherUserId} otherName={dmName} myId={myId} onActivity={load} />
                ) : sel.kind === 'newdm' ? (
                  <NewDmStart userId={sel.userId} myId={myId} onSent={async (convId) => { await load(); open({ kind: 'dm', id: convId }); }} />
                ) : null}
              </>
            )}
          </>
        )}
      </section>

      {drawer && inChat && (
        <aside className="tube-drawer" aria-label="Details">
          {activeChan ? (
            <>
              <h3>{activeChan.kind === 'channel' ? `#${activeChan.name}` : activeChan.name}</h3>
              {activeChan.topic && <p className="tube-fine" style={{ margin: 0 }}>{activeChan.topic}</p>}
              <h3>People · {members.length}</h3>
              <ul className="tube-people">
                {members.map((m) => (
                  <li key={m.id}><Avatar name={m.name || 'Someone'} /><span>{m.name || 'Someone'}{m.isYou ? ' (you)' : ''}{m.isCreator ? ' · started it' : ''}</span></li>
                ))}
              </ul>
              {activeChan.kind !== 'dm' && (
                <div>
                  <p className="tube-fine" style={{ margin: '0 0 4px' }}>Add someone</p>
                  <RecipientSearchInput value={addQuery} onChange={setAddQuery} onPick={(u) => void addPerson(u)} />
                </div>
              )}
              {drawerNote && <p role="status" className="tube-fine" style={{ margin: 0 }}>{drawerNote}</p>}
              {activeChan.kind !== 'dm' && <button type="button" className="tube-btn" onClick={() => void leave()}>Leave</button>}
            </>
          ) : activeDm ? (
            <>
              <h3>{dmName}</h3>
              <SafetyBar userId={activeDm.otherUserId} name={dmName} onBlocked={() => { setSel(null); setPane('list'); setDrawer(false); void load(); }} />
            </>
          ) : null}
        </aside>
      )}
      {threadRootId && activeChan && (
        <div role="dialog" aria-label="Thread" style={{ position: 'fixed', right: 16, bottom: 16, top: 96, width: 'min(380px, 92vw)', zIndex: 40, background: 'var(--tube-surface, #1b1d22)', border: '1px solid rgba(255,255,255,.12)', borderRadius: 16, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <ThreadPane channelId={activeChan.id} rootId={threadRootId} root={threadRoot} onClose={() => { setThreadRootId(null); setThreadRoot(null); }} onActivity={load} />
        </div>
      )}
    </div>
  );
}

/** First message to someone you have no conversation with yet. */
function NewDmStart({ userId, myId, onSent }: { userId: string; myId: string | null; onSent: (conversationId: string) => void | Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  void myId;
  return (
    <>
      <div className="tube-scroll"><div className="tube-spacer" /><p className="tube-empty">Write your first message below.</p></div>
      <FirstComposer error={error} onSend={async (text) => {
        setError(null);
        try {
          const r = await api.post('/api/social/dm', { toUserId: userId, content: text }, { inlineError: true });
          if (r.data?.ok === false) throw new Error(r.data?.error || 'failed');
          const convId = r.data?.message?.conversationId;
          if (convId) await onSent(convId);
          return true;
        } catch (e: unknown) {
          const ax = e as { response?: { data?: { error?: string } }; message?: string };
          setError(plainSendError(ax.response?.data?.error ?? ax.message));
          return false;
        }
      }} />
    </>
  );
}

function FirstComposer({ onSend, error }: { onSend: (t: string) => Promise<boolean>; error: string | null }) {
  return <TubeComposer placeholder="Write a message" onSend={onSend} error={error} />;
}

export default TubeDesk;

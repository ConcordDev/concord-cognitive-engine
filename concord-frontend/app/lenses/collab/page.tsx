'use client';

/**
 * Collab — rooms, documents, sessions.
 *
 * room-list is the left pane of the Rooms view. Open a room calls
 * room-open, then shows the title only after room-list contains that
 * id and the same title, and shows the note only after room-detail
 * returns that same note. A blank title is not sent. A blank note is
 * not sent. Title and note live in collab_rooms, so a server restart
 * still lists them.
 *
 * FIX-collab-001 mounted the rest of the floor on this page: the
 * Documents and Sessions views are the domain's own substrate
 * components (CollabDocWorkspace, CollabHub), previously built and
 * mounted nowhere; a room now carries members with tiers, an invite
 * flow, a discussion thread and a presence roster
 * (RoomSharingPanel), and rooms shared with the signed-in user ride
 * room-list marked as shared.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { CollabDocWorkspace } from '@/components/collab/CollabDocWorkspace';
import { CollabHub } from '@/components/collab/CollabHub';
import { RoomSharingPanel } from '@/components/collab/RoomSharingPanel';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { lensRun } from '@/lib/api/client';

interface RoomRow {
  id: string;
  title: string;
  note: string;
  shared?: boolean;
  myTier?: string;
  archived?: boolean;
}

type Phase = 'loading' | 'ready' | 'error';

function rowsFrom(rows: unknown): { id: string; title: string; shared?: boolean; myTier?: string; archived?: boolean }[] {
  if (!Array.isArray(rows)) return [];
  const out: { id: string; title: string; shared?: boolean; myTier?: string; archived?: boolean }[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { id?: string }).id;
    const title = (row as { title?: string }).title;
    if (typeof id !== 'string' || !id) continue;
    if (typeof title !== 'string' || !title.trim()) continue;
    const shared = (row as { shared?: unknown }).shared === true;
    const myTier = (row as { myTier?: unknown }).myTier;
    const archived = (row as { archived?: unknown }).archived === true;
    out.push({
      id, title: title.trim(),
      ...(shared ? { shared: true } : {}),
      ...(typeof myTier === 'string' ? { myTier } : {}),
      ...(archived ? { archived: true } : {}),
    });
  }
  return out;
}

function noteFrom(room: unknown): string {
  if (!room || typeof room !== 'object') return '';
  const note = (room as { note?: unknown }).note;
  return typeof note === 'string' ? note : '';
}

function isWarming(message: string): boolean {
  return /service_overloaded|event_loop_lag|status code 503/i.test(message);
}

/** Room titles cap at 200 — the same limit the input validator and
 *  the room store enforce, so a title the form accepts always reads
 *  back exactly as typed. */
const TITLE_MAX = 200;

/** Server wording never reaches the user raw: map the known cases to
 *  a plain sentence (the audit found the validator's raw "Input too
 *  long: input.title: 301 chars (max 200)" rendered as the error). */
function friendlyRoomError(message: string, fallback: string): string {
  if (/input too long/i.test(message)) {
    return `That title is too long — keep it to ${TITLE_MAX} characters or fewer.`;
  }
  if (/room title required/i.test(message)) return 'A title is required.';
  if (/room note required/i.test(message)) return 'A note is required.';
  if (/service_overloaded|event_loop_lag|status code 503/i.test(message)) {
    return 'Concord is warming up — give it a moment and try again.';
  }
  // Anything else the server said passes through — the floor build's
  // states pin that surfacing; only the audited raw wordings are mapped.
  return message || fallback;
}

async function runCollab<T>(name: string, input: Record<string, unknown>, fallback: string): Promise<T> {
  let last = fallback;
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await lensRun<T>('collab', name, input);
    if (response.data?.ok && response.data.result) return response.data.result;
    last = response.data?.error || last;
    if (!isWarming(last) || attempt === 7) throw new Error(last);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(last);
}

async function readRooms(): Promise<RoomRow[]> {
  const listed = await runCollab<{ rooms?: unknown }>('room-list', {}, 'Could not read the room.');
  const slim = rowsFrom(listed.rooms);
  const out: RoomRow[] = [];
  for (const row of slim) {
    const detail = await runCollab<{ room?: unknown }>('room-detail', { id: row.id }, 'Could not read the room.');
    out.push({
      id: row.id, title: row.title, note: noteFrom(detail.room),
      ...(row.shared ? { shared: true } : {}),
      ...(row.myTier ? { myTier: row.myTier } : {}),
      ...(row.archived ? { archived: true } : {}),
    });
  }
  return out;
}

interface RoomInviteRow {
  id: string;
  roomId: string;
  roomTitle: string | null;
  tier: string;
  status: string;
}

/**
 * Pending room invitations addressed to the signed-in user, with
 * accept/decline. Fails soft to nothing: a lens whose invite read
 * fails simply shows no invitations section.
 */
function RoomInvites({ onAccepted }: { onAccepted: () => void }) {
  const [invites, setInvites] = useState<RoomInviteRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await runCollab<{ invitations?: RoomInviteRow[] }>(
        'room-invite-list', {}, 'Could not read invitations.',
      );
      setInvites((result.invitations || []).filter((row) => row.status === 'pending'));
    } catch {
      setInvites([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const respond = useCallback(async (invite: RoomInviteRow, accept: boolean) => {
    setBusy(true);
    setNote('');
    try {
      await runCollab('room-invite-respond', { inviteId: invite.id, accept }, 'Could not answer that invitation.');
      setInvites((rows) => rows.filter((row) => row.id !== invite.id));
      if (accept) onAccepted();
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not answer that invitation.');
    } finally {
      setBusy(false);
    }
  }, [onAccepted]);

  if (invites.length === 0 && !note) return null;
  return (
    <section aria-label="Room invitations" data-testid="cb-room-invites" className="mb-5 rounded-2xl border border-white/10 bg-zinc-950 px-6 py-4">
      <h2 className="text-[14px] font-medium text-zinc-200">Room invitations</h2>
      <ul className="mt-2 space-y-2">
        {invites.map((invite) => (
          <li key={invite.id} className="flex flex-wrap items-center gap-3 text-[14px] text-zinc-300">
            <span>
              {invite.roomTitle || 'A room'} <span className="text-zinc-500">· {invite.tier} access</span>
            </span>
            <button type="button" disabled={busy} onClick={() => { void respond(invite, true); }} className="text-zinc-100 underline disabled:opacity-60">
              Accept
            </button>
            <button type="button" disabled={busy} onClick={() => { void respond(invite, false); }} className="text-zinc-400 underline hover:text-zinc-200 disabled:opacity-60">
              Decline
            </button>
          </li>
        ))}
      </ul>
      {note && <p role="alert" className="mt-2 text-[13px] text-red-300">{note}</p>}
    </section>
  );
}

interface RoomComposerProps {
  busy: boolean;
  submitRef: React.MutableRefObject<(() => void) | null>;
  onCreate: (title: string, note: string) => Promise<void>;
}

/**
 * The create form owns its field state. Typing must never ride the
 * page's render cycle — the page re-renders on room loads, receipts
 * and shell state, and a form whose fields live at page root can lose
 * the caret mid-word when the surrounding tree churns (the audit's
 * focus-jump finding). Field errors sit under their field, tied by
 * aria-describedby, and the title carries the same 200-character cap
 * the validator and the room store enforce.
 */
const RoomComposer = memo(function RoomComposer({ busy, submitRef, onCreate }: RoomComposerProps) {
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [titleError, setTitleError] = useState('');
  const [noteError, setNoteError] = useState('');
  const [formError, setFormError] = useState('');

  const submit = useCallback(async () => {
    const trimmed = title.trim();
    const nextNote = note.trim();
    setTitleError(trimmed ? '' : 'A title is required.');
    setNoteError(nextNote ? '' : 'A note is required.');
    if (!trimmed || !nextNote) return;
    setFormError('');
    try {
      await onCreate(trimmed, nextNote);
    } catch (err) {
      setFormError(friendlyRoomError(err instanceof Error ? err.message : '', 'Could not open that room.'));
    }
  }, [note, onCreate, title]);

  useEffect(() => {
    submitRef.current = () => { void submit(); };
    return () => { submitRef.current = null; };
  }, [submit, submitRef]);

  return (
    <form
      data-testid="cb-composer"
      className="col-span-full space-y-4 px-6 py-5"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <div>
        <label className="block text-[14px] text-zinc-400" htmlFor="cb-title-input">
          Title
          <input
            id="cb-title-input"
            data-testid="cb-title"
            value={title}
            maxLength={TITLE_MAX}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={titleError ? 'cb-title-error cb-title-count' : 'cb-title-count'}
            onChange={(event) => { setTitle(event.target.value); if (titleError) setTitleError(''); }}
            className="mt-1 w-full border-b border-white/15 bg-transparent pb-2 font-vault text-[1.25rem] text-zinc-100 outline-none"
            autoFocus
          />
        </label>
        <div className="mt-1 flex items-baseline justify-between gap-4">
          {titleError ? (
            <p id="cb-title-error" role="alert" className="text-[13px] text-red-300">{titleError}</p>
          ) : (
            <span />
          )}
          <p id="cb-title-count" className="text-[12px] text-zinc-500">{title.length}/{TITLE_MAX}</p>
        </div>
      </div>
      <div>
        <label className="block text-[14px] text-zinc-400" htmlFor="cb-note-field">
          Note
          <input
            id="cb-note-field"
            data-testid="cb-note-input"
            value={note}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? 'cb-note-error' : undefined}
            onChange={(event) => { setNote(event.target.value); if (noteError) setNoteError(''); }}
            className="mt-1 w-full border-b border-white/15 bg-transparent pb-2 text-[15px] text-zinc-100 outline-none"
          />
        </label>
        {noteError && (
          <p id="cb-note-error" role="alert" className="mt-1 text-[13px] text-red-300">{noteError}</p>
        )}
      </div>
      {formError && (
        <p role="alert" className="text-[14px] text-zinc-300">{formError}</p>
      )}
      <button type="submit" disabled={busy} className="py-2 text-[15px] font-medium text-zinc-100 underline disabled:opacity-60">Open room</button>
    </form>
  );
});

export default function CollabLensPage() {
  useLensNav('collab');
  const [phase, setPhase] = useState<Phase>('loading');
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [composing, setComposing] = useState(false);
  const composerSubmitRef = useRef<(() => void) | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editTitleError, setEditTitleError] = useState('');
  const [editNote, setEditNote] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [view, setView] = useState<'rooms' | 'documents' | 'sessions' | 'archived'>('rooms');

  const pull = useCallback(async () => readRooms(), []);

  useEffect(() => {
    let cancelled = false;
    pull().then((rows) => {
      if (cancelled) return;
      setRooms(rows);
      setPhase('ready');
    }).catch((err) => {
      if (cancelled) return;
      setPhase('error');
      setLoadError(err instanceof Error ? err.message : 'Could not load the room.');
    });
    return () => { cancelled = true; };
  }, [pull]);

  const load = useCallback(() => {
    setPhase('loading');
    setLoadError('');
    setActionError('');
    pull().then((rows) => {
      setRooms(rows);
      setPhase('ready');
    }).catch((err) => {
      setPhase('error');
      setLoadError(err instanceof Error ? err.message : 'Could not load the room.');
    });
  }, [pull]);

  const createRoom = useCallback(async (trimmed: string, selected: string) => {
    setBusy(true);
    setActionError('');
    try {
      const created = await runCollab<{ roomId?: string }>(
        'room-open',
        { title: trimmed, note: selected },
        'Could not open that room.',
      );
      const id = created.roomId;
      if (!id) throw new Error('Could not open that room.');
      const rows = await readRooms();
      const row = rows.find((item) => item.id === id);
      if (!row || row.title !== trimmed || row.note !== selected) {
        throw new Error('Opened, but the room did not read it back.');
      }
      setRooms(rows);
      setSelectedId(id);
      // The status line names the room just saved — a create used to
      // leave whatever an earlier edit/close had printed standing.
      setReceipt(`Saved “${trimmed}”.`);
      setComposing(false);
    } finally {
      setBusy(false);
    }
  }, []);

  const openRoom = useCallback(async () => {
    if (busy || phase !== 'ready') return;
    if (!composing) {
      setComposing(true);
      setActionError('');
      setReceipt('');
      return;
    }
    composerSubmitRef.current?.();
  }, [busy, composing, phase]);

  useLensCommand(
    [{ id: 'collab-open', keys: 'n', description: 'Open a room', category: 'actions', action: () => { void openRoom(); } }],
    { lensId: 'collab' },
  );

  // Archived rooms are set aside from the working list: the Rooms view
  // partitions on the list's archived flag, and the Archived view is
  // where they stand (with their restore control). The verbs are the
  // shipped room-archive / room-unarchive actions — owner-only, and the
  // server refuses writes to an archived room until it is restored.
  const activeRooms = useMemo(() => rooms.filter((room) => !room.archived), [rooms]);
  const archivedRooms = useMemo(() => rooms.filter((room) => room.archived), [rooms]);

  // The selected room is the one the user picked (default: the first);
  // the note pane follows the selection. (At the pass the pane showed
  // the first room carrying a note — there was no selection to follow.)
  const selected = activeRooms.find((room) => room.id === selectedId) || activeRooms[0] || null;

  const editButtonRef = useRef<HTMLButtonElement | null>(null);

  const cancelEdit = useCallback(() => {
    setEditing(false);
    setEditTitleError('');
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }, []);

  const startEdit = useCallback(() => {
    if (!selected || busy) return;
    setEditTitle(selected.title);
    setEditNote(selected.note);
    setActionError('');
    setConfirmClose(false);
    setEditing(true);
  }, [busy, selected]);

  const saveEdit = useCallback(async () => {
    if (!selected || busy) return;
    const trimmed = editTitle.trim();
    const nextNote = editNote.trim();
    setEditTitleError(trimmed ? '' : 'A title is required.');
    if (!trimmed) { return; }
    if (!nextNote) { setActionError('A note is required.'); return; }
    setBusy(true);
    setActionError('');
    try {
      // A shared room's edit-tier member edits the note only — the
      // title is the owner's, and the server refuses a member rename
      // by name, so the title is not sent at all on that path.
      const sharedEdit = !!selected.shared;
      await runCollab<{ room?: unknown }>(
        'room-update',
        sharedEdit ? { id: selected.id, note: nextNote } : { id: selected.id, title: trimmed, note: nextNote },
        'Could not save that room.',
      );
      // The page's read-back discipline, kept: the edit shows only
      // after the list + detail read the new values back.
      const rows = await readRooms();
      const row = rows.find((item) => item.id === selected.id);
      if (!row || (!sharedEdit && row.title !== trimmed) || row.note !== nextNote) {
        throw new Error('Saved, but the room did not read it back.');
      }
      setRooms(rows);
      setEditing(false);
      setReceipt(`Saved “${sharedEdit ? row.title : trimmed}”.`);
    } catch (err) {
      setActionError(friendlyRoomError(err instanceof Error ? err.message : '', 'Could not save that room.'));
    } finally {
      setBusy(false);
    }
  }, [busy, editNote, editTitle, selected]);

  const closeRoom = useCallback(async () => {
    if (!selected || busy) return;
    // Two-step, fleet form: first click arms, only the armed click closes.
    if (!confirmClose) { setConfirmClose(true); return; }
    setBusy(true);
    setActionError('');
    try {
      await runCollab<{ closed?: string }>('room-close', { id: selected.id }, 'Could not close that room.');
      const rows = await readRooms();
      if (rows.some((item) => item.id === selected.id)) {
        throw new Error('Closed, but the room still reads back.');
      }
      setRooms(rows);
      setSelectedId(null);
      setConfirmClose(false);
      setReceipt(`Closed “${selected.title}”.`);
    } catch (err) {
      setActionError(friendlyRoomError(err instanceof Error ? err.message : '', 'Could not close that room.'));
    } finally {
      setBusy(false);
    }
  }, [busy, confirmClose, selected]);

  const archiveRoom = useCallback(async () => {
    if (!selected || busy) return;
    setBusy(true);
    setActionError('');
    setConfirmClose(false);
    try {
      await runCollab<{ archived?: string }>('room-archive', { id: selected.id }, 'Could not archive that room.');
      // The page's read-back discipline, kept: the room counts as
      // archived only once the list reads it back flagged archived.
      const rows = await readRooms();
      const row = rows.find((item) => item.id === selected.id);
      if (!row || !row.archived) {
        throw new Error('Archived, but the room did not read it back.');
      }
      setRooms(rows);
      setSelectedId(null);
      setReceipt(`Archived “${selected.title}”.`);
    } catch (err) {
      setActionError(friendlyRoomError(err instanceof Error ? err.message : '', 'Could not archive that room.'));
    } finally {
      setBusy(false);
    }
  }, [busy, selected]);

  const restoreRoom = useCallback(async (room: RoomRow) => {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await runCollab<{ unarchived?: string }>('room-unarchive', { id: room.id }, 'Could not restore that room.');
      const rows = await readRooms();
      const row = rows.find((item) => item.id === room.id);
      if (!row || row.archived) {
        throw new Error('Restored, but the room did not read it back.');
      }
      setRooms(rows);
      setReceipt(`Restored “${room.title}”.`);
    } catch (err) {
      setActionError(friendlyRoomError(err instanceof Error ? err.message : '', 'Could not restore that room.'));
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const empty = phase === 'ready' && activeRooms.length === 0 && !composing;

  return (
    <LensShell lensId="collab" asMain={false}>
      <div data-lens-theme="collab" className="relative min-h-full bg-black px-8 pb-28 pt-6">
        <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Collab</h1>

        <p data-testid="cb-room-about" className="mb-5 max-w-xl text-[14px] text-zinc-400">
          A room is a title and a note, saved to your account and listed here when you return.
        </p>

        <div role="group" aria-label="Collab views" className="mb-5 flex gap-2">
          {(
            [
              ['rooms', 'Rooms'],
              ['documents', 'Documents'],
              ['sessions', 'Sessions'],
              ['archived', 'Archived'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              data-testid={`cb-view-${value}`}
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={`rounded-full border px-4 py-2 text-[14px] ${view === value ? 'border-teal-300/60 text-zinc-50' : 'border-white/10 text-zinc-400 hover:text-zinc-200'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {view === 'rooms' && (
        <>
        {phase === 'ready' && <RoomInvites onAccepted={load} />}

        <section
          aria-label="Room"
          className="grid min-h-[22rem] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 md:grid-cols-[16rem_1fr]"
        >
          {phase === 'loading' && (
            <p data-testid="cb-loading" role="status" aria-busy="true" className="col-span-full px-6 py-5 text-[14px] text-zinc-500">
              Opening the room.
            </p>
          )}
          {phase === 'error' && (
            <div data-testid="cb-error" role="alert" className="col-span-full px-6 py-5">
              <p className="text-[14px] text-zinc-300">{loadError || 'Could not load the room.'}</p>
              <button type="button" onClick={load} className="mt-4 text-[14px] text-zinc-100 underline">
                Retry
              </button>
            </div>
          )}
          {empty && (
            <>
              <p data-testid="cb-empty-room" className="border-white/10 px-6 py-5 text-[14px] text-zinc-400 md:border-r">No room open.</p>
              <p data-testid="cb-empty-note" className="px-6 py-5 text-[14px] text-zinc-400">Nothing selected.</p>
            </>
          )}
          {phase === 'ready' && activeRooms.length > 0 && !composing && !editing && (
            <>
              <ul data-testid="cb-rooms" className="space-y-4 border-white/10 px-6 py-5 md:border-r">
                {activeRooms.map((room) => (
                  <li key={room.id}>
                    <button
                      type="button"
                      onClick={() => { setSelectedId(room.id); setConfirmClose(false); }}
                      aria-pressed={selected?.id === room.id}
                      className={`text-left font-vault text-[1.35rem] leading-7 ${selected?.id === room.id ? 'text-zinc-100 underline' : 'text-zinc-400 hover:text-zinc-200'}`}
                    >
                      {room.title}
                      {room.shared ? <span className="ml-2 align-middle font-sans text-[12px] not-italic text-teal-300">shared</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="px-6 py-5">
                {selected?.note ? (
                  <p data-testid="cb-note" className="text-[15px] text-zinc-300">{selected.note}</p>
                ) : (
                  <p className="text-[14px] text-zinc-400">Nothing selected.</p>
                )}
                {selected && (
                  <div className="mt-5 flex gap-4 text-[14px]">
                    {(!selected.shared || selected.myTier === 'edit') && (
                      <button type="button" ref={editButtonRef} onClick={startEdit} disabled={busy} className="text-zinc-100 underline disabled:opacity-60">
                        Edit room
                      </button>
                    )}
                    {!selected.shared && (
                      <button type="button" onClick={() => { void archiveRoom(); }} disabled={busy} className="text-zinc-400 underline hover:text-zinc-200 disabled:opacity-60">
                        Archive room
                      </button>
                    )}
                    {!selected.shared && (
                      <button
                        type="button"
                        onClick={() => { void closeRoom(); }}
                        disabled={busy}
                        className={confirmClose ? 'font-medium text-red-300 underline' : 'text-zinc-400 underline hover:text-zinc-200'}
                      >
                        {confirmClose ? `Delete “${selected.title}”? This permanently deletes the room.` : 'Delete room'}
                      </button>
                    )}
                    {confirmClose && !selected.shared && (
                      <button type="button" onClick={() => setConfirmClose(false)} className="text-zinc-400 underline hover:text-zinc-200">
                        Keep it
                      </button>
                    )}
                  </div>
                )}
                {selected && <RoomSharingPanel key={selected.id} roomId={selected.id} />}
              </div>
            </>
          )}
          {phase === 'ready' && editing && selected && (
            <div className="col-span-full space-y-4 px-6 py-5" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); } }}>
              <div>
                <label className="block text-[14px] text-zinc-400" htmlFor="cb-edit-title-field">
                  Title
                  <input
                    id="cb-edit-title-field"
                    data-testid="cb-edit-title"
                    disabled={!!selected.shared}
                    value={editTitle}
                    maxLength={TITLE_MAX}
                    aria-invalid={editTitleError ? true : undefined}
                    aria-describedby={editTitleError ? 'cb-edit-title-error' : undefined}
                    onChange={(event) => { setEditTitle(event.target.value); if (editTitleError) setEditTitleError(''); }}
                    className="mt-1 w-full border-b border-white/15 bg-transparent pb-2 font-vault text-[1.25rem] text-zinc-100 outline-none"
                    autoFocus
                  />
                </label>
                {editTitleError && (
                  <p id="cb-edit-title-error" role="alert" className="mt-1 text-[13px] text-red-300">{editTitleError}</p>
                )}
              </div>
              <label className="block text-[14px] text-zinc-400">
                Note
                <input
                  data-testid="cb-edit-note"
                  value={editNote}
                  onChange={(event) => setEditNote(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); void saveEdit(); }
                  }}
                  className="mt-1 w-full border-b border-white/15 bg-transparent pb-2 text-[15px] text-zinc-100 outline-none"
                />
              </label>
              <div className="flex gap-4 text-[14px]">
                <button type="button" onClick={() => { void saveEdit(); }} disabled={busy} className="text-zinc-100 underline disabled:opacity-60">
                  Save changes
                </button>
                <button type="button" onClick={cancelEdit} disabled={busy} className="text-zinc-400 underline hover:text-zinc-200">
                  Cancel
                </button>
              </div>
            </div>
          )}
          {phase === 'ready' && composing && (
            <RoomComposer busy={busy} submitRef={composerSubmitRef} onCreate={createRoom} />
          )}
        </section>

        {actionError ? (
          <p role="alert" className="mt-4 text-[14px] text-zinc-300">{actionError}</p>
        ) : null}

        {receipt && !actionError ? (
          <p role="status" className="mt-4 text-[14px] text-zinc-400">{receipt}</p>
        ) : null}

        <button
          type="button"
          onClick={() => { void openRoom(); }}
          disabled={phase !== 'ready' || busy}
          className="fixed bottom-8 right-8 z-30 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 disabled:opacity-60"
        >
          Open a room
        </button>
        </>
        )}

        {view === 'documents' && (
          <section aria-label="Documents" data-testid="cb-documents-view">
            <CollabDocWorkspace />
          </section>
        )}

        {view === 'sessions' && (
          <section aria-label="Sessions" data-testid="cb-sessions-view">
            <CollabHub />
          </section>
        )}

        {view === 'archived' && (
          <section aria-label="Archived rooms" data-testid="cb-archived-view" className="rounded-2xl border border-white/10 bg-zinc-950 px-6 py-5">
            {phase === 'loading' && (
              <p role="status" aria-busy="true" className="text-[14px] text-zinc-500">Opening the room.</p>
            )}
            {phase === 'ready' && archivedRooms.length === 0 && (
              <p data-testid="cb-archived-empty" className="text-[14px] text-zinc-400">No archived rooms.</p>
            )}
            {phase === 'ready' && archivedRooms.length > 0 && (
              <ul data-testid="cb-archived-rooms" className="space-y-4">
                {archivedRooms.map((room) => (
                  <li key={room.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="font-vault text-[1.35rem] leading-7 text-zinc-300">{room.title}</span>
                    {room.shared ? <span className="text-[12px] text-teal-300">shared</span> : null}
                    {room.note ? <span className="w-full text-[14px] text-zinc-400">{room.note}</span> : null}
                    {!room.shared && (
                      <button
                        type="button"
                        onClick={() => { void restoreRoom(room); }}
                        disabled={busy}
                        className="text-[14px] text-zinc-100 underline disabled:opacity-60"
                      >
                        Restore room
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {actionError ? (
              <p role="alert" className="mt-4 text-[14px] text-zinc-300">{actionError}</p>
            ) : null}
            {receipt && !actionError ? (
              <p role="status" className="mt-4 text-[14px] text-zinc-400">{receipt}</p>
            ) : null}
          </section>
        )}
      </div>
    </LensShell>
  );
}

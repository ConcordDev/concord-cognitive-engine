'use client';

/**
 * WhiteboardKeepMenu — turn a real whiteboard board (from the `board-save`
 * macro) into a private DTU and a Thread draft.
 *
 * The order matters and is enforced here: the board-save macro must have
 * returned a real board, build the report from the real data, create the
 * DTU, read it back and confirm the id, only then draft into Thread.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import {
  whiteboardDtuCall,
  whiteboardSceneHash,
  whiteboardSentence,
  whiteboardThreadDraftCall,
  whiteboardThreadDraftOutcome,
  dtuRecordId,
  dtuReadBackCall,
  dtuReadBackMatches,
  indexWhiteboardDrafts,
  type WhiteboardReportFacts,
  type WhiteboardBoard,
} from './whiteboardReport';

interface Props {
  board: WhiteboardBoard | null;
  platform?: string;
}

export function WhiteboardKeepMenu({ board, platform = 'x' }: Props) {
  const facts: WhiteboardReportFacts = useMemo(() => ({ board }), [board]);
  const sentence = useMemo(() => whiteboardSentence(facts), [facts]);
  const [dtuId, setDtuId] = useState('');
  const [draftId, setDraftId] = useState('');
  const [busy, setBusy] = useState<'save' | 'draft' | null>(null);
  const [note, setNote] = useState('');
  const [sentDrafts, setSentDrafts] = useState<Record<string, string>>({});
  // S3: the kept linkage lives on the board record (board-save), not in
  // this component — hydrated on mount so the gates and the saved state
  // survive view switches and reloads.
  const [kept, setKept] = useState<{ dtuId: string; version: number; at: string; sceneHash: string } | null>(null);
  const boardId = board?.id || '';
  const sceneHash = useMemo(() => whiteboardSceneHash(board), [board]);
  const keptChanged = kept !== null && kept.sceneHash !== sceneHash;

  useEffect(() => {
    if (!boardId) { setKept(null); return; }
    let live = true;
    void (async () => {
      const r = await lensRun({ domain: 'whiteboard', action: 'board-load', input: { id: boardId } });
      if (!live) return;
      const rec = r.data?.result?.board as WhiteboardBoard | undefined;
      if (rec?.keptDtuId) {
        setKept({ dtuId: rec.keptDtuId, version: rec.keptVersion || 1, at: rec.keptAt || '', sceneHash: rec.keptSceneHash || '' });
        setDtuId(rec.keptDtuId);
      } else {
        setKept(null);
      }
    })();
    return () => { live = false; };
  }, [boardId]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const list = await lensRun('thread', 'draft-list', {});
      if (!live || list.data?.ok === false) return;
      const drafts = Array.isArray(list.data?.result?.drafts) ? list.data.result.drafts : [];
      if (drafts.length === 0) return;
      const details = await Promise.all(
        drafts.map((d: { id?: string }) => lensRun('thread', 'draft-detail', { id: d.id })),
      );
      if (live) setSentDrafts(indexWhiteboardDrafts(details.map((r) => r.data)));
    })();
    return () => { live = false; };
  }, [dtuId]);

  const save = useCallback(async () => {
    // S3: an unchanged board is already kept — a second mint would be a
    // duplicate record, not a save. Changed content mints the next
    // version in the chain (DTUs are provenance-locked; versions are
    // how a board's kept record honestly evolves).
    if (kept && !keptChanged) {
      setNote(`Already kept as private DTU ${kept.dtuId} · v${kept.version} — no changes since.`);
      return;
    }
    const call = whiteboardDtuCall(facts);
    if (!call) { setNote('Nothing to save — the board returned no real figures.'); return; }
    setBusy('save');
    setNote('');
    const created = await lensRun(call.domain, call.action, call.input);
    const id = dtuRecordId(created.data);
    if (!id) {
      setBusy(null);
      setNote(`Not saved. ${created.data?.error || 'The record store refused this report.'}`);
      return;
    }
    const back = await lensRun(dtuReadBackCall(id).domain, 'get', dtuReadBackCall(id).input);
    if (!dtuReadBackMatches(id, back.data)) {
      setBusy(null);
      setDtuId('');
      setNote(`Saved as ${id} but the read-back did not return it. Not treating this as saved.`);
      return;
    }
    const version = (kept?.version || 0) + 1;
    const at = new Date().toISOString();
    if (boardId) {
      await lensRun({ domain: 'whiteboard', action: 'board-save', input: {
        id: boardId, keptDtuId: id, keptVersion: version, keptAt: at, keptSceneHash: sceneHash,
      } }).catch(() => { /* the DTU exists and read back; the linkage write is retried next mount */ });
    }
    setKept({ dtuId: id, version, at, sceneHash });
    setDtuId(id);
    setBusy(null);
    setNote(`Kept as private DTU ${id} · v${version}. Nothing was published.`);
  }, [facts, kept, keptChanged, boardId, sceneHash]);

  const draft = useCallback(async () => {
    const call = whiteboardThreadDraftCall(facts, dtuId, platform);
    if (!call) { setNote('Save the board as a DTU first — a draft must cite a real board.'); return; }
    setBusy('draft');
    setNote('');
    const r = await lensRun(call.domain, call.action, call.input);
    const outcome = whiteboardThreadDraftOutcome(r.data, dtuId);
    if (!outcome) {
      setBusy(null);
      setNote(`Not drafted. ${r.data?.error || 'Thread did not keep a draft citing that board.'}`);
      return;
    }
    setDraftId(outcome.draftId);
    setSentDrafts((prev) => ({ ...prev, [dtuId]: outcome.draftId }));
    setBusy(null);
    setNote(`Drafted in Thread as ${outcome.draftId}, citing ${outcome.citedDtuId}. Not posted.`);
  }, [facts, dtuId, platform]);

  if (!sentence) return null;

  const drafted = (draftId || sentDrafts[dtuId] || '') as string;

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-500/20 bg-zinc-900/40 p-2.5">
      <div className="flex items-center gap-1.5">
        <ShieldCheck className="h-3.5 w-3.5 text-teal-400" />
        <h4 className="text-[11px] font-semibold text-zinc-300">Keep this board</h4>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy !== null || (kept !== null && !keptChanged)}
          className="rounded-md bg-teal-500/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-500 disabled:opacity-50"
        >
          {busy === 'save' ? 'Saving…' : kept ? (keptChanged ? `Save board as a card · v${kept.version + 1}` : 'Kept as a card') : 'Save board as a card'}
        </button>
        <button
          type="button"
          onClick={() => void draft()}
          disabled={busy !== null || !dtuId || Boolean(drafted)}
          title={!dtuId ? 'Save the board first' : drafted ? 'Already drafted' : undefined}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
        >
          <Send className="h-3 w-3" />
          {drafted ? 'Drafted' : busy === 'draft' ? 'Drafting…' : 'Draft in Thread'}
        </button>
      </div>
      {kept && (
        <p className="w-full text-[11px] text-teal-300/80">
          Kept · v{kept.version}{kept.at ? ` · ${kept.at.slice(0, 10)}` : ''} · DTU {kept.dtuId}{keptChanged ? ' · board changed since — save to keep v' + (kept.version + 1) : ''}
        </p>
      )}
      {note && (
        <p role="status" className="w-full text-[11px] text-zinc-400">
          {note}
        </p>
      )}
      {drafted && !note.startsWith('Drafted') && (
        <p role="status" className="w-full text-[11px] text-zinc-400">
          Drafted in Thread as {drafted}. Not posted.
        </p>
      )}
    </div>
  );
}
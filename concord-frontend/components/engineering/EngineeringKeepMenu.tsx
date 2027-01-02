'use client';

/**
 * EngineeringKeepMenu — turn a real `runFEA` result into a private DTU and
 * a Thread draft.
 *
 * The order matters and is enforced here: the FEA must have run with real
 * results, build the report from the real summary, create the DTU, read it
 * back and confirm the id, only then draft into Thread.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bot, Send, ShieldCheck } from 'lucide-react';
import { conkayWorkspaceHref } from '@/lib/conkay/workspace-link';
import { lensRun } from '@/lib/api/client';
import {
  dtuRecordId,
  dtuReadBackCall,
  dtuReadBackMatches,
  feaReportDtuCall,
  feaSentence,
  feaThreadDraftCall,
  feaThreadDraftOutcome,
  indexFeaDrafts,
  type EngineeringFacts,
} from './feaReport';

interface Props {
  facts: EngineeringFacts;
  platform?: string;
}

export function EngineeringKeepMenu({ facts, platform = 'x' }: Props) {
  const sentence = useMemo(() => feaSentence(facts), [facts]);
  const [dtuId, setDtuId] = useState('');
  const [draftId, setDraftId] = useState('');
  const [busy, setBusy] = useState<'save' | 'draft' | null>(null);
  const [note, setNote] = useState('');
  const [sentDrafts, setSentDrafts] = useState<Record<string, string>>({});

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
      if (live) setSentDrafts(indexFeaDrafts(details.map((r) => r.data)));
    })();
    return () => { live = false; };
  }, [dtuId]);

  const save = useCallback(async () => {
    const call = feaReportDtuCall(facts);
    if (!call) { setNote('Nothing to save — the FEA run has no reported result.'); return; }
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
    setDtuId(id);
    setBusy(null);
    setNote(`Saved as a private card in your Binder. Nothing was published.`);
  }, [facts]);

  const draft = useCallback(async () => {
    const call = feaThreadDraftCall(facts, dtuId, platform);
    if (!call) { setNote('Save the report as a DTU first — a draft must cite a real report.'); return; }
    setBusy('draft');
    setNote('');
    const r = await lensRun(call.domain, call.action, call.input);
    const outcome = feaThreadDraftOutcome(r.data, dtuId);
    if (!outcome) {
      setBusy(null);
      setNote(`Not drafted. ${r.data?.error || 'Thread did not keep a draft citing that report.'}`);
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
    <div className="mt-3 rounded-lg border border-cyan-500/20 bg-zinc-900/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
          <ShieldCheck className="h-3 w-3 text-cyan-400" />
          Keep this FEA run
        </h4>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy !== null}
            className="rounded-md bg-cyan-500/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {busy === 'save' ? 'Saving…' : 'Save FEA as DTU'}
          </button>
          <button
            type="button"
            onClick={() => void draft()}
            disabled={busy !== null || !dtuId || Boolean(drafted)}
            title={!dtuId ? 'Save the report first' : drafted ? 'Already drafted' : undefined}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
            {drafted ? 'Drafted' : busy === 'draft' ? 'Drafting…' : 'Draft in Thread'}
          </button>
          {dtuId && (
            <Link
              href={conkayWorkspaceHref({ dtu: dtuId, title: sentence || undefined })}
              title="Open this FEA report in the ConKay workspace"
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/10"
            >
              <Bot className="h-3 w-3" />
              Open in ConKay
            </Link>
          )}
        </div>
      </div>

      {note && (
        <p role="status" className="mt-1.5 text-[11px] text-zinc-400">
          {note}
        </p>
      )}
      {drafted && !note.startsWith('Drafted') && (
        <p role="status" className="mt-1.5 text-[11px] text-zinc-400">
          Drafted in Thread as {drafted}. Not posted.
        </p>
      )}
    </div>
  );
}
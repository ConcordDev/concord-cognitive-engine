'use client';

/** Claims: say what you want to show, then give it reasons and passages until it can stand. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LensAsync, LensDialog, LensError, LensLoading, statusOf } from '@/components/lens-kit';
import { call, download, when, type Source } from './data';
import { claimKeys, STANDING, want, type Claim, type ClaimRow, type Point } from './claims';
import { ClaimMargin } from './ClaimMargin';
import { savedStyle } from './cite-styles';
import { StandingMark } from './Tick';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function Branch({ nodes, point, picked, onPick }: { nodes: Point[]; point: Point; picked: string; onPick: (id: string) => void }) {
  const under = nodes.filter((n) => n.parentId === point.id);
  return (
    <li className="rs-branch" data-side={point.side}>
      <button type="button" className="rs-point" aria-pressed={picked === point.id} onClick={() => onPick(point.id)}>
        {point.parentId ? <span className="rs-side">{point.side === 'against' ? 'Against' : 'For'}</span> : null}
        <span className="rs-point-text" data-empty={!point.text || undefined}>{point.text || point.prompt}</span>
        <span className="rs-point-foot"><StandingMark standing={point.standing} />{STANDING[point.standing]}{point.backing.length > 1 ? `, ${plural(point.backing.length, 'passage')}` : ''}</span>
      </button>
      {under.length ? <ul>{under.map((n) => <Branch key={n.id} nodes={nodes} point={n} picked={picked} onPick={onPick} />)}</ul> : null}
    </li>
  );
}

function Share({ claim, onChange, onClose }: { claim: Claim; onChange: (action: string, input: Record<string, unknown>) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(''); const [can, setCan] = useState('read');
  const [error, setError] = useState<string | null>(null); const [copied, setCopied] = useState(false);
  const send = async (input: Record<string, unknown>) => { const wrong = await onChange('claim-share', input); setError(wrong); return !wrong; };
  const link = claim.token ? `${window.location.origin}/lenses/research?tab=claims&share=${claim.token}` : '';
  return (
    <LensDialog open onClose={onClose} title="Share this claim" className="rs-dialog">
      <div className="rs-add">
        <form className="rs-row" onSubmit={(e) => { e.preventDefault(); void send({ name, can }).then((fine) => { if (fine) setName(''); }); }}>
          <input aria-label="Their username" placeholder="Their username" value={name} onChange={(e) => setName(e.target.value)} />
          <select aria-label="What they can do" value={can} onChange={(e) => setCan(e.target.value)}><option value="read">Can read</option><option value="edit">Can change it</option></select>
          <button type="submit" className="rs-btn rs-main" disabled={!name.trim()}>Share</button>
        </form>
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
        {claim.people.length ? <ul className="rs-list">{claim.people.map((p) => <li key={p.userId} className="rs-row"><span>{p.name}</span><span className="rs-meta">{p.can === 'edit' ? 'Can change it' : 'Can read'}</span><button type="button" className="rs-link rs-end" aria-label={`Stop sharing with ${p.name}`} onClick={() => void send({ remove: p.userId })}>Remove</button></li>)}</ul> : null}
        {link ? <div className="rs-add"><p>Anyone signed in to Concord can read it with this link.</p><input readOnly aria-label="Link to this claim" value={link} onFocus={(e) => e.target.select()} /><div className="rs-row"><button type="button" className="rs-btn" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setError('Your browser blocked copying. Select the link instead.')); }}>{copied ? 'Copied' : 'Copy the link'}</button><button type="button" className="rs-btn" onClick={() => void send({ link: false })}>Turn the link off</button></div></div>
          : <button type="button" className="rs-link rs-start" onClick={() => void send({ link: true })}>Make a link to it</button>}
      </div>
    </LensDialog>
  );
}

interface Props {
  sources: Source[]; claimId: string | null; share: string | null;
  onOpen: (id: string | null) => void; onOpenSource: (id: string) => void; onFind: (words: string) => void;
}

function OpenClaim({ claim, sources, onOpen, onOpenSource, onFind }: Omit<Props, 'claimId' | 'share'> & { claim: Claim }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState(claim.nodes[0].id);
  const [sheet, setSheet] = useState(false); const [sharing, setSharing] = useState(false); const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (sheet) close.current?.focus(); }, [sheet]);
  const point = claim.nodes.find((n) => n.id === picked) || claim.nodes[0];
  const change = async (action: string, input: Record<string, unknown>) => {
    const r = await call<{ claim: Claim }>(action, { claimId: claim.id, ...input });
    if (!r.ok || !r.result) return r.error || 'That didn’t save. Try again.';
    qc.setQueryData(claimKeys.one(claim.id), r.result.claim); void qc.invalidateQueries({ queryKey: claimKeys.list });
    return null;
  };
  const save = async () => { const r = await call<{ filename: string; content: string }>('claim-export', { claimId: claim.id, style: savedStyle() }); if (r.ok && r.result) { download(r.result.filename, 'text/markdown', r.result.content); setError(null); } else setError(r.error || 'The file wasn’t made.'); };
  const remove = async () => { if (!sure) { setSure(true); return; } const r = await call('claim-delete', { claimId: claim.id }); if (!r.ok) { setError(r.error || 'It wasn’t deleted.'); return; } await qc.invalidateQueries({ queryKey: claimKeys.list }); onOpen(null); };
  const reasons = claim.nodes.slice(1); const backed = reasons.filter((n) => n.standing === 'backed').length;
  return (
    <div className="rs-cols rs-claim" data-has="claim">
      <div className="rs-centre">
        <div className="rs-bar rs-claim-bar">
          <button type="button" className="rs-quiet" onClick={() => onOpen(null)}>All claims</button>
          <span className="rs-meta">{claim.owner ? `By ${claim.owner}. ` : ''}{reasons.length ? `${plural(reasons.length, 'reason')}, ${backed} backed` : ''}</span>
          {claim.saved !== undefined ? null : (
            <div className="rs-row rs-end">
              <button type="button" className="rs-btn" onClick={() => void save()}>Save as an outline</button>
              {claim.mine ? <><button type="button" className="rs-btn" onClick={() => setSharing(true)}>Share</button><button type="button" className="rs-quiet" onClick={() => void remove()} onBlur={() => setSure(false)}>{sure ? 'Delete it for good' : 'Delete'}</button></> : null}
            </div>
          )}
        </div>
        {error ? <p role="alert" className="rs-bad rs-pad">{error}</p> : null}
        <ul className="rs-tree" aria-label="The claim and its reasons"><Branch nodes={claim.nodes} point={claim.nodes[0]} picked={point.id} onPick={(id) => { setPicked(id); setSheet(true); }} /></ul>
      </div>
      <aside className="rs-margin" aria-label="The margin" data-open={sheet || undefined} onKeyDown={(e) => { if (e.key === 'Escape' && sheet) setSheet(false); }}><h2 className="sr-only">The margin</h2>
        <button ref={close} type="button" className="rs-sheet-close" onClick={() => setSheet(false)}>Close</button>
        <ClaimMargin key={point.id} claim={claim} point={point} sources={sources} canEdit={claim.can === 'edit'} onOpenSource={onOpenSource} onFind={onFind} onChange={change} />
      </aside>
      {sharing ? <Share claim={claim} onChange={change} onClose={() => setSharing(false)} /> : null}
    </div>
  );
}

function StartClaim({ onStarted }: { onStarted: (id: string) => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(''); const [shape, setShape] = useState('');
  const [split, setSplit] = useState<{ claims: string[]; reason: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const shapes = useQuery({ queryKey: ['research', 'claim-templates'], staleTime: Infinity, queryFn: () => want<{ templates: { id: string; name: string }[] }>('claim-templates') });
  const start = async (claims: string[], reason: string | null) => {
    setBusy(true); let first: Claim | null = null; let last: Claim | null = null;
    try {
      for (const t of claims) { const { claim } = await want<{ claim: Claim }>('claim-start', { text: t, template: shape || undefined }); first ||= claim; last = claim; }
      if (last && reason) await want('claim-add', { claimId: last.id, parentId: last.nodes[0].id, side: 'for', text: reason });
      await qc.invalidateQueries({ queryKey: claimKeys.list }); if (first) onStarted(first.id);
    } catch (e) { setError((e as Error).message); if (first) await qc.invalidateQueries({ queryKey: claimKeys.list }); }
    setBusy(false);
  };
  const go = async () => {
    setError(null); setBusy(true); const r = await call<{ claims: string[]; reason: string | null }>('claim-split', { text }); setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'That didn’t work. Try again.'); return; }
    if (r.result.claims.length > 1 || r.result.reason) setSplit(r.result); else await start([text], null);
  };
  if (split) {
    const n = split.claims.length;
    return (
      <form className="rs-claim-start" onSubmit={(e) => { e.preventDefault(); void start(split.claims.filter((c) => c.trim()), split.reason?.trim() || null); }}>
        <h2>{n > 1 ? `That’s ${n} claims. Each one needs its own backing.` : 'That’s a claim and a reason for it.'}</h2>
        {split.claims.map((c, i) => <textarea key={i} aria-label={n > 1 ? `Claim ${i + 1}` : 'The claim'} rows={2} value={c} onChange={(e) => setSplit({ ...split, claims: split.claims.map((x, j) => (j === i ? e.target.value : x)) })} />)}
        {split.reason !== null ? <><h3 id="rs-because">Because</h3><textarea aria-labelledby="rs-because" rows={2} value={split.reason} onChange={(e) => setSplit({ ...split, reason: e.target.value })} /></> : null}
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
        <div className="rs-row"><button type="submit" className="rs-btn rs-main" disabled={busy}>{n > 1 ? `Start ${n} claims` : 'Start it that way'}</button><button type="button" className="rs-btn" disabled={busy} onClick={() => void start([text], null)}>Keep it as I wrote it</button><button type="button" className="rs-quiet" onClick={() => { setSplit(null); setError(null); }}>Back</button></div>
      </form>
    );
  }
  return (
    <form className="rs-claim-start" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go(); }}>
      <h2><label htmlFor="rs-new-claim">What do you want to show?</label></h2>
      <textarea id="rs-new-claim" rows={2} maxLength={600} placeholder="Write it as one sentence someone could disagree with" value={text} onChange={(e) => setText(e.target.value)} />
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      <div className="rs-row"><button type="submit" className="rs-btn rs-main" disabled={busy || !text.trim()}>{busy ? 'Starting' : 'Start the claim'}</button>
        <select aria-label="How it’s argued" value={shape} onChange={(e) => setShape(e.target.value)}><option value="">With no reasons yet</option>{(shapes.data?.templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
    </form>
  );
}

export function Claims(props: Props) {
  const { claimId, share, onOpen } = props;
  const list = useQuery({ queryKey: claimKeys.list, enabled: !claimId && !share, refetchOnMount: 'always', queryFn: () => want<{ claims: ClaimRow[] }>('claims-list') });
  const one = useQuery({ queryKey: claimKeys.one(claimId || share || ''), enabled: !!(claimId || share), retry: false, refetchOnMount: 'always', // a source may have been checked since
     queryFn: async () => (await (claimId ? want<{ claim: Claim }>('claim-get', { claimId }) : want<{ claim: Claim }>('claim-shared', { token: share }))).claim });
  const rows = useMemo(() => list.data?.claims || [], [list.data]);
  if (claimId || share) {
    if (one.data) return <OpenClaim key={one.data.id} claim={one.data} {...props} />;
    return one.isError ? <div className="rs-pad"><LensError error={one.error} onRetry={() => void one.refetch()} /><button type="button" className="rs-btn" onClick={() => onOpen(null)}>All claims</button></div> : <LensLoading label="Opening the claim" />;
  }
  return (
    <div className="rs-claims">
      <StartClaim onStarted={onOpen} />
      <LensAsync status={statusOf(list, (d) => !(d as { claims: ClaimRow[] } | undefined)?.claims.length)} error={list.error} onRetry={() => void list.refetch()} loadingLabel="Loading your claims" empty={{ title: 'No claims yet', why: 'A claim stays in pencil until a passage from a checked source backs it.' }}>
        <ul className="rs-list rs-claim-list">{rows.map((c) => (
          <li key={c.id}><button type="button" onClick={() => onOpen(c.id)}><StandingMark standing={c.standing} />
            <span><span className="rs-shelf-title">{c.text}</span><span className="rs-meta">{[STANDING[c.standing], c.reasons ? `${plural(c.reasons, 'reason')}, ${c.backed} backed` : '', c.owner ? `By ${c.owner}` : c.shared ? 'Shared' : '', when(c.updatedAt)].filter(Boolean).join('. ')}</span></span></button></li>
        ))}</ul>
      </LensAsync>
    </div>
  );
}

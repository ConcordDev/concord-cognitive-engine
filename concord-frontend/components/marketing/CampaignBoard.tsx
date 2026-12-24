'use client';

/**
 * The Campaign Board: a newsroom wall for what one person wants to tell people.
 * Concord posts, sends and buys nothing here. The older email, social, lead and
 * ad-spend panels in this folder stay unmounted.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCsv, saveFile } from '@/lib/keep-file';
import AudienceRoom from './board/AudienceRoom';
import BudgetRoom from './board/BudgetRoom';
import CampaignsRoom from './board/CampaignsRoom';
import ContentRoom from './board/ContentRoom';
import ResultsRoom from './board/ResultsRoom';
import { boardFonts } from './board/fonts';
import { many, piecesOf, run, type Act, type BoardData, type Go, type Room } from './board/kit';
import css from './board/board.module.css';

export type { Room } from './board/kit';
export const ROOMS: [Room, string][] = [['campaigns', 'Campaigns'], ['audience', 'Audience'], ['content', 'Content'], ['results', 'Results'], ['budget', 'Budget']];
const PAGES = { campaigns: CampaignsRoom, audience: AudienceRoom, content: ContentRoom, results: ResultsRoom, budget: BudgetRoom };

export default function CampaignBoard({ room = 'campaigns', onRoomChange, start = null }: { room?: Room; onRoomChange?: (r: Room) => void; start?: string | null }) {
  const [w, setW] = useState<BoardData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(start);
  const turn = useRef(0);
  const working = useRef(false);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await run<BoardData>('board-list');
    if (mine === turn.current) { setW(next); setFailed(null); }
  }, []);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);
  useEffect(() => { if (!said || said.bad) return; const t = setTimeout(() => setSaid(null), 6000); return () => clearTimeout(t); }, [said]);
  const act: Act = useCallback(async (fn) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); return false; }
    finally { working.current = false; setBusy(false); }
  }, [load]);
  const go: Go = useCallback((r, campaign) => { setOpen(campaign || null); if (r !== room) { setSaid(null); onRoomChange?.(r); } }, [onRoomChange, room]);

  if (!w) return <div className={`${css.board} ${boardFonts}`}>{failed ? <UnlessVisitor because={failed}><p className={css.none} role="alert">Your board would not load. {failed} <button type="button" className={css.link} onClick={() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p></UnlessVisitor> : <p className={css.none} role="status">Pinning up your board…</p>}</div>;
  const Page = PAGES[room];
  const out = piecesOf(w).filter((p) => p.out).length;

  const exportAll = () => saveFile('campaigns.csv', [['name', 'goal', 'stage', 'channel', 'heading', 'words', 'link', 'date', 'time', 'went out'], ...w.campaigns.flatMap((c) => (c.pieces.length ? c.pieces.map((p) => [c.name, c.goal, c.stageLabel, p.channelName, p.title, p.body, p.trackedLink, p.date, p.time, p.out?.date]) : [[c.name, c.goal, c.stageLabel]]))]);
  const importFile = (file: File) => act(async () => {
    const seen = new Set<string>();
    const rows = readCsv(await file.text()).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]))).filter((r) => !seen.has(r.name) && seen.add(r.name)).map((r) => ({ name: r.name, goal: r.goal, effortPlannedHours: r['hours planned'] || r.hours }));
    if (!rows.length) throw new Error('That file has no rows. It needs a name column and a goal column.');
    const r = await run<{ added: number; deduped: number; rejected: { row: number; reason: string }[] }>('board-import', { sourceName: file.name, rows });
    return [`${many(r.added, 'campaign')} added.`, r.deduped && `${r.deduped} already here.`, r.rejected.length && `${r.rejected.length} left out. ${r.rejected[0].reason}`].filter(Boolean).join(' ');
  });

  return (
    <div className={`${css.board} ${boardFonts}`} aria-busy={busy}>
      <header className={css.head}>
        <nav aria-label="Marketing rooms">{ROOMS.map(([id, word]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>{word}</button>)}</nav>
        {w.nextStep ? <button type="button" className={css.todo} onClick={() => go('campaigns', w.nextStep?.campaignId)}>{w.nextStep.label}</button> : w.campaigns.length > 0 && <p>{many(w.campaigns.length, 'campaign')}, {many(out, 'piece')} out</p>}
      </header>
      <div className={css.floor}>
        {(said || failed) && <p className={css.said} role={said && !said.bad ? 'status' : 'alert'}>{said?.text || failed}</p>}
        <Page key={`${room}${room === 'results' ? open : ''}`} w={w} act={act} busy={busy} go={go} open={open} />
        <div className={css.base}><span>Concord does not post, send or buy anything here. You post, then mark it as out.</span><span className={css.row}>{w.campaigns.length > 0 && <button type="button" className={css.link} onClick={exportAll}>Save as a spreadsheet</button>}<label className={css.link}>Add from a spreadsheet<input type="file" accept=".csv,text/csv" className={css.sr} disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importFile(file); }} /></label></span></div>
      </div>
    </div>
  );
}

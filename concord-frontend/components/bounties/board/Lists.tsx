'use client';

/** The rooms that gather commissions: your own, their milestones, the disagreements and what got finished. */
import { saveFile } from '@/lib/keep-file';
import { Card, Panel, STATUS, day, dueText, live, many, run, type Commission, type RoomProps } from './kit';
import css from './board.module.css';

function Cards({ rows, none, at, open }: { rows: Commission[]; none: string } & Pick<RoomProps, 'at' | 'open'>) { return rows.length ? <ul className={css.cards}>{rows.map((c) => <Card key={c.id} c={c} on={c.id === at} onOpen={() => open(c.id === at ? null : c.id)} />)}</ul> : <p className={css.none}>{none}</p>; }
/** A quiet room still leads somewhere: work other people have open, soonest first. */
function Around({ w, at, open }: Pick<RoomProps, 'w' | 'at' | 'open'>) {
  const rows = w.commissions.filter((c) => c.status === 'open' && !c.role && !c.asked).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')).slice(0, 8);
  return rows.length ? <Panel title="Open to pick up"><Cards rows={rows} none="" at={at} open={open} /></Panel> : null;
}
const mineOf = (w: RoomProps['w']) => w.commissions.filter((c) => c.role);

export function MineRoom({ w, at, open, go }: RoomProps) {
  const mine = mineOf(w), doing = mine.filter((c) => c.role === 'worker' && live(c)), posted = mine.filter((c) => c.role === 'poster' && live(c)), over = mine.filter((c) => !live(c));
  const save = () => saveFile('commissions.csv', [['title', 'your part', 'where it is', 'kind', 'due', 'other person', 'milestones confirmed', 'milestones', 'versions', 'posted', 'finished'], ...mine.map((c) => [c.title, c.role === 'poster' ? 'posted' : 'did the work', STATUS[c.status], c.kindName, c.due, c.role === 'poster' ? c.worker : c.poster, c.steps.filter((s) => s.status === 'confirmed').length, c.steps.length, c.versions, c.createdAt.slice(0, 10), c.finishedAt?.slice(0, 10)])]);
  if (!w.signedIn) return <Panel title="My commissions"><p className={css.blank}>Sign in to see your commissions.</p></Panel>;
  return (
    <div className={css.stack}>
      <Panel title="You are doing" aside={<span className={css.note}>{doing.length ? `${doing.length} of 5 at once` : ''}</span>}><Cards rows={doing} none="Nothing picked up. Claim one from the board." at={at} open={open} /></Panel>
      <Panel title="You posted" aside={<button type="button" className={css.btn} onClick={() => go('post')}>Post a commission</button>}><Cards rows={posted} none="Nothing up right now." at={at} open={open} /></Panel>
      {!doing.length && <Around w={w} at={at} open={open} />}
      {over.length > 0 && <Panel title="Over" aside={<button type="button" className={css.link} onClick={save}>Save all as a spreadsheet</button>}><Cards rows={over} none="" at={at} open={open} /></Panel>}
    </div>
  );
}
export function MilestonesRoom({ w, at, open, act, busy }: RoomProps) {
  const rows = mineOf(w).filter((c) => live(c) && c.steps.length).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  if (!rows.length) return <div className={css.stack}><Panel title="Milestones"><p className={css.pad}>Milestones on work you posted or picked up show here.</p></Panel><Around w={w} at={at} open={open} /></div>;
  return <div className={css.stack}><div className={css.tracks}>{rows.map((c) => { const sure = c.steps.filter((s) => s.status === 'confirmed').length; return (
    <Panel key={c.id} title={c.title} aside={<button type="button" className={css.link} aria-pressed={c.id === at} onClick={() => open(c.id)}>Open</button>}>
      <p className={css.pad}>{sure} of {c.steps.length} confirmed. {c.role === 'poster' ? c.worker ? `${c.worker} is doing it.` : 'Nobody has it yet.' : `For ${c.poster}.`} <span data-late={c.late || undefined}>{dueText(c)}.</span></p>
      <ol className={css.track}>{c.steps.map((s) => <li key={s.id} data-status={s.status}><span>{s.title}</span>{c.role === 'poster' && s.status === 'ready' ? <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { await run('board-milestone-set', { id: c.id, milestoneId: s.id, status: 'confirmed' }); return `“${s.title}” is confirmed.`; })}>Confirm</button> : <small>{{ open: 'Not done yet', ready: 'Waiting for a check', confirmed: 'Confirmed' }[s.status]}</small>}</li>)}</ol>
    </Panel>); })}</div>{rows.length < 4 && <Around w={w} at={at} open={open} />}</div>;
}
export function DisputesRoom({ w, at, open }: RoomProps) {
  const rows = mineOf(w).flatMap((c) => c.disputes.map((d) => ({ c, d }))).sort((a, b) => b.d.at.localeCompare(a.d.at));
  if (!rows.length) return <div className={css.stack}><Panel title="Disputes"><p className={css.pad}>No disagreements. If one starts, only the two of you can read it, and it ends when you both agree to the same words.</p></Panel><Around w={w} at={at} open={open} /></div>;
  return <Panel title="Disputes"><ul className={css.lines}>{rows.map(({ c, d }) => <li key={d.id}><div><b>{c.title}</b><small>{d.status === 'open' ? (d.offer && !d.offer.mine ? `${d.offer.by} has offered a way to settle` : d.offer ? 'Your offer is waiting' : 'Open') : d.status === 'settled' ? `Settled: ${d.agreed?.words}` : 'Dropped'}, with {c.role === 'poster' ? c.worker || 'someone who gave it back' : c.poster}, {day(d.at)}</small></div><button type="button" className={css.btn} aria-pressed={c.id === at} onClick={() => open(c.id)}>Open</button></li>)}</ul></Panel>;
}
export function FinishedRoom({ w, at, open }: RoomProps) {
  const rows = w.commissions.filter((c) => c.status === 'finished').sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || ''));
  if (!rows.length) return <div className={css.stack}><Panel title="Finished"><p className={css.pad}>Accepted work is pinned here, with who did it and what the poster said.</p></Panel><Around w={w} at={at} open={open} /></div>;
  return <div className={css.stack}><Panel title="Finished" aside={<span className={css.note}>{many(rows.length, 'commission')}</span>}><ul className={css.done}>{rows.map((c) => <li key={c.id} data-kind={c.kind}><button type="button" aria-pressed={c.id === at} onClick={() => open(c.id)}><strong>{c.title}</strong><span>{c.worker}, for {c.poster}</span>{c.thanks && <q>{c.thanks}</q>}<small>{c.finishedAt && day(c.finishedAt)}</small></button></li>)}</ul></Panel>{rows.length < 5 && <Around w={w} at={at} open={open} />}</div>;
}

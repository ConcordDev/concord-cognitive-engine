'use client';

/** /lenses/sports?view=picks: one record across every sport, the picks behind it, and groups with friends. */

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { openGuestAuth } from '@/lib/guest-bridge';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { startLabel } from '../shared/game-parts';
import { dayName } from '../shared/time';
import { SportIcon } from '../shell/SportIcon';
import { SPORT_INFO } from '../sports/leagues';
import { GroupPage, Groups, JoinGroup } from './Groups';
import { leagueOf, Outcome, PickMark } from './parts';
import { pickHref } from './PickCard';
import type { MyPicks, Pick } from './types';
import { usePicks } from './usePicks';

const FREE = 'Picks are for fun. Nothing is ever staked.';
const sportName = (id: string) => SPORT_INFO.find((s) => s.id === id)?.name || id;

function SportLinks({ label }: { label: string }) {
  return (
    <nav aria-label={label} className="sb-tools">
      {SPORT_INFO.map((s) => <Link key={s.id} href={`/lenses/sports/${s.id}/picks`} data-sport={s.id} className="sb-button sb-sportlink"><SportIcon sport={s.id} size={20} />{s.name}</Link>)}
    </nav>
  );
}

function Record({ record }: { record: MyPicks['record'] }) {
  const counted = record.won + record.lost;
  return (
    <section className="sb-panel sb-record" aria-label="Your record">
      <div>
        <p className="flex items-end gap-3"><span className="sb-plate sb-xl sb-win">{record.won}</span><span className="pb-1"><strong className="block">{record.won === 1 ? 'right pick' : 'right picks'}</strong><span className="sb-muted">of {counted}{record.rate != null && `, ${record.rate}%`}</span></span></p>
        <p className="sb-muted mt-3 text-sm">{record.waiting} waiting{record.off ? `, ${record.off} didn’t count` : ''}</p>
      </div>
      {counted > 0 && (
        <table className="sb-stats sb-bysport">
          <caption className="sr-only">By sport</caption>
          <thead><tr><th scope="col">Sport</th><th scope="col">Right</th><th scope="col">Wrong</th><th scope="col"><abbr title="Share of picks that were right">%</abbr></th></tr></thead>
          <tbody>{record.sports.filter((s) => s.won + s.lost).map((s) => <tr key={s.sport}><th scope="row"><span className="inline-flex items-center gap-2" data-sport={s.sport}><SportIcon sport={s.sport} size={18} />{sportName(s.sport)}</span></th><td>{s.won}</td><td>{s.lost}</td><td>{s.rate}</td></tr>)}</tbody>
        </table>
      )}
    </section>
  );
}

const FIRST = 12;
function PickList({ title, picks }: { title: string; picks: Pick[] }) {
  const [all, setAll] = useState(false);
  if (!picks.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="sb-h2">{title}</h2>
      <ul className="sb-picklist">
        {(all ? picks : picks.slice(0, FIRST)).map((p) => (
          <li key={p.id}>
            <PickMark logo={p.logo} name={p.choiceName} />
            <span className="min-w-0">
              <strong>{p.choiceName}</strong>
              <span className="sb-muted block text-sm"><Link href={pickHref(p)} className="sb-name">{p.title}</Link>. {leagueOf(p)}, {p.result === 'pending' ? startLabel({ start: p.start, timeTbd: false }) : dayName(p.start)}{p.answer ? `. ${p.answer}` : ''}</span>
            </span>
            <Outcome result={p.result} why={p.why} waiting={Date.parse(p.start) <= Date.now() ? 'Under way' : 'Not started'} />
          </li>
        ))}
      </ul>
      {!all && picks.length > FIRST && <button type="button" className="sb-button" onClick={() => setAll(true)}>Show all {picks.length}</button>}
    </section>
  );
}

function Mine() {
  const { board } = usePicks();
  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div><h1 className="sb-title">Pick’em</h1><p className="sb-muted">Call the winner before it starts. {FREE}</p></div>
        {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} what="results" />}
      </header>
      <section className="space-y-2"><h2 className="sb-h2">Make your picks</h2><SportLinks label="Pick a sport" /></section>
      <BoardFrame<MyPicks> board={board} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading your picks" failed="Your picks didn’t load">
        {(d) => (
          <div className="space-y-7">
            {d.unanswered > 0 && <p role="status" className="sb-warn text-sm">ESPN didn’t answer for {d.unanswered} {d.unanswered === 1 ? 'game' : 'games'}, so {d.unanswered === 1 ? 'that pick is' : 'those picks are'} still waiting.</p>}
            <div className="sb-pickhome">
              {d.picks.length > 0 ? <Record record={d.record} /> : <p>You haven’t picked anything yet. Choose a sport above to see its next games.</p>}
              <Groups />
            </div>
            <PickList title="Waiting" picks={d.picks.filter((p) => p.result === 'pending').reverse()} />
            <PickList title="Results" picks={d.picks.filter((p) => p.result !== 'pending')} />
            {d.typed > 0 && <p className="sb-muted">Your {d.typed} older {d.typed === 1 ? 'pick, on a game' : 'picks, on games'} typed in by hand, {d.typed === 1 ? 'is' : 'are'} kept in the <Link href="/lenses/sports?view=more&tool=fan" className="underline underline-offset-4">Fan hub</Link>.</p>}
          </div>
        )}
      </BoardFrame>
    </div>
  );
}

export function PicksHome() {
  const query = useSearchParams();
  const { signedIn, ready } = usePicks();
  const group = query?.get('group'), join = query?.get('join');
  if (!ready) return null;
  if (!signedIn) {
    return (
      <div className="space-y-6">
        <div className="space-y-3">
          <h1 className="sb-title">{join ? 'You’re invited to a pick’em group' : 'Pick’em'}</h1>
          <p>Call the winner of real games before they start, and keep one record across every sport. {FREE}</p>
          <button type="button" className="sb-button" onClick={() => openGuestAuth()}>{join ? 'Sign in to join' : 'Sign in to pick'}</button>
        </div>
        <section className="space-y-2"><h2 className="sb-h2">See what’s coming up</h2><SportLinks label="Pick a sport" /></section>
      </div>
    );
  }
  if (join) return <JoinGroup key={join} code={join} />;
  if (group) return <GroupPage key={group} id={group} />;
  return <Mine />;
}

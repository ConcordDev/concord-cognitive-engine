'use client';

/** Groups: a table of friends who pick the same games. */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { lensCall } from '@/lib/lens-kit/api';
import { LensLoading } from '@/components/lens-kit/LensStates';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { dayName } from '../shared/time';
import { useLiveBoard } from '../shared/useLiveBoard';
import { SPORT_INFO } from '../sports/leagues';
import { leagueOf, Outcome, PickMark, Score, Sure } from './parts';
import type { Group, GroupCard, GroupRow } from './types';

const HOME = '/lenses/sports?view=picks';
const groupHref = (id: string) => `${HOME}&group=${encodeURIComponent(id)}`;
const about = (g: Pick<GroupCard, 'sport' | 'members'>) => `${g.sport ? `${SPORT_INFO.find((s) => s.id === g.sport)?.name} only` : 'Every sport'}, ${g.members} ${g.members === 1 ? 'person' : 'people'}`;
const place = (n: number, tied?: boolean) => { const end = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; return `${tied ? 'Tied ' : ''}${n}${end}`; };

function StartGroup() {
  const router = useRouter();
  const [name, setName] = useState(''), [sport, setSport] = useState(''), [code, setCode] = useState('');
  const [note, setNote] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const r = await lensCall<{ group: GroupCard }>('sports', 'pickem-group-create', { name, ...(sport ? { sport } : {}) });
    setBusy(false);
    if (r.ok && r.result) router.push(groupHref(r.result.group.id)); else setNote(r.error || 'That didn’t save. Try again.');
  };
  return (
    <div className="sb-forms">
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <h3 className="font-semibold">Start a group</h3>
        <div className="flex flex-wrap gap-2">
          <input className="sb-input flex-1" aria-label="Group name" placeholder="Group name" maxLength={40} required value={name} onChange={(e) => setName(e.target.value)} />
          <select className="sb-input" aria-label="Which sport" value={sport} onChange={(e) => setSport(e.target.value)}><option value="">Every sport</option>{SPORT_INFO.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <button type="submit" className="sb-button" disabled={busy || !name.trim()}>Start</button>
        </div>
        {note && <p role="alert" className="sb-warn text-sm">{note}</p>}
      </form>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) router.push(`${HOME}&join=${encodeURIComponent(code.trim())}`); }}>
        <h3 className="font-semibold">Join with a code</h3>
        <div className="flex flex-wrap gap-2"><input className="sb-input flex-1" aria-label="Group code" placeholder="Code from a friend" maxLength={20} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /><button type="submit" className="sb-button" disabled={!code.trim()}>Look it up</button></div>
      </form>
    </div>
  );
}

export function Groups() {
  const board = useLiveBoard<{ groups: GroupCard[] }>('picks:groups', () => lensCall('sports', 'pickem-groups'), () => false);
  const [adding, setAdding] = useState(false);
  const groups = board.data?.groups;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Groups</h2>
        {!!groups?.length && <button type="button" className="sb-button" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>{adding ? 'Done' : 'Start or join another'}</button>}
      </div>
      {board.loading && <LensLoading label="Loading groups" rows={2} />}
      {board.error && <p role="alert" className="sb-warn text-sm">{groups ? 'Couldn’t refresh your groups.' : 'Your groups didn’t load.'} {board.error}</p>}
      {groups && !groups.length && <p className="sb-muted">See who calls it best among your friends. Everyone picks the same real games, and the table keeps score.</p>}
      {!!groups?.length && (
        <ul className="sb-teams">
          {groups.map((g) => (
            <li key={g.id}><span className="min-w-0 flex-1"><Link href={groupHref(g.id)} className="sb-name font-semibold">{g.name}</Link><span className="sb-muted block text-sm">{about(g)}</span></span>
              {g.place != null && <span className="text-right"><strong>{place(g.place, g.tied)}</strong><span className="sb-muted block text-sm"><Score of={{ won: g.won || 0, lost: g.lost || 0 }} /></span></span>}</li>
          ))}
        </ul>
      )}
      {(adding || (groups && !groups.length)) && <StartGroup />}
    </section>
  );
}

const Back = () => <Link href={HOME} className="sb-open"><ChevronLeft size={18} aria-hidden />Pick’em</Link>;

function Invite({ group }: { group: Group }) {
  const [said, setSaid] = useState<string | null>(null);
  const link = `${window.location.origin}${HOME}&join=${group.code}`;
  return (
    <section className="sb-panel space-y-2" aria-label="Invite friends">
      <h2 className="sb-h2">Invite friends</h2>
      <p className="sb-muted">Send them this link, or the code <strong className="sb-num" style={{ color: 'var(--lk-text)' }}>{group.code}</strong>. Anyone who has it can join.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="sb-input flex-1" aria-label="Invite link" readOnly value={link} onFocus={(e) => e.target.select()} />
        <button type="button" className="sb-button" onClick={async () => { try { await navigator.clipboard.writeText(link); setSaid('Copied'); } catch { setSaid('Copy it from the box'); } }}>Copy link</button>
        <span role="status" className="sb-muted text-sm">{said}</span>
      </div>
    </section>
  );
}

function Table({ group, refresh }: { group: Group; refresh: () => void }) {
  const remove = async (r: GroupRow) => {
    const done = await lensCall('sports', 'pickem-group-leave', { groupId: group.id, remove: r.id, name: r.name });
    if (done.ok) refresh();
    return done.ok ? null : done.error || 'That didn’t save. Try again.';
  };
  const [managing, setManaging] = useState(false);
  return (
    <section className="space-y-2">
      <div className="sb-scroll" tabIndex={0} role="region" aria-label={`${group.name} table`}>
        <table className="sb-stats sb-grouptable">
          <caption className="sr-only">{group.name}, most right picks first</caption>
          <thead><tr><th scope="col"><span className="sr-only">Place</span></th><th scope="col">Name</th><th scope="col">Right</th><th scope="col">Wrong</th><th scope="col">This week</th><th scope="col" className="sb-roomy">Waiting</th></tr></thead>
          <tbody>
            {group.table.map((r) => (
              <tr key={r.id} data-me={r.me || undefined}>
                <td>{r.tied ? <span title="Tied">{r.place}=</span> : r.place}</td><th scope="row">{r.name}{r.me && <span className="sb-muted"> (you)</span>}</th>
                <td><strong>{r.won}</strong></td><td>{r.lost}</td><td><Score of={r.week} /></td><td className="sb-roomy">{r.waiting}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sb-muted text-sm">Games that started before the group did don’t count. The week starts on Monday.</p>
      {group.owner && group.table.length > 1 && (
        <>
          <button type="button" className="sb-button" aria-expanded={managing} onClick={() => setManaging((v) => !v)}>{managing ? 'Done' : 'Remove someone'}</button>
          {managing && <ul className="sb-teams">{group.table.filter((r) => !r.me).map((r) => <li key={r.id}><span className="min-w-0 flex-1 truncate">{r.name}</span><Sure label={`Remove ${r.name}`} ask="Remove them and change the code?" yes="Remove" onYes={() => remove(r)} /></li>)}</ul>}
        </>
      )}
    </section>
  );
}

const FIRST = 9;
function PicksMade({ group }: { group: Group }) {
  const [all, setAll] = useState(false);
  return (
    <section className="space-y-2">
      <h2 className="sb-h2">Who picked what</h2>
      {!group.games.length && <p className="sb-muted">Everyone’s picks appear here once a game starts. Until then nobody else can see them.</p>}
      <ul className="sb-groupgames">
        {(all ? group.games : group.games.slice(0, FIRST)).map((g) => (
          <li key={g.key} className="sb-panel">
            <p><strong>{g.title}</strong><span className="sb-muted block text-sm">{leagueOf(g)}, {dayName(g.start)}. {g.answer || g.why || 'Under way'}</span></p>
            <ul>{g.picks.map((p) => <li key={p.name}><span className="min-w-0 flex-1 truncate">{p.name}</span><PickMark logo={p.logo} name={p.choiceName} size={20} /><span className="min-w-0 truncate">{p.choiceName}</span><Outcome result={p.result} /></li>)}</ul>
          </li>
        ))}
      </ul>
      {!all && group.games.length > FIRST && <button type="button" className="sb-button" onClick={() => setAll(true)}>Show all {group.games.length}</button>}
    </section>
  );
}

export function GroupPage({ id }: { id: string }) {
  const router = useRouter();
  const board = useLiveBoard<Group>(`picks:group:${id}`, () => lensCall<Group>('sports', 'pickem-group', { groupId: id }), (g) => g.games.some((x) => !x.answer && !x.why));
  const leave = async () => {
    const r = await lensCall('sports', 'pickem-group-leave', { groupId: id });
    if (r.ok) router.push(HOME);
    return r.ok ? null : r.error || 'That didn’t save. Try again.';
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><Back />{board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} what="results" />}</div>
      <BoardFrame<Group> board={board} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading group" failed="This group didn’t open">
        {(g) => (
          <div className="space-y-7">
            <header className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0"><h1 className="sb-title">{g.name}</h1><p className="sb-muted">{about(g)}</p></div>
              <Link href={g.sport ? `/lenses/sports/${g.sport}/picks` : HOME} className="sb-button">Make your picks</Link>
            </header>
            <Table group={g} refresh={board.refresh} />
            <Invite group={g} />
            <PicksMade group={g} />
            <Sure label="Leave group" ask={g.members === 1 ? 'You’re the last one here, so the group will be deleted.' : 'Leave this group?'} yes={g.members === 1 ? 'Delete it' : 'Leave'} onYes={leave} />
          </div>
        )}
      </BoardFrame>
    </div>
  );
}

/** Following an invite: says which group it is before anything is joined. */
export function JoinGroup({ code }: { code: string }) {
  const router = useRouter();
  const [group, setGroup] = useState<GroupCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    void lensCall<{ group: GroupCard; member: boolean }>('sports', 'pickem-group-join', { code, look: true }).then((r) => {
      if (gone) return;
      if (!r.ok || !r.result) setError(r.error || 'No answer. Try again.');
      else if (r.result.member) router.replace(groupHref(r.result.group.id));
      else setGroup(r.result.group);
    });
    return () => { gone = true; };
  }, [code, router]);
  const join = async () => {
    setBusy(true);
    const r = await lensCall<{ group: GroupCard }>('sports', 'pickem-group-join', { code });
    setBusy(false);
    if (r.ok && r.result) router.replace(groupHref(r.result.group.id)); else setError(r.error || 'That didn’t save. Try again.');
  };
  return (
    <div className="space-y-5">
      <Back />
      {!group && !error && <LensLoading label="Looking up the group" rows={2} />}
      {group && <div className="space-y-3"><h1 className="sb-title">Join {group.name}?</h1><p>{about(group)}. They’ll see your name, and your picks once each game starts. Nothing is ever staked.</p><button type="button" className="sb-button" disabled={busy} onClick={() => void join()}>Join group</button></div>}
      {error && <p role="alert" className="sb-warn">{error}</p>}
    </div>
  );
}

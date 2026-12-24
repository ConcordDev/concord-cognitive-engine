'use client';

/** One real game and who could win it. */

import { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, Lock } from 'lucide-react';
import { openGuestAuth } from '@/lib/guest-bridge';
import { useFollows } from '../shared/follows';
import { Logo, startLabel, teamStyle } from '../shared/game-parts';
import { Outcome } from './parts';
import type { Choice, Pick, PickGame } from './types';
import type { Picks } from './usePicks';

export const pickHref = (p: { sport: string; league: string; eventId: string; on: string }) => `/lenses/sports/${p.sport}/game/${p.eventId}?league=${p.league}${p.sport === 'tennis' ? `&date=${p.on}` : ''}`;

/** A draw has no badge, but keeps the space so the names line up. */
const Mark = ({ choice: c }: { choice: Choice }) => (c.id === 'draw' ? <span className="w-7 flex-none" aria-hidden /> : <Logo side={{ logo: c.logo, color: c.color, abbrev: c.short }} size={28} />);

function ChoiceButton({ choice, on, disabled, press }: { choice: Choice; on: boolean; disabled: boolean; press: () => void }) {
  return (
    <button type="button" className="sb-choice" aria-pressed={on} disabled={disabled} onClick={press} style={teamStyle(choice)}>
      <Mark choice={choice} />
      <span className="min-w-0 flex-1"><strong>{choice.short}</strong>{choice.record && <span className="sb-choice-more">{choice.record}</span>}</span>
      {on && <Check size={18} strokeWidth={3} aria-hidden />}
    </button>
  );
}

const FIRST = 12;
/** A golf field is too long to lay out as buttons, so it's searched. */
function FieldChoice({ game, choice, disabled, press }: { game: PickGame; choice: string | null; disabled: boolean; press: (id: string) => void }) {
  const { isFollowing } = useFollows();
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const q = text.trim().toLowerCase();
  const first = (c: Choice) => Number(c.id === choice) * 2 + Number(isFollowing(game.league, c.id));
  const list = game.choices.filter((c) => c.name.toLowerCase().includes(q)).sort((a, b) => first(b) - first(a));
  const shown = all || q ? list : list.slice(0, FIRST);
  return (
    <div className="space-y-3">
      <input type="search" className="sb-input w-full max-w-sm" aria-label={`Search the ${game.choices.length} players`} placeholder={`Search ${game.choices.length} players`} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="sb-choices sb-choices-field" role="group" aria-label={`Who wins ${game.title}?`}>
        {shown.map((c) => <ChoiceButton key={c.id} choice={c} on={c.id === choice} disabled={disabled} press={() => press(c.id)} />)}
      </div>
      {!list.length && <p className="sb-muted">No one called “{text.trim()}” is playing.</p>}
      {shown.length < list.length && <button type="button" className="sb-button" onClick={() => setAll(true)}>Show all {list.length}</button>}
    </div>
  );
}

/** Once it has started: the choices with the score, and how the pick is doing. */
function Closed({ game, choice, saved }: { game: PickGame; choice: string | null; saved: Pick | undefined }) {
  const field = game.choices.length > 3;
  const listed = field ? game.choices.filter((c) => c.id === choice || c.id === game.result?.winner) : game.choices;
  const result = saved && saved.result !== 'pending' ? saved.result : !choice || !game.result ? null : game.result.off ? 'void' : game.result.winner === choice ? 'won' : 'lost';
  return (
    <>
      {listed.length > 0 && (
        <ul className={`sb-choices${field ? ' sb-choices-field' : ''}`}>
          {listed.map((c) => (
            <li key={c.id} className="sb-choice" data-mine={c.id === choice || undefined} style={teamStyle(c)}>
              <Mark choice={c} />
              <span className="min-w-0 flex-1"><strong>{c.short}</strong>{c.id === choice && <span className="sb-choice-more">Your pick</span>}</span>
              {c.score != null && <span className={`sb-plate sb-lg${game.result?.winner === c.id ? ' sb-win' : ''}`}>{c.score}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {!choice ? <span className="sb-muted inline-flex items-center gap-2"><Lock size={15} aria-hidden />{game.result?.answer || game.result?.off || 'Picks are closed'}. You didn’t pick.</span>
          : <Outcome result={result || 'pending'} why={saved?.why || game.result?.off} waiting="Picked, waiting for the result" />}
        {choice && game.result?.answer && <span className="sb-muted">{game.result.answer}</span>}
      </p>
    </>
  );
}

export function PickCard({ game, picks }: { game: PickGame; picks: Picks }) {
  const choice = picks.choiceOf(game.key), busy = picks.isSaving(game.key), note = picks.noteOn(game.key);
  // The board refreshes every few minutes; the clock doesn't wait for it.
  const open = game.open && Date.parse(game.start) > Date.now();
  const press = (id: string) => { if (!picks.signedIn) openGuestAuth(); else void picks.choose(game, id === choice ? null : id); };
  const live = game.state === 'live';
  return (
    <article className={`sb-panel sb-pick${live ? ' sb-is-live' : ''}${game.choices.length > 3 ? ' sb-pick-wide' : ''}`} aria-label={game.title}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className={live ? 'sb-live' : ''}>{live && <span className="sb-lamp" aria-hidden />}{game.state === 'scheduled' ? startLabel(game) : game.statusText || (live ? 'Live' : game.state)}</span>
        <Link href={pickHref(game)} className="sb-open" aria-label={`${game.title}, ${game.choices.length > 3 ? 'leaderboard' : 'game page'}`}>{game.choices.length > 3 ? 'Leaderboard' : game.matchId ? 'Tournament' : 'Game page'}<ChevronRight size={16} aria-hidden /></Link>
      </div>
      {game.choices.length > 3 && <h3 className="sb-h2">{game.title}</h3>}
      {!open ? <Closed game={game} choice={choice} saved={picks.savedPick(game.key)} />
        : game.choices.length > 3 ? <FieldChoice game={game} choice={choice} disabled={busy} press={press} />
          : <div className="sb-choices" role="group" aria-label={`Who wins ${game.title}?`}>{game.choices.map((c) => <ChoiceButton key={c.id} choice={c} on={c.id === choice} disabled={busy} press={() => press(c.id)} />)}</div>}
      {game.about && (open || game.choices.length < 4) && <p className="sb-muted text-sm">{game.about}</p>}
      {note && <p role="alert" className="sb-warn text-sm">{note}</p>}
    </article>
  );
}

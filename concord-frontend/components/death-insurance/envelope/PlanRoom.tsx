'use client';

import { accepted, day, list, many, Panel, type Room, type RoomProps } from './kit';
import Wax from './Wax';
import css from './envelope.module.css';

/** The envelope on the desk, with what is in it so far and how it opens. */
export default function PlanRoom({ w, go }: RoomProps) {
  const e = w.envelope, yes = accepted(e), gathered = e.documents.filter((d) => d.gathered).length, sealed = e.letters.length > 0;
  const asked = e.keepers.filter((k) => k.status === 'asked');
  const slips: { room: Room; title: string; line: string; share?: number; rows: { text: string; done?: boolean }[] }[] = [
    { room: 'people', title: 'Beneficiaries', line: e.people.length ? many(e.people.length, 'person', 'people') : 'Nobody added yet', rows: e.people.map((p) => ({ text: p.name })) },
    { room: 'documents', title: 'Documents', line: e.documents.length ? `${gathered} of ${e.documents.length} gathered` : 'None listed yet', share: e.documents.length ? gathered / e.documents.length : 0, rows: [...e.documents].sort((x, y) => Number(x.gathered) - Number(y.gathered)).map((d) => ({ text: d.title, done: d.gathered })) },
    { room: 'wishes', title: 'Wishes', line: sealed ? `${many(e.letters.length, 'letter')} sealed` : 'No letters yet', rows: e.letters.map((l) => ({ text: l.title })) },
  ];
  const who = yes.length ? list(yes.map((k) => k.name)) : null, all = yes.length > 1 ? (e.need === 'all' ? (yes.length === 2 ? 'both say' : 'all say') : 'one of them says') : 'says';
  return (
    <div className={css.desk}>
      <section className={css.envelope} aria-label="Your envelope" data-sealed={sealed || undefined}>
        <div className={css.back} aria-hidden="true" />
        <ul className={css.slips}>{slips.map((s) => <li key={s.room}><button type="button" onClick={() => go(s.room)}><strong>{s.title}</strong><span>{s.line}</span>{s.share !== undefined && <i aria-hidden="true"><b style={{ width: `${s.share * 100}%` }} /></i>}<span className={css.rows}>{s.rows.slice(0, 4).map((r, i) => <span key={i} data-done={r.done || undefined}>{r.text}</span>)}{s.rows.length > 4 && <span>and {s.rows.length - 4} more</span>}</span></button></li>)}</ul>
        <div className={css.front} aria-hidden="true"><svg viewBox="0 0 800 330" preserveAspectRatio="none"><path className={css.sides} d="M0 0 L400 205 L800 0 V330 H0Z" /><path className={css.fold} d="M0 330 L352 172 Q400 150 448 172 L800 330Z" /></svg></div>
        <p className={css.address}>For the people I leave behind<small>{sealed ? `Last sealed ${day(e.letters.reduce((a, l) => (l.sealedAt > a ? l.sealedAt : a), ''))}` : 'Nothing is sealed yet'}</small></p>
        {sealed && <Wax />}
      </section>
      <div className={css.stack}>
      <Panel title="How it opens" aside={<button type="button" className={css.link} onClick={() => go('review')}>Change this</button>}>
        <ol className={css.path}>
          <li data-ready={Boolean(who) || undefined}><strong>{who ? `${who} ${all} you have died` : 'A keeper says you have died'}</strong><span>{who ? 'Concord can’t know by itself, so it takes a person you chose.' : asked.length ? `Waiting for ${list(asked.map((k) => k.name))} to say yes to keeping it.` : 'You have no keeper yet, so nothing can open it.'}</span></li>
          <li data-ready><strong>You are told at once</strong><span>In your notifications{w.email ? ' and by email' : ''}. Pressing “I am here” stops it.</span></li>
          <li data-ready><strong>{e.waitDays} days pass</strong><span>If your account is used in that time, it stays sealed.</span></li>
          <li data-ready={(e.people.length > 0 && e.letters.length > 0) || undefined}><strong>It opens</strong><span>Your keeper sees this plan. Each person gets their own letters, and your keeper passes on letters to anyone who is not on Concord.</span></li>
        </ol>
      </Panel>
      {e.history.length > 0 && <Panel title="Lately"><ol className={css.events}>{e.history.slice(-5).reverse().map((h, i) => <li key={i}><span>{h.name} {h.text}</span><time dateTime={h.at}>{day(h.at)}</time></li>)}</ol></Panel>}
      </div>
    </div>
  );
}

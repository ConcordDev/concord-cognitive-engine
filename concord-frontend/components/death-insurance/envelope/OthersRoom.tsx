'use client';

import { useState } from 'react';
import { day, Field, list, PaperLine, Panel, run, Sheet, Sure, type Other, type RoomProps } from './kit';
import css from './envelope.module.css';

interface Read { id: string; title: string; text: string; from: string }

/** Saying someone has died. It asks for their name, so nobody does it by accident. */
function SayIt({ o, act, busy }: { o: Other } & Pick<RoomProps, 'act' | 'busy'>) {
  const [open, setOpen] = useState(false), [name, setName] = useState(''), [note, setNote] = useState('');
  if (!open) return <button type="button" className={css.btn} onClick={() => setOpen(true)}>{o.owner} has died</button>;
  return (
    <form className={css.form} aria-label={`${o.owner} has died`} onSubmit={(ev) => { ev.preventDefault(); act(() => run('claim', { envelopeId: o.envelopeId, confirm: true, note }), 'Concord has written it down. We are sorry.'); }}>
      <p>We are sorry. {o.owner} will be told, in case this is a mistake. If nobody answers, the envelope opens after {o.waitDays} days.</p>
      <Field label={`Type ${o.owner} to be sure`} wide><input value={name} autoComplete="off" onChange={(ev) => setName(ev.target.value)} /></Field>
      <Field label="Anything to add" hint="optional, they will see it too" wide><input value={note} maxLength={600} onChange={(ev) => setNote(ev.target.value)} /></Field>
      <span className={css.row}><button type="submit" className={css.main} disabled={busy || name.trim().toLowerCase() !== o.owner.toLowerCase()}>Tell Concord</button><button type="button" className={css.link} onClick={() => setOpen(false)}>Never mind</button></span>
    </form>
  );
}
function Explain({ o, act, busy }: { o: Other } & Pick<RoomProps, 'act' | 'busy'>) {
  const [words, setWords] = useState('');
  return <form className={css.form} aria-label="Who was using the account" onSubmit={(ev) => { ev.preventDefault(); act(() => run('claim-explain', { envelopeId: o.envelopeId, words }), 'Thank you. It waits seven more days.'); }}><p>{o.owner}’s account was used on {day(o.claim!.accountUsedAt || o.claim!.at)}, so it did not open. If someone else was using it, say who. It then waits seven more days.</p><Field label="Who was using it" wide><input value={words} maxLength={400} required onChange={(ev) => setWords(ev.target.value)} /></Field><button type="submit" className={css.main} disabled={busy || words.trim().length < 4}>Send</button></form>;
}

function Kept({ o, act, busy }: { o: Other } & Pick<RoomProps, 'act' | 'busy'>) {
  const [read, setRead] = useState<Read | null>(null), c = o.claim, on = { envelopeId: o.envelopeId }, mine = o.keeper?.status;
  const open = (id: string) => act(async () => { const r = await run<{ letter: Read }>('letter-read', { ...on, id }); setRead(r.letter); return run('get'); });
  return (
    <Panel title={o.opened ? `${o.owner}’s envelope is open` : `${o.owner}’s envelope`} aside={mine === 'accepted' && !o.opened ? <span>You keep this</span> : undefined}>
      {mine === 'asked' && <div className={css.form}><p>{o.owner} asked you to be a keeper{o.keeper?.relationship ? `, as their ${o.keeper.relationship.toLowerCase()}` : ''}. If they die, you tell Concord. After {o.waitDays} days with no answer from them, you see where their papers are and who to call, and you pass on their letters. You will not see anything before that.</p><span className={css.row}><button type="button" className={css.main} disabled={busy} onClick={() => act(() => run('keeping-answer', { ...on, accept: true }), `You are keeping ${o.owner}’s envelope.`)}>Yes, I will</button><button type="button" className={css.btn} disabled={busy} onClick={() => act(() => run('keeping-answer', { ...on, accept: false }), `${o.owner} will know you said no.`)}>No</button></span></div>}
      {mine === 'accepted' && !o.opened && <div className={css.form}>
        {!c && <><p>It is sealed, and there is nothing for you to do.</p><SayIt o={o} act={act} busy={busy} /></>}
        {c?.status === 'asking' && <p>{list(c.agreed)} said {o.owner} has died. {c.needed - c.agreed.length === 1 ? 'One more keeper has' : `${c.needed - c.agreed.length} more keepers have`} to say so too.</p>}
        {c?.status === 'asking' && !o.youSaidSo && <SayIt o={o} act={act} busy={busy} />}
        {c?.status === 'waiting' && <p>It opens on <b>{day(c.opensAt!)}</b>, unless {o.owner} answers first.</p>}
        {c?.status === 'checking' && <Explain o={o} act={act} busy={busy} />}
        {c && o.youSaidSo && <Sure label="I was wrong" yes={`Take it back, ${o.owner} is alive`} plain busy={busy} onYes={() => act(() => run('claim-withdraw', on), 'Taken back. The envelope stays sealed.')} />}
        <Sure label="Stop being a keeper" yes="Step down" busy={busy} onYes={() => act(() => run('keeping-leave', on), `You no longer keep ${o.owner}’s envelope.`)} />
      </div>}
      {o.opened && o.letters.length > 0 && <div className={css.group}><h3>Letters</h3><ul className={css.lines}>{o.letters.map((l) => <li key={l.id}><div className={css.about}><strong>{l.title}</strong><span>{l.forYou ? 'For you' : l.passTo.length ? `Please pass on to ${list(l.passTo)}` : 'Not addressed to anyone'}</span></div><button type="button" className={css.btn} disabled={busy} aria-label={`Read ${l.title}`} onClick={() => open(l.id)}>Read</button></li>)}</ul></div>}
      {read && <Sheet title={read.title} words={read.text} from={read.from} onClose={() => setRead(null)}><button type="button" className={css.btn} onClick={() => window.print()}>Print</button></Sheet>}
      {o.people.length > 0 && <div className={css.group}><h3>Who to call</h3><ul className={css.lines}>{o.people.map((p) => <li key={p.id}><div className={css.about}><strong>{p.name}</strong><span>{p.group}</span></div><span>{p.contact || 'No contact written down'}</span></li>)}</ul></div>}
      {o.documents.length > 0 && <div className={css.group}><h3>Where the papers are</h3><ul className={css.lines}>{o.documents.map((d) => <li key={d.id}><PaperLine d={d}>{!d.gathered && <span data-missing>{o.owner} had not found this one yet</span>}</PaperLine></li>)}</ul></div>}
    </Panel>
  );
}

export default function OthersRoom({ w, act, busy }: RoomProps) {
  return <div className={css.kept}>{w.others.map((o) => <Kept key={o.envelopeId} o={o} act={act} busy={busy} />)}{!w.others.length && <p className={css.none}>When someone asks you to keep their envelope, or leaves you a letter, it shows here.</p>}</div>;
}

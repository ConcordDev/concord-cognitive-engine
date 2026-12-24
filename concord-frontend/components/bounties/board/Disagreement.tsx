'use client';

/** A disagreement between the two people. It is settled only when both agree to the same words. */
import { useState } from 'react';
import { Choose, Field, Talk, day, run, type Act, type BoardData, type Commission } from './kit';
import css from './board.module.css';

export default function Disagreement({ c, w, act, busy }: { c: Commission; w: BoardData; act: Act; busy: boolean }) {
  const [offer, setOffer] = useState({ words: '', then: 'carry_on' });
  const [writing, setWriting] = useState(false);
  const send = (action: string, input: Record<string, unknown> = {}, said?: string) => act(async () => { await run(action, { id: c.id, ...input }); return said; });
  const other = c.role === 'poster' ? c.worker : c.poster;
  return (
    <section className={css.part} aria-label="Disagreement">
      <h3>Disagreement</h3>
      {c.disputes.map((d) => (
        <div key={d.id} className={css.quarrel} data-status={d.status}>
          <p>{d.mine ? 'You' : d.by} opened this {day(d.at)}.{d.status === 'open' && ' Concord does not take sides. It ends when you both agree.'}</p>
          <Talk said={d.said} busy={busy} label={`Answer ${other}`} empty="" onSay={d.status === 'open' ? (body) => send('board-dispute-say', { body }) : undefined} />
          {d.agreed && <blockquote><small>You both agreed</small> {d.agreed.words} <b>{d.agreed.thenName}.</b></blockquote>}
          {d.status === 'dropped' && <p className={css.note}>Dropped {d.endedAt && day(d.endedAt)}.</p>}
          {d.status === 'open' && <>
            {d.offer && <div className={css.offer}><p><b>{d.offer.mine ? 'You offered' : `${d.offer.by} offers`}:</b> {d.offer.words}</p><p>If you both agree: <b>{d.offer.thenName.toLowerCase()}</b>.</p>{d.offer.mine ? <p className={css.note}>Waiting for {other}.</p> : <button type="button" className={css.main} disabled={busy} onClick={() => void send('board-dispute-agree', {}, 'Settled.')}>Agree to this</button>}</div>}
            {writing ? <form className={css.form} aria-label="Offer a way to settle" onSubmit={(e) => { e.preventDefault(); void send('board-dispute-offer', offer, `Sent. It counts when ${other} agrees.`).then((good) => { if (good) { setWriting(false); setOffer({ words: '', then: 'carry_on' }); } }); }}><Field label="What you would both agree to" wide><textarea rows={2} required minLength={6} maxLength={1000} value={offer.words} onChange={(e) => setOffer({ ...offer, words: e.target.value })} /></Field><Field label="Then"><Choose options={w.outcomes} value={offer.then} onChange={(then) => setOffer({ ...offer, then })} /></Field><div className={css.row}><button type="submit" className={css.main} disabled={busy}>Send the offer</button><button type="button" className={css.link} onClick={() => setWriting(false)}>Never mind</button></div></form>
              : <div className={css.row}><button type="button" className={css.btn} onClick={() => setWriting(true)}>{d.offer ? 'Offer something else' : 'Offer a way to settle'}</button>{d.mine && <button type="button" className={css.link} disabled={busy} onClick={() => void send('board-dispute-withdraw', {}, 'Dropped.')}>Drop it</button>}</div>}
          </>}
        </div>
      ))}
    </section>
  );
}

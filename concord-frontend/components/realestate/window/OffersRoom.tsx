'use client';

/** Getting ready to make an offer. Drafts only: no amount is kept and nothing is sent. */
import { useState } from 'react';
import { Card, day, Field, HomePick, nameOf, Remove, run, today, type Offer, type RoomProps } from './kit';
import css from './window.module.css';

const START = ['Seen the home in person', 'Survey read', 'Proof of funds ready', 'Monthly cost worked out'];
const STATE: Record<string, string> = { draft_recorded: 'Getting ready', waiting_for_documents: 'Waiting for papers', submitted_recorded: 'You sent it', outcome_recorded: 'You heard back' };

function OfferCard({ o, act, busy, go }: { o: Offer; act: RoomProps['act']; busy: boolean; go: RoomProps['go'] }) {
  const [step, setStep] = useState('');
  const [notes, setNotes] = useState(o.notes);
  const [state, setState] = useState(o.status);
  const [who, setWho] = useState(o.externalSource || '');
  const [on, setOn] = useState(o.externalDate || today());
  const outside = state === 'submitted_recorded' || state === 'outcome_recorded';
  const save = (more: Record<string, unknown>, said?: string) => act(async () => { await run('offer-record', { id: o.id, ...more }); return said; });
  const done = o.checklist.filter((x) => x.done).length;
  return (
    <Card title={o.listingTitle} aside={<span className={css.note}>{done} of {o.checklist.length} ready</span>}>
      <div className={css.offer}>
        <div>
          <ul className={css.steps}>{o.checklist.map((x, i) => <li key={`${i}-${x.text}`}><label className={css.check}><input type="checkbox" checked={x.done} disabled={busy} onChange={() => void save({ checklist: o.checklist.map((y, j) => (j === i ? { ...y, done: !y.done } : y)) })} />{x.text}</label><button type="button" className={css.link} aria-label={`Remove ${x.text}`} disabled={busy} onClick={() => void save({ checklist: o.checklist.filter((_, j) => j !== i) })}>Remove</button></li>)}</ul>
          {o.checklist.length < 20 && <form className={css.row} onSubmit={(e) => { e.preventDefault(); void save({ checklist: [...o.checklist, { text: step, done: false }] }).then((ok) => { if (ok) setStep(''); }); }}><input aria-label="Something else to get ready" placeholder="Something else to get ready" maxLength={120} value={step} onChange={(e) => setStep(e.target.value)} /><button type="submit" className={css.btn} disabled={busy || !step.trim()}>Add</button></form>}
        </div>
        <form className={css.stack} onSubmit={(e) => { e.preventDefault(); void save({ status: state, notes, ...(outside ? { externalSource: who, externalDate: on } : {}) }, 'Saved.'); }}>
          <Field label="Where it stands"><select value={state} onChange={(e) => setState(e.target.value)}>{Object.entries(STATE).map(([k, word]) => <option key={k} value={k}>{word}</option>)}</select></Field>
          {outside && <div className={css.two}><Field label={state === 'outcome_recorded' ? 'Who told you' : 'Who you sent it through'}><input required maxLength={200} value={who} onChange={(e) => setWho(e.target.value)} /></Field><Field label="When"><input type="date" required max={today()} value={on} onChange={(e) => setOn(e.target.value)} /></Field></div>}
          <Field label="Notes"><textarea rows={3} maxLength={1000} placeholder="Terms to ask for, questions for the agent" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Save</button><button type="button" className={css.link} onClick={() => go('listings', o.listingId)}>See the home</button><Remove what={`the draft for ${o.listingTitle}`} busy={busy} onYes={() => void act(async () => { await run('offer-delete', { id: o.id }); return 'Draft removed.'; })} /></div>
          {o.externalSource && <p className={css.note}>You wrote down: {STATE[o.status].toLowerCase()}, {o.externalSource}, {day(o.externalDate)}.</p>}
        </form>
      </div>
    </Card>
  );
}

export default function OffersRoom({ w, act, busy, go }: RoomProps) {
  const free = w.places.filter((h) => !w.offers.some((o) => o.listingId === h.id));
  const [pick, setPick] = useState('');
  const home = free.find((h) => h.id === pick) || free.find((h) => h.verdict === 'yes') || free[0];
  return (
    <div className={css.stack}>
      <Card title="Get an offer ready" aside={<span className={css.note}>Concord does not send offers or take money</span>}>
        {home ? <form className={`${css.pad} ${css.row}`} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('offer-record', { listingId: home.id, checklist: START }); return `Started a list for ${nameOf(home)}.`; }); }}><HomePick homes={free} value={home.id} onChange={setPick} label="For which home" /><button type="submit" className={css.main} disabled={busy}>Start a list</button></form>
          : <p className={css.hint}>{w.places.length ? 'Every home already has a list.' : 'Add a home first.'} <button type="button" className={css.link} onClick={() => go('listings')}>Go to your homes</button></p>}
      </Card>
      {w.offers.map((o) => <OfferCard key={o.id} o={o} act={act} busy={busy} go={go} />)}
    </div>
  );
}

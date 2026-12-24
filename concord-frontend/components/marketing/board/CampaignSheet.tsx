'use client';

/** One campaign: what it is for, its pieces as proofs, and the one next step. */
import { useState, type FormEvent } from 'react';
import { WorkThread } from '@/components/threads/WorkThread';
import PieceWriter from './PieceWriter';
import { Field, Inks, Proof, Remove, clock, composer, day, many, postText, run, today, zone, type Campaign, type Piece, type RoomProps } from './kit';
import css from './board.module.css';

function Plan({ w, c, act, busy, onDone }: Pick<RoomProps, 'w' | 'act' | 'busy'> & { c: Campaign; onDone: () => void }) {
  const [f, setF] = useState({ name: c.name, goal: c.goal, audienceGroupId: c.audienceGroupId || '', effortPlannedHours: c.effortPlannedHours == null ? '' : String(c.effortPlannedHours) });
  return (
    <form className={css.pad} aria-label={`Change ${c.name}`} onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await run('board-campaign-update', { id: c.id, ...f }); return 'Saved.'; })) onDone(); }}>
      <Field label="Name"><input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="What it is for"><textarea required rows={2} maxLength={300} value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} /></Field>
      <div className={css.grid}>
        <Field label="Audience"><select value={f.audienceGroupId} onChange={(e) => setF({ ...f, audienceGroupId: e.target.value })}><option value="">Not set</option>{w.audienceGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Hours planned"><input type="number" min="0" step="0.25" value={f.effortPlannedHours} onChange={(e) => setF({ ...f, effortPlannedHours: e.target.value })} /></Field>
      </div>
      <div className={css.row}><button className={css.main} disabled={busy}>Save</button><button type="button" className={css.link} onClick={onDone}>Cancel</button></div>
    </form>
  );
}

/** Copy the words, open the channel, then say it went out. Concord never posts it. */
function Post({ c, p, act, busy }: { c: Campaign; p: Piece } & Pick<RoomProps, 'act' | 'busy'>) {
  const [url, setUrl] = useState('');
  const [date, setDate] = useState(today());
  const write = composer(p);
  const out = (e: FormEvent) => { e.preventDefault(); void act(async () => { await run('board-piece-out', { campaignId: c.id, pieceId: p.id, date, url }); return `${p.channelName} is marked as out.`; }); };
  if (p.out) return <div className={css.row}><span className={css.note}>Out {day(p.out.date)}.</span>{p.out.url && <a className={css.link} href={p.out.url} target="_blank" rel="noreferrer">See it</a>}<button type="button" className={css.link} disabled={busy} onClick={() => void act(async () => { await run('board-piece-out', { campaignId: c.id, pieceId: p.id, undo: true }); return 'Marked as not out.'; })}>It is not out yet</button></div>;
  return (
    <>
      <div className={css.row}>
        <button type="button" className={css.btn} onClick={() => void act(async () => { await navigator.clipboard.writeText(postText(p)); return 'Words copied.'; })}>Copy words</button>
        {write && <a className={css.btn} href={write} target="_blank" rel="noreferrer">Open {p.channelName}</a>}
        {p.picture && <a className={css.link} href={p.picture.url} download={p.picture.name}>Save picture</a>}
      </div>
      <form className={css.outForm} onSubmit={out}>
        <Field label="Went out on"><input type="date" required max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Where it is (optional)"><input type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <button className={css.btn} disabled={busy}>Mark as out</button>
      </form>
    </>
  );
}

export default function CampaignSheet({ c, w, act, busy, go }: RoomProps & { c: Campaign }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [first, setFirst] = useState({ date: '', time: '10:00' });
  const move = (to: string, said: string, more = {}) => act(async () => { await run('board-stage-move', { id: c.id, to, today: today(), tz: zone(), ...more }); return said; });
  const undated = c.pieces.filter((p) => !p.date && !p.out).length;
  const cleared = ['approved', 'scheduled', 'run_recorded'].includes(c.stage);
  return (
    <section className={css.sheet} aria-label={c.name}>
      <WorkThread on={`marketing.campaign:${c.id}`} within="marketing" stamp={`${c.stage}${c.pieces.length}`} />
      <button type="button" className={css.back} onClick={() => go('campaigns')}>All campaigns</button>
      <header><div className={css.split}><Inks w={w} stage={c.stage} /><b>{c.stageLabel}</b></div>
        {editing === 'plan' ? <Plan w={w} c={c} act={act} busy={busy} onDone={() => setEditing(null)} /> : <><h2>{c.name}</h2><p>{c.goal}</p>
          <p className={css.facts}><span>{c.audienceName ? `For ${c.audienceName}, ${many(c.audienceCount || 0, 'person', 'people')}` : 'No audience set'}</span>{(c.effortPlannedHours != null || c.effortRecordedHours > 0) && <span>{c.effortPlannedHours != null ? `${c.effortRecordedHours} of ${c.effortPlannedHours} hours used` : `${many(c.effortRecordedHours, 'hour')} used`}</span>}{c.source && <span>From {c.source}</span>}</p>
          <button type="button" className={css.link} onClick={() => setEditing('plan')}>Change details</button></>}
      </header>
      <div className={css.next}>
        {c.stage === 'draft' && (c.pieces.length ? <><p>Finished writing? Read it all through once before it goes out.</p><button type="button" className={css.main} disabled={busy} onClick={() => void move('in_review', 'In review. Read it, then approve it.')}>Ready to read</button></> : <p>Add the first piece: a post, an email, a poster.</p>)}
        {c.stage === 'in_review' && <><p>Read every piece below. Approving means these exact words are right.</p><div className={css.row}><button type="button" className={css.main} disabled={busy} onClick={() => void act(async () => { await run('board-approve', { id: c.id }); return 'Approved.'; })}>Approve these words</button><button type="button" className={css.link} disabled={busy} onClick={() => void move('draft', 'Back in draft.')}>Back to draft</button></div></>}
        {c.stage === 'approved' && <><p>Approved. Put it in your Calendar, or post it now and mark it as out.</p>
          <form className={css.outForm} onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await run<{ campaign: Campaign }>('board-stage-move', { id: c.id, to: 'scheduled', today: today(), tz: zone(), ...(undated ? { scheduleDate: first.date, scheduleTime: first.time } : {}) }); return r.campaign.schedule?.state === 'calendar_confirmed' ? 'Scheduled, and in your Calendar.' : 'Scheduled here. Calendar did not take it, so it is not in there.'; }); }}>
            {undated > 0 && <><Field label={undated === c.pieces.length ? 'Date' : `Date for ${many(undated, 'piece')} without one`}><input type="date" required min={today()} value={first.date} onChange={(e) => setFirst({ ...first, date: e.target.value })} /></Field><Field label="Time"><input type="time" value={first.time} onChange={(e) => setFirst({ ...first, time: e.target.value })} /></Field></>}
            <button className={css.main} disabled={busy}>Schedule</button>
          </form></>}
        {c.stage === 'scheduled' && <><p>{c.schedule?.label} When you have posted a piece, mark it as out.</p><button type="button" className={css.link} disabled={busy} onClick={() => void move('approved', 'Taken off the schedule.')}>Take off the schedule</button></>}
        {c.stage === 'run_recorded' && <><p>It is out. {c.results.length ? `${many(c.results.length, 'set', 'sets')} of results recorded.` : 'Write down what came back when you can see it.'}</p><button type="button" className={css.main} onClick={() => go('results', c.id)}>Record results</button></>}
      </div>
      <ul className={css.proofs}>
        {c.pieces.map((p) => <li key={p.id}>{editing === p.id ? <PieceWriter w={w} campaign={c} piece={p} act={act} busy={busy} onDone={() => setEditing(null)} /> : <>
          <Proof p={p} />
          {cleared && <Post c={c} p={p} act={act} busy={busy} />}
          {!p.out && <div className={css.row}><button type="button" className={css.link} aria-label={`Change the ${p.channelName} piece`} onClick={() => setEditing(p.id)}>Change</button><Remove what={`the ${p.channelName} piece`} busy={busy} onYes={() => void act(async () => { await run('board-piece-delete', { campaignId: c.id, pieceId: p.id }); return 'Piece removed.'; })} />{p.inCalendar && <span className={css.note}>In your Calendar, {day(p.date)}{p.time && ` at ${clock(p.time)}`}</span>}</div>}
        </>}</li>)}
      </ul>
      {editing === 'new' ? <PieceWriter w={w} campaign={c} act={act} busy={busy} onDone={() => setEditing(null)} /> : c.stage !== 'run_recorded' && <button type="button" className={css.add} onClick={() => setEditing('new')}>Add a piece</button>}
      <footer><Remove what={c.name} label="Delete" busy={busy} onYes={() => { void act(async () => { await run('board-campaign-delete', { id: c.id }); return `${c.name} is deleted.`; }).then((ok) => { if (ok) go('campaigns'); }); }} /></footer>
    </section>
  );
}

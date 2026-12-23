'use client';
import { useState } from 'react';
import { ask, day, plural, stars, type Review } from './data';
import type { HallState } from './useHall';
import s from './hall.module.css';

function One({ r, hall, about }: { r: Review; hall: HallState; about: string }) {
  const [text, setText] = useState(r.sellerReply ?? '');
  const [open, setOpen] = useState(false);
  return (
    <li className={s.review}><p><span className={s.stars} aria-label={`${r.rating} of 5`}>{stars(r.rating)}</span> <b>{r.reviewerName}</b> <span className={s.hint}>on {about}, {day(r.createdAt)}</span></p>
      {r.title && <h3>{r.title}</h3>}{r.body && <p className={s.prose}>{r.body}</p>}
      {r.sellerReply && !open && <p className={s.reply}><b>You replied:</b> {r.sellerReply}</p>}
      {open ? <form className={s.form} onSubmit={(e) => { e.preventDefault(); void hall.act(async () => { await ask('reviews-reply', { id: r.id, reply: text }); return 'Your reply is up, where everyone can read it.'; }).then((ok) => { if (ok) setOpen(false); }); }}><label>Your reply<textarea rows={3} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} required /></label><div className={s.row}><button className={s.go} disabled={hall.busy || !text.trim()}>Post reply</button><button type="button" className={s.link} onClick={() => setOpen(false)}>Cancel</button></div></form>
        : <button type="button" className={s.link} onClick={() => setOpen(true)}>{r.sellerReply ? 'Change your reply' : 'Reply'}</button>}
    </li>
  );
}

export function ReviewsRoom({ hall }: { hall: HallState }) {
  const [only, setOnly] = useState<number | 'none' | null>(null);
  const { reviews, reviewAvg, reviewDist } = hall;
  const name = (r: Review) => (r.targetType === 'shop' ? 'your shop' : hall.listings.find((l) => l.id === r.targetId)?.title ?? 'a listing you deleted');
  const list = reviews.filter((r) => only === null || (only === 'none' ? !r.sellerReply : Math.round(r.rating) === only));
  const waiting = reviews.filter((r) => !r.sellerReply).length;
  return (
    <div className={s.reviews}>
      <aside className={s.score}><h2>What people said</h2>
        {reviewAvg !== null ? <><p className={s.avg}><b>{reviewAvg}</b> of 5 <span className={s.hint}>from {plural(reviews.length, 'review')}</span></p>
          <ul className={s.bars}>{[5, 4, 3, 2, 1].map((n) => <li key={n}><button type="button" aria-pressed={only === n} aria-label={`${plural(n, 'star')}: ${plural(reviewDist[n] ?? 0, 'review')}`} onClick={() => setOnly(only === n ? null : n)}><span>{n} ★</span><i><i style={{ width: `${((reviewDist[n] ?? 0) / reviews.length) * 100}%` }} /></i><span>{reviewDist[n] ?? 0}</span></button></li>)}</ul></> : null}
        {waiting > 0 && <button type="button" className={s.quiet} aria-pressed={only === 'none'} onClick={() => setOnly(only === 'none' ? null : 'none')}>{only === 'none' ? 'Show all' : `${waiting} without a reply`}</button>}
        <p className={s.hint}>Only someone who received something from your shop can review it, and you cannot review your own.</p></aside>
      <div className={s.desk}>{list.length ? <ul>{list.map((r) => <One key={r.id} r={r} hall={hall} about={name(r)} />)}</ul> : <div className={s.wait}><b>{reviews.length ? 'None like that' : 'No reviews yet'}</b><p>{reviews.length ? 'Show all to see the rest.' : 'When someone receives something from you, they can say how it was.'}</p></div>}</div>
    </div>
  );
}

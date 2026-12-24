'use client';

/** Every piece pinned up as it will read, whichever campaign it belongs to. */
import { useState } from 'react';
import { Proof, many, piecesOf, type RoomProps } from './kit';
import css from './board.module.css';

export default function ContentRoom({ w, go }: RoomProps) {
  const [channel, setChannel] = useState('');
  const [state, setState] = useState('');
  const [find, setFind] = useState('');
  const all = piecesOf(w);
  if (!all.length) return <div className={css.first}><section className={css.card}><p className={css.lead}>Nothing is written yet. Open a campaign and add its first piece.</p><div className={css.pad}><button type="button" className={css.main} onClick={() => go('campaigns')}>Go to campaigns</button></div></section></div>;
  const words = find.trim().toLowerCase();
  const seen = all.filter((p) => (!channel || p.channel === channel) && (!state || (state === 'out' ? p.out : !p.out && (state === 'ok') === p.approved)) && (!words || `${p.title} ${p.body} ${p.campaignName}`.toLowerCase().includes(words)))
    .sort((a, b) => String(b.out?.date || b.date || '9999').localeCompare(String(a.out?.date || a.date || '9999')));
  return (
    <div className={css.stack}>
      <div className={css.tools}>
        <input type="search" aria-label="Find words" placeholder="Find words" value={find} onChange={(e) => setFind(e.target.value)} />
        <select aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="">Every channel</option>{w.channels.filter((c) => all.some((p) => p.channel === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select aria-label="Which pieces" value={state} onChange={(e) => setState(e.target.value)}><option value="">All pieces</option><option value="todo">Not approved yet</option><option value="ok">Approved, not out</option><option value="out">Out</option></select>
        <span className={css.note}>{seen.length === all.length ? many(all.length, 'piece') : `${seen.length} of ${many(all.length, 'piece')}`}</span>
      </div>
      {seen.length ? <ul className={css.pinned}>{seen.map((p) => <li key={p.id}><button type="button" aria-label={`Open ${p.campaignName}: ${p.channelName}, ${p.title || p.body.slice(0, 40)}`} onClick={() => go('campaigns', p.campaignId)}><Proof p={p} small /><span className={css.under}><b>{p.campaignName}</b><span>{p.out ? 'Out' : p.approved ? 'Approved' : 'Not approved yet'}</span></span></button></li>)}</ul> : <p className={css.said} role="status">No pieces match.</p>}
    </div>
  );
}

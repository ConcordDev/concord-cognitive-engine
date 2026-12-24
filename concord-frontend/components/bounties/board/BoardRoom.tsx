'use client';

/** The board itself: what is open, what is being done and what is waiting for an answer. */
import { useMemo, useState, type CSSProperties } from 'react';
import { Card, Choose, Panel, many, type Commission, type RoomProps } from './kit';
import css from './board.module.css';

const COLUMNS: [Commission['status'], string, string][] = [['open', 'Open', 'Nothing open here yet.'], ['claimed', 'Claimed', 'Nobody is working on one yet.'], ['in_review', 'In review', 'Nothing handed in yet.']];
export default function BoardRoom({ w, open, at, go }: RoomProps) {
  const [kind, setKind] = useState('');
  const [level, setLevel] = useState('');
  const [size, setSize] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('new');
  const up = useMemo(() => w.commissions.filter((c) => ['open', 'claimed', 'in_review'].includes(c.status)), [w.commissions]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = up.filter((c) => (!level || c.level === level) && (!size || c.size === size) && words.every((x) => `${c.title} ${c.brief} ${c.kindName} ${c.poster}`.toLowerCase().includes(x)));
  const shown = rows.filter((c) => !kind || c.kind === kind).sort((a, b) => (sort === 'due' ? (a.due || '9999').localeCompare(b.due || '9999') : b.createdAt.localeCompare(a.createdAt)));
  const narrowed = Boolean(kind || level || size || q);
  return (
    <div className={css.stack}>
      <div className={css.sieve}>
        <div role="group" aria-label="Kind of work" className={css.kinds}>
          <button type="button" aria-pressed={!kind} onClick={() => setKind('')}>All <small>{rows.length}</small></button>
          {Object.entries(w.kinds).map(([id, name]) => { const n = rows.filter((c) => c.kind === id).length; return n || id === kind ? <button key={id} type="button" data-kind={id} aria-pressed={kind === id} onClick={() => setKind(kind === id ? '' : id)}>{name} <small>{n}</small></button> : null; })}
        </div>
        <div className={css.row}>
          <input type="search" aria-label="Search the board" placeholder="Search the board" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className={css.quiet}><span className={css.sr}>Experience</span><Choose options={w.levels} value={level} onChange={setLevel} blank="Any experience" /></label>
          <label className={css.quiet}><span className={css.sr}>How long it takes</span><Choose options={w.sizes} value={size} onChange={setSize} blank="Any length" /></label>
          <label className={css.quiet}><span className={css.sr}>Order</span><Choose options={{ new: 'Newest first', due: 'Due soonest' }} value={sort} onChange={setSort} /></label>
        </div>
      </div>
      {!up.length ? (
        <Panel title="The board is clear"><div className={css.blank}><p>Nobody has pinned anything up yet. Ask for a hand with a design, a translation, a bug, a song or an afternoon of work.</p><button type="button" className={css.main} onClick={() => go('post')}>Post a commission</button></div></Panel>
      ) : (
        <div className={css.columns} data-beside={Boolean(at) || undefined} style={{ '--cols': COLUMNS.map(([id], i) => (shown.some((c) => c.status === id) ? `minmax(0, ${i ? 1 : 2}fr)` : 'minmax(0, 11.5rem)')).join(' ') } as CSSProperties}>
          {COLUMNS.map(([id, name, none]) => { const list = shown.filter((c) => c.status === id); return (
            <section key={id} aria-label={name} data-column={id}><h2>{name} <small>{list.length}</small></h2>{list.length ? <ul>{list.map((c) => <Card key={c.id} c={c} on={c.id === at} onOpen={() => open(c.id === at ? null : c.id)} />)}</ul> : <p className={css.none}>{narrowed ? 'Nothing matches.' : none}</p>}</section>
          ); })}
        </div>
      )}
      {narrowed && shown.length < up.length && <p className={css.note}>Showing {shown.length} of {many(up.length, 'commission')}. <button type="button" className={css.link} onClick={() => { setKind(''); setLevel(''); setSize(''); setQ(''); }}>Show everything</button></p>}
    </div>
  );
}

'use client';

import { Card, Field, many, Remove, Slip, words, type RoomProps } from './kit';
import css from './trunk.module.css';

export default function PackRoom({ b, act, busy }: RoomProps) {
  const { items, done, total } = b.pack, t = { tripId: b.trip.id }, groups = [...new Set(items.map((i) => i.who || (i.category !== 'general' ? words(i.category) : 'For the trip')))], views = b.role === 'viewer';
  return (
    <div className={css.split}>
      <Card title={total ? (done === total ? 'Everything is packed' : `${many(total - done, 'thing')} left to pack`) : 'Nothing on the list yet'} aside={total > 0 && <span>{done} of {total}</span>}>
        {total > 0 && <div className={css.belt} role="progressbar" aria-label="Packed" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ width: `${(done / total) * 100}%` }} /></div>}
        {groups.map((g) => <div key={g}>{groups.length > 1 && <h3>{g}</h3>}<ul className={css.list}>{items.filter((i) => (i.who || (i.category !== 'general' ? words(i.category) : 'For the trip')) === g).map((i) => (
          <li key={i.id}><label className={css.tick}><input type="checkbox" checked={i.done} disabled={busy || views} onChange={(e) => void act('trunk-pack-toggle', { ...t, id: i.id, done: e.target.checked })} /><span data-done={i.done || undefined}>{i.item}</span></label>{!views && <Remove what={i.item} busy={busy} onYes={() => void act('trunk-pack-delete', { ...t, id: i.id })} />}</li>
        ))}</ul></div>)}
        {!views && <Slip label="Add something to pack" onSave={(f) => act('trunk-pack-add', { ...t, items: String(f.get('items')).split(/[,\n]/), who: f.get('who') })}>
          <Field label="Add, with commas between" wide><input name="items" required placeholder="Charger, sun hat, book" /></Field>
          {b.people.length > 1 && <Field label="Whose is it"><select name="who"><option value="">Everyone’s</option>{b.people.map((n) => <option key={n}>{n}</option>)}</select></Field>}<button className={css.go} disabled={busy}>Add</button>
        </Slip>}
      </Card>
      {b.ideas.length > 0 && !views && <Card title="For this trip" aside={b.ideas.length > 1 && <button type="button" className={css.quiet} disabled={busy} onClick={() => void act('trunk-pack-add', { ...t, items: b.ideas.map((i) => i.item) }, 'All of them are on the list.')}>Add them all</button>}>
        <ul className={css.ideas}>{b.ideas.map((i) => <li key={i.item}><button type="button" disabled={busy} aria-label={`Add ${i.item}`} onClick={() => void act('trunk-pack-add', { ...t, items: [i.item] })}><b>{i.item}</b><span>{i.why}</span></button></li>)}</ul>
      </Card>}
    </div>
  );
}

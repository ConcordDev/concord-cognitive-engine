'use client';

/** Clients, programs and classes written down on the old Fitness screens. Shown only to someone who has some, so nothing is lost. */
import { useLensData } from '@/lib/hooks/use-lens-data';
import { Card, download, Fold, many, Remove } from './kit';
import css from './platform.module.css';

export default function OldCoach() {
  const { items, remove } = useLensData<Record<string, unknown>>('fitness', 'artifact', { noSeed: true }); if (!items?.length) return null;
  return <Card title="From the old Coach screens"><p>{many(items.length, 'record')} you wrote before groups had codes. They stay until you delete them.</p><div className={css.row}><button type="button" className={css.quiet} onClick={() => download('coach-records.json', JSON.stringify(items.map((x) => ({ title: x.title, ...x.data })), null, 1), 'application/json')}>Download them all</button></div>
    <Fold title="See them"><ul className={css.pairs}>{items.map((x) => <li key={x.id}><span><b>{x.title}</b><small>{Object.entries(x.data || {}).filter(([, v]) => (typeof v === 'string' && v) || typeof v === 'number').slice(0, 6).map(([k, v]) => `${k}: ${v}`).join(', ')}</small></span><Remove what={x.title} busy={false} onYes={() => void remove(x.id)} /></li>)}</ul></Fold></Card>;
}

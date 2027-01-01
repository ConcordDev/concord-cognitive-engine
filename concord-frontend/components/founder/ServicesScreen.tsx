'use client';
import type { Services } from '@/lib/founder/types';
import { num, shortDay, usd } from '@/lib/founder/words';
import { useScreen, Waiting, type ScreenProps } from './screen';

const STAGES: [Services['jobs'][number]['stage'], string][] = [['unpaid', 'Waiting to be paid'], ['sold', 'Sold, not started'], ['working', 'Being worked on'], ['delivered', 'Delivered']];

export function ServicesScreen({ round }: ScreenProps) {
  const loaded = useScreen<Services>('/services', round);
  const s = loaded.data;
  return (
    <div className="fd-page">
      <h1>Services</h1>
      <Waiting loaded={loaded} what="your services" />
      {s && (
        <>
          <section>
            <h2>What sold</h2>
            {!s.sold.length ? <p className="fd-mute">Nothing sold through a checkout link yet.</p> : (
              <div className="fd-scroll"><table className="fd-table">
                <thead><tr><th scope="col">Service</th><th scope="col" className="fd-n">Last 30 days</th><th scope="col" className="fd-n">All time</th><th scope="col" className="fd-n">Sold</th></tr></thead>
                <tbody>{s.sold.map((r) => <tr key={r.name}><td>{r.name}</td><td className="fd-n">{usd(r.month_cents)}</td><td className="fd-n">{usd(r.cents)}</td><td className="fd-n">{num(r.count)}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>
          {STAGES.map(([stage, name]) => {
            const jobs = s.jobs.filter((j) => j.stage === stage);
            return jobs.length > 0 && (
              <section key={stage}>
                <h2>{name}</h2>
                <ul className="fd-list">{jobs.map((j) => <li key={`${j.kind}${j.id}`} className="fd-line"><div><b>{j.client}</b> <span className="fd-mute">{j.kind === 'audit' ? 'Security audit' : 'Agent'}{j.operator ? `, sold by ${j.operator}` : ''}</span><p className="fd-mute">{j.next}</p></div><span className="fd-mute fd-num">{j.cents ? usd(j.cents) : ''}{j.due ? ` Due ${shortDay(j.due)}` : ''}</span></li>)}</ul>
              </section>
            );
          })}
          {!s.jobs.length && <p className="fd-mute">No jobs yet.</p>}
        </>
      )}
    </div>
  );
}

'use client';
import type { Users } from '@/lib/founder/types';
import { ago, many, num, when } from '@/lib/founder/words';
import { Bars } from './Bars';
import { useScreen, Waiting, type ScreenProps } from './screen';

export function PeopleScreen({ now, round }: ScreenProps) {
  const loaded = useScreen<{ users: Users }>('/users', round);
  const u = loaded.data?.users;
  return (
    <div className="fd-page">
      <h1>People</h1>
      <Waiting loaded={loaded} what="sign-ups" />
      {u && (
        <>
          <div>
            <div className="fd-figures fd-num">
              <div><strong>{num(u.today)}</strong><span>joined today</span></div>
              <div><strong>{num(u.week)}</strong><span>last 7 days</span></div>
              <div><strong>{num(u.all)}</strong><span>in all</span></div>
              <div><strong>{num(u.returning)}</strong><span>came back another day</span></div>
              {u.open_now !== null && <div><strong>{num(u.open_now)}</strong><span>here now</span></div>}
            </div>
            <p className="fd-mute" style={{ marginTop: 14 }}>Real people only. AI agents, closed accounts{u.tests ? ` and ${many(u.tests, 'test account')}` : ' and test accounts'} are left out.</p>
          </div>
          <div className="fd-split">
            <section>
              <h2>Newest</h2>
              {!u.newest.length && <p className="fd-mute">Nobody has joined yet.</p>}
              <ul className="fd-list">{u.newest.map((p) => <li key={`${p.name}${p.joined}`} className="fd-line"><b>{p.name}</b><span className="fd-mute">Joined {when(p.joined, now || p.joined)}{p.last && p.last - p.joined > 3600 ? `, last here ${ago(p.last, now || p.last)}` : ''}</span></li>)}</ul>
            </section>
            <section><h2>Sign-ups, last 30 days</h2><Bars days={u.days.map((d) => ({ day: d.day, value: d.count }))} say={(v) => many(v, 'sign-up')} label="Sign-ups" height={150} table /></section>
          </div>
        </>
      )}
    </div>
  );
}

'use client';
import type { Loaded } from '@/lib/founder/api';
import { arcsOf } from '@/lib/founder/ring';
import type { Need, Screen, Today, Todo } from '@/lib/founder/types';
import { ago, num, shortDay, usd, when } from '@/lib/founder/words';
import { Bars } from './Bars';
import { Ring } from './Ring';
import { TodoList } from './TodoList';

const whenOf = (n: Need, now: number) => (n.due ? `Answer by ${shortDay(n.due)}` : n.since ? ago(n.since, now) : '');

export function TodayScreen({ today, list, now, open }: { today: Today; list: Loaded<{ todos: Todo[] }>; now: number; open: (screen: Screen, focus?: string | null) => void }) {
  const { money, needs } = today;
  return (
    <div className="fd-today">
      <div className="fd-side">
        <section>
          <h2>Needs you</h2>
          {!needs.length && <p className="fd-mute">Nothing right now.</p>}
          <ul className="fd-need">
            {needs.map((n) => (
              <li key={`${n.text}${n.focus}`} className={n.level === 'urgent' ? 'fd-urgent' : ''}>
                <b>{n.text}</b><span>{whenOf(n, now)}</span>
                <button type="button" className={`fd-btn ${n.level === 'urgent' ? 'fd-go' : ''}`} onClick={() => open(n.screen, n.focus)}>{n.button}</button>
              </li>
            ))}
          </ul>
        </section>
        <TodoList todos={list.data?.todos ?? null} error={list.error} reload={list.reload} />
      </div>

      <Ring clients={today.clients} needs={needs} now={now} onOpen={(id) => open('clients', id)} />

      <div className="fd-side">
        {today.clients.length > 0 && (
          <section className="fd-clients">
            <h2>Clients</h2>
            <ul>{arcsOf(today.clients, now).map((a) => <li key={a.key} className={`fd-tone-${a.tone}`}><button type="button" onClick={() => open('clients', a.client?.id)}><i style={{ '--p': a.fill * 100 } as React.CSSProperties} /><b>{a.name}</b><span>{a.line}</span></button></li>)}</ul>
          </section>
        )}
        <section>
          <h2>Money{money.state === 'on' && money.test ? ' (Stripe test mode)' : ''}</h2>
          {money.state === 'on' ? (
            <>
              <div className="fd-big fd-num">{usd(money.today.in, money.currency)}</div>
              <p className="fd-mute" style={{ margin: '4px 0 16px' }}>in today</p>
              <Bars days={money.days.map((d) => ({ day: d.day, value: d.in }))} say={(v) => usd(v, money.currency)} label="Money in, last 30 days" />
              <dl className="fd-pairs fd-num" style={{ marginTop: 16 }}>
                <dt>Last 7 days</dt><dd>{usd(money.week.in, money.currency)}</dd>
                <dt>Last 30 days</dt><dd>{usd(money.month.in, money.currency)}</dd>
                <dt>Ready for your bank</dt><dd>{usd(money.available, money.currency)}</dd>
              </dl>
            </>
          ) : <p className="fd-mute">{money.state === 'off' ? "Stripe isn't connected on the server, so there are no numbers to show." : "Stripe isn't answering, so there are no numbers to show right now."}</p>}
        </section>
        <section>
          <h2>People and machines</h2>
          <dl className="fd-pairs fd-num">
            <dt>Joined today</dt><dd>{num(today.users.today)}</dd>
            {today.users.open_now !== null && <><dt>Here now</dt><dd>{num(today.users.open_now)}</dd></>}
            <dt>Last backup</dt><dd className={today.system.backup?.healthy ? '' : 'fd-hot'}>{today.system.backup?.last ? when(today.system.backup.last, now) : 'None'}</dd>
            <dt>Errors, last day</dt><dd>{today.system.errors ? num(today.system.errors) : 'None'}</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}

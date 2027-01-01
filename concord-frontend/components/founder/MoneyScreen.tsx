'use client';
import { useState } from 'react';
import type { MoneyOn, NoMoney, Payment, Sum } from '@/lib/founder/types';
import { zone } from '@/lib/founder/api';
import { ago, shortDay, usd, when } from '@/lib/founder/words';
import { Bars } from './Bars';
import { useScreen, Waiting, type ScreenProps } from './screen';

const ROWS: [keyof Sum, string][] = [['in', 'Came in'], ['refunded', 'Refunded'], ['disputed', 'Disputed'], ['fees', 'Stripe’s fees'], ['sent', 'Sent to operators and sellers'], ['other', 'Other'], ['kept', 'What you keep']];
const STATUS: Record<string, string> = { paid: 'Paid', refunded: 'Refunded', disputed: 'Disputed', failed: 'Didn’t go through', held: 'On hold', pending: 'Still going through' };

export function MoneyScreen({ ask, now, round, busy }: ScreenProps) {
  const loaded = useScreen<{ money: NoMoney | MoneyOn }>('/money', round);
  const money = loaded.data?.money;
  return (
    <div className="fd-page">
      <h1>Money</h1>
      <Waiting loaded={loaded} what="your money" />
      {money && money.state !== 'on' && <p>{money.state === 'off' ? "Stripe isn't connected on the server, so there are no numbers to show." : "Stripe isn't answering. I won't guess, so there are no numbers until it does."}</p>}
      {money?.state === 'on' && <On money={money} now={now} ask={ask} busy={busy} />}
    </div>
  );
}

function On({ money, now, ask, busy }: { money: MoneyOn; now: number } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const say = (c: number) => usd(c, money.currency);
  const cols: [string, Sum][] = [['Today', money.today], ['Last 7 days', money.week], ['Last 30 days', money.month]];
  return (
    <>
      <div>
        <div className="fd-figures fd-num">
          <div><strong>{say(money.today.in)}</strong><span>in today</span></div>
          <div><strong>{say(money.balance.available)}</strong><span>ready for your bank</span></div>
          <div><strong>{say(money.balance.pending)}</strong><span>on its way in</span></div>
        </div>
        <p className="fd-mute" style={{ marginTop: 14 }}>
          Straight from Stripe, checked {ago(money.checked_at, now || money.checked_at)}.
          {money.test && ' This is Stripe’s test mode, so none of it is real money.'}
          {!money.switched_on && ' New payments are switched off.'}
          {!money.complete && ' There are more payments than I could read, so the totals are low.'}
          {money.other_currencies.length > 0 && ` Payments in ${money.other_currencies.join(', ').toUpperCase()} aren’t counted here.`}
        </p>
      </div>
      {money.disputes.length > 0 && (
        <section>
          <h2>Disputes</h2>
          <ul className="fd-list">
            {money.disputes.map((d) => (
              <li key={d.id} className="fd-here"><div className="fd-line"><div><b>{usd(d.cents, d.currency)}</b> <span className="fd-mute">{d.reason.replace(/_/g, ' ')}</span>{d.answer_by && <p className="fd-hot">Answer by {shortDay(d.answer_by)}, or the money goes back to them.</p>}</div>
                <a className="fd-quiet" href={`https://dashboard.stripe.com/disputes/${encodeURIComponent(d.id)}`} target="_blank" rel="noreferrer">Answer it in Stripe</a></div></li>
            ))}
          </ul>
        </section>
      )}
      <div className="fd-split">
        <section>
          <h2>Where it went</h2>
          <div className="fd-scroll"><table className="fd-table">
            <thead><tr><th scope="col"><span className="sr-only">What</span></th>{cols.map(([n]) => <th key={n} scope="col" className="fd-n">{n}</th>)}</tr></thead>
            <tbody>{ROWS.filter(([k]) => k !== 'other' || cols.some(([, s]) => s.other)).map(([k, name]) => <tr key={k}><td>{name}</td>{cols.map(([n, s]) => <td key={n} className="fd-n">{say(s[k])}</td>)}</tr>)}</tbody>
          </table></div>
        </section>
        <section><h2>Money in, last 30 days</h2><Bars days={money.days.map((d) => ({ day: d.day, value: d.in }))} say={say} label="Money in" height={150} table /></section>
      </div>
      <section>
        <h2>Payments</h2>
        {money.failed.count > 0 && <p className="fd-mute" style={{ marginBottom: 12 }}>{money.failed.count} worth {say(money.failed.cents)} didn’t go through in the last 30 days.</p>}
        {!money.payments.length && <p className="fd-mute">No payments yet.</p>}
        <ul className="fd-list">{money.payments.map((p) => <PaymentRow key={p.id} p={p} now={now} ask={ask} busy={busy} />)}</ul>
      </section>
      <section>
        <h2>Sent to your bank</h2>
        {!money.payouts.length && <p className="fd-mute">Nothing yet.</p>}
        <ul className="fd-list">{money.payouts.map((p) => <li key={p.id} className="fd-line"><span>{shortDay(p.created)} {p.status === 'failed' ? <span className="fd-bad">Failed. {p.why}</span> : <span className="fd-mute">{p.status === 'paid' ? 'Arrived' : p.arrives ? `Arrives ${shortDay(p.arrives)}` : 'On its way'}</span>}</span><b className="fd-num">{usd(p.cents, p.currency)}</b></li>)}</ul>
      </section>
    </>
  );
}

function PaymentRow({ p, now, ask, busy }: { p: Payment; now: number } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const [open, setOpen] = useState(false);
  const left = p.cents - p.refunded;
  const [amount, setAmount] = useState((left / 100).toFixed(2));
  const cents = /^\s*\$?\d+(?:\.\d{1,2})?\s*$/.test(amount) ? Math.round(Number(amount.replace(/[$\s]/g, '')) * 100) : NaN;
  return (
    <li>
      <div className="fd-line fd-tight">
        <div><b>{p.who}</b> <span className="fd-mute">{p.what}</span><p className={p.status === 'failed' || p.status === 'disputed' ? 'fd-bad' : 'fd-mute'}>{when(p.created, now || p.created)}. {STATUS[p.status] ?? p.status}{p.refunded > 0 && p.status === 'paid' ? `, ${usd(p.refunded, p.currency)} given back` : ''}{p.why ? `: ${p.why}` : ''}</p></div>
        <div><b className="fd-num">{usd(p.cents, p.currency)}</b>{p.status === 'paid' && left > 0 && <p><button type="button" className="fd-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Refund</button></p>}</div>
      </div>
      {open && (
        <form className="fd-row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); if (cents > 0) void ask('refund', { charge: p.id, cents, tz: zone() }); }}>
          <label className="fd-field"><span>How much to give back</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <button type="submit" className="fd-btn" style={{ alignSelf: 'end', minHeight: 44 }} disabled={!(cents > 0) || busy}>Refund {cents > 0 ? usd(cents, p.currency) : ''}</button>
        </form>
      )}
    </li>
  );
}

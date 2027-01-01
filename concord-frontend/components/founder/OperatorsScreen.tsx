'use client';
import { useState } from 'react';
import type { Operator } from '@/lib/founder/types';
import { ago, many, num, usd } from '@/lib/founder/words';
import { useScreen, Waiting, type ScreenProps } from './screen';

export function OperatorsScreen({ ask, now, round, busy }: ScreenProps) {
  const loaded = useScreen<{ switched_on: boolean; operators: Operator[] }>('/operators', round);
  const rows = loaded.data?.operators;
  const owed = rows?.reduce((n, o) => n + o.waiting_cents, 0) ?? 0;
  const [form, setForm] = useState({ operator: '', label: '', username: '' });
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <div className="fd-page">
      <h1>Operators</h1>
      <Waiting loaded={loaded} what="your operators" />
      {rows && (
        <div className="fd-split">
          <section>
            <div className="fd-line" style={{ marginBottom: 16, alignItems: 'center' }}>
              <h2 style={{ margin: 0 }}>{rows.length ? many(rows.length, 'operator') : 'No operators yet'}</h2>
              {owed > 0 && <button type="button" className="fd-btn" disabled={busy || !loaded.data?.switched_on} onClick={() => ask('operators_pay')}>Send the shares you owe</button>}
            </div>
            {owed > 0 && !loaded.data?.switched_on && <p className="fd-mute" style={{ marginBottom: 12 }}>You owe {usd(owed)}. Payments are switched off, so it can’t be sent yet.</p>}
            <ul className="fd-list">{rows.map((o) => <Row key={o.id} o={o} now={now} ask={ask} busy={busy} />)}</ul>
          </section>
          <section>
            <h2>Add an operator</h2>
            <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); void ask('operator_add', form); }}>
              <label className="fd-field"><span>Short name, like kay</span><input required maxLength={64} autoCapitalize="none" spellCheck={false} {...field('operator')} /></label>
              <label className="fd-field"><span>Their full name (optional)</span><input maxLength={120} {...field('label')} /></label>
              <label className="fd-field"><span>Concord username, for their share (optional)</span><input maxLength={80} autoCapitalize="none" spellCheck={false} {...field('username')} /></label>
              <button type="submit" className="fd-btn" style={{ justifySelf: 'start' }} disabled={!form.operator.trim() || busy}>Make their key</button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function Row({ o, now, ask, busy }: { o: Operator; now: number } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  return (
    <li>
      <div className="fd-line"><h3>{o.label || o.id}{o.label && o.label !== o.id && <span className="fd-mute" style={{ fontWeight: 400 }}> {o.id}</span>}</h3><span className={o.access ? 'fd-on' : 'fd-off fd-mute'}>{o.access ? 'Has access' : 'No access'}</span></div>
      <dl className="fd-pairs fd-num" style={{ marginTop: 10, maxWidth: 420 }}>
        <dt>Clients</dt><dd>{num(o.active_clients)} on, {num(o.clients)} in all</dd>
        <dt>Sold</dt><dd>{usd(o.sold_cents)} ({many(o.sales, 'sale')})</dd>
        <dt>Their share</dt><dd>{usd(o.share_cents)}</dd>
        <dt>Already sent</dt><dd>{usd(o.sent_cents)}</dd>
        <dt>Still owed</dt><dd className={o.waiting_cents ? 'fd-hot' : ''}>{usd(o.waiting_cents)}</dd>
      </dl>
      <p className="fd-mute" style={{ marginTop: 8 }}>
        {o.held ? `${o.held} ` : ''}{o.account ? `Paid to @${o.account.username}. ` : o.held ? '' : 'No account to pay yet. '}{o.last_used ? `Last used their key ${ago(o.last_used, now || o.last_used)}.` : 'They haven’t used their key yet.'}
      </p>
      <div className="fd-row" style={{ marginTop: 10 }}>
        <button type="button" className="fd-btn" aria-expanded={open} onClick={() => setOpen(!open)}>Choose where they’re paid</button>
        {o.access && <button type="button" className="fd-btn" disabled={busy} onClick={() => ask('operator_remove', { operator: o.id })}>Turn off access</button>}
      </div>
      {open && (
        <form className="fd-row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); void ask('operator_account', { operator: o.id, username }); }}>
          <label className="fd-field"><span>Their Concord username</span><input value={username} maxLength={80} autoCapitalize="none" spellCheck={false} onChange={(e) => setUsername(e.target.value)} /></label>
          <button type="submit" className="fd-btn" style={{ alignSelf: 'end', minHeight: 44 }} disabled={!username.trim() || busy}>Use this account</button>
        </form>
      )}
    </li>
  );
}

'use client';
import { useState } from 'react';
import { ask, day, download, GROUPS, inAccount, isDebt, KINDS, money, num, plural, today, type Account } from './data';
import { Pane, send, Sure } from './parts';
import type { Ready } from './useDesk';
import { ImportPane } from './ImportPane';
import { BankLink } from './BankLink';
import s from './desk.module.css';

const since = (a: Account) => (a.provider === 'plaid' ? `From your bank, ${day(a.balanceAsOf)}` : `Typed by you, ${day(a.balanceDay || a.updatedAt || a.linkedAt)}`);

export function AccountForm({ desk, account, done }: { desk: Ready; account?: Account; done: () => void }) {
  const [kind, setKind] = useState(account?.kind ?? 'checking');
  const debt = isDebt(kind);
  return (
    <form className={s.form} onSubmit={send(desk.act, async (v) => {
      const r = await ask<{ account: Account }>(account ? 'accounts-update' : 'accounts-link', { id: account?.id, kind, name: v.name, institution: v.institution, balance: num(v.balance, 'balance'), currency: v.currency, inCredit: debt && v.inCredit === 'on' });
      return `${r.account.name} is on your desk at ${inAccount(r.account, r.account.balance)}.`;
    }, done)}>
      <label>What kind<select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>Name<input name="name" required maxLength={80} defaultValue={account?.name} placeholder={kind === 'property' ? 'House' : 'Everyday account'} /></label>
      <label>{kind === 'property' ? 'Notes (optional)' : 'Bank or company'}<input name="institution" required={kind !== 'property'} maxLength={80} defaultValue={account?.institution} /></label>
      <div className={s.pair}>
        <label>{debt ? 'You owe' : 'Balance'}<input name="balance" required inputMode="decimal" defaultValue={account ? (debt ? Math.abs(account.balance) : account.balance) : ''} /></label>
        <label className={s.short}>Currency<input name="currency" maxLength={3} pattern="[A-Za-z]{3}" title="Three letters, like USD" defaultValue={account?.currency || 'USD'} /></label>
      </div>
      {debt && <label className={s.check}><input type="checkbox" name="inCredit" defaultChecked={account?.inCredit} /> They owe me: this account is in credit</label>}
      <button type="submit" className={s.go} disabled={desk.busy}>{account ? 'Save account' : 'Add account'}</button>
    </form>
  );
}

export function AccountPane({ desk, account, close }: { desk: Ready; account?: Account; close: () => void }) {
  if (account?.provider === 'plaid') return <Pane title={account.name} close={close}><p>{inAccount(account, account.balance)}, brought in from {account.institution} on {day(account.balanceAsOf)}. Read only.</p>{account.availableBalance != null && <p className={s.hint}>{money(account.availableBalance)} available</p>}{account.creditLimit != null && <p className={s.hint}>{money(account.creditLimit)} limit</p>}<BankLink desk={desk} /></Pane>;
  const moves = account ? desk.books.ledger.transactions.filter((t) => t.accountId === account.id) : [];
  return (
    <Pane title={account ? account.name : 'Add an account'} close={close}>
      <AccountForm key={account?.id ?? 'new'} desk={desk} account={account} done={close} />
      {account ? <>
        <p className={s.hint}>{since(account)}. {moves.length ? desk.books.ledger.count > desk.books.ledger.transactions.length ? 'Its transactions are in Budgets.' : `${plural(moves.length, 'transaction')} on it.` : 'No transactions on it yet.'}</p>
        <Sure ask="Remove this account" busy={desk.busy} onYes={() => void desk.act(async () => { const r = await ask<{ transactionsKept: number }>('accounts-unlink', { id: account.id }); return `${account.name} is gone.${r.transactionsKept ? ` Its ${plural(r.transactionsKept, 'transaction')} stayed, so your envelopes still add up.` : ''}`; }).then((ok) => { if (ok) close(); })}>Remove account</Sure>
      </> : <><p className={s.hint}>No account numbers or passwords: a name and a balance are enough.</p><BankLink desk={desk} /></>}
    </Pane>
  );
}

export function Accounts({ desk }: { desk: Ready }) {
  const { accounts, worth, held, prefs } = desk.books;
  const [open, setOpen] = useState<string | null>(null);
  const chosen = accounts.find((a) => a.id === open);
  if (open === 'import') return <aside className={s.accounts}><ImportPane desk={desk} close={() => setOpen(null)} /></aside>;
  if (open) return <aside className={s.accounts}><AccountPane desk={desk} account={chosen} close={() => setOpen(null)} /></aside>;
  const other = accounts.filter((a) => !GROUPS.some(([, k]) => k.includes(a.kind)));
  const save = async () => {
    const all = await Promise.all((['accounts-list', 'envelopes-list', 'bills-list', 'goals-list', 'holdings-list', 'subscriptions-detect', 'net-worth-history', 'receipt-list'] as const).map(async (n) => [n, await ask(n)] as const));
    download(`finance-${today()}.json`, JSON.stringify({ savedOn: today(), ...Object.fromEntries(all), transactions: desk.books.ledger.transactions }, null, 2), 'application/json');
    return desk.books.ledger.count > 500 ? 'Saved, with your latest 500 transactions. Budgets can save them all, a month at a time.' : 'Saved a copy of everything in Finance.';
  };
  return (
    <aside className={s.accounts} aria-label="Accounts">
      <div className={s.head}><h2>Accounts</h2><button type="button" className={s.quiet} onClick={() => setOpen('new')}>Add account</button></div>
      {[...GROUPS.map(([label, kinds]) => [label, accounts.filter((a) => kinds.includes(a.kind))] as const), ['Other', other] as const].filter(([, list]) => list.length).map(([label, list]) => {
        const total = list.filter((a) => (a.currency || 'USD') === 'USD').reduce((n, a) => n + a.balance, 0);
        return <section key={label}><h3><span>{label}</span><span>{money(total)}</span></h3><ul>{list.map((a) => <li key={a.id}><button type="button" onClick={() => setOpen(a.id)}><span><b>{a.name}</b>{a.institution !== 'Owned' && <span>{a.institution}</span>}<small>{since(a)}</small></span><span className={s.amount} data-owed={a.balance < 0 || undefined}>{inAccount(a, a.balance)}</span></button></li>)}</ul></section>;
      })}
      {!accounts.length && <p>Start with the account you spend from. A name and today’s balance is all it needs.</p>}
      {held.totalValue > 0 && accounts.some((a) => ['investment', 'crypto'].includes(a.kind)) && <label className={s.check}><input type="checkbox" checked={!worth.holdingsCounted} disabled={desk.busy} onChange={(e) => { const inside = e.target.checked; void desk.act(async () => { await ask('preferences-set', { holdingsInAccounts: inside }); return inside ? 'Holdings are treated as part of your investment accounts.' : 'Holdings are now added on top of your accounts.'; }); }} /> My {money(held.totalValue, false)} of holdings is already in these balances{prefs.holdingsInAccounts == null ? ' (assumed)' : ''}</label>}
      {worth.otherCurrencies.length > 0 && <p className={s.hint}>Not in the totals: {worth.otherCurrencies.map((c) => `${c.total.toLocaleString('en-US')} ${c.currency}`).join(', ')}</p>}
      <div className={s.foot}>
        <button type="button" className={s.quiet} onClick={() => setOpen('import')}>Import a statement</button>
        <button type="button" className={s.link} disabled={desk.busy} onClick={() => void desk.act(save)}>Save a copy of my records</button>
      </div>
    </aside>
  );
}

'use client';
import { useCallback, useEffect, useState } from 'react';
import { ask, day, plural } from './data';
import { Sure } from './parts';
import type { Ready } from './useDesk';
import s from './desk.module.css';
import { isAirgapEnabled } from '@/lib/airgap';

interface Item { id: string; institutionName: string; status: string; lastSyncAt?: string; lastError?: string; environment?: string }
interface Status { configured: boolean; missing: string[]; sandbox: boolean; consent: string; items: Item[] }
interface PlaidApi { create: (o: Record<string, unknown>) => { open: () => void } }

function loadPlaid(): Promise<PlaidApi> {
  // Air-gap: Plaid Link is a third-party CDN script + hosted flow; it must
  // never load offline (audit D7).
  if (isAirgapEnabled()) return Promise.reject(new Error('Bank linking is unavailable offline (air-gap mode). Nothing was linked.'));
  const w = window as unknown as { Plaid?: PlaidApi };
  if (w.Plaid) return Promise.resolve(w.Plaid);
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js'; tag.async = true;
    tag.onload = () => (w.Plaid ? resolve(w.Plaid) : reject(new Error('The bank sign-in did not start. Nothing was linked.')));
    tag.onerror = () => { tag.remove(); reject(new Error('The bank sign-in could not load. Nothing was linked.')); };
    document.head.appendChild(tag);
  });
}

/** Read-only bank linking. Quiet when this Concord has not been set up for it. */
export function BankLink({ desk }: { desk: Ready }) {
  const [status, setStatus] = useState<Status | null>(null);
  const look = useCallback(() => (isAirgapEnabled()
    ? Promise.resolve()
    : ask<Status>('plaid-status').then(setStatus, () => undefined)), []);
  useEffect(() => { void look(); }, [look]);
  // Air-gap build: no bank-link surface at all — no status call, no CDN.
  if (isAirgapEnabled()) return null;
  if (!status) return null;
  if (!status.configured) return status.missing.length ? <details className={s.owner}><summary>Turn on bank linking for this server</summary><p>It needs a Plaid account and these settings: {status.missing.join(', ')}. Only people who run Concord see this.</p></details> : null;
  const connect = () => desk.act(async () => {
    const { linkToken } = await ask<{ linkToken: string }>('plaid-link-token'), plaid = await loadPlaid();
    return new Promise<string>((resolve, reject) => plaid.create({
      token: linkToken,
      onSuccess: (publicToken: string, meta: { institution?: { name?: string; institution_id?: string } }) => {
        ask<{ item: Item }>('plaid-exchange', { publicToken, institution: { name: meta?.institution?.name, institutionId: meta?.institution?.institution_id } })
          .then(async ({ item }) => { const r = await ask<{ added: number }>('plaid-sync', { itemId: item.id }); resolve(`${item.institutionName} is linked. ${plural(r.added, 'transaction')} brought in.`); }).catch(reject);
      },
      onExit: (err: unknown) => (err ? reject(new Error('The bank sign-in stopped before it finished. Nothing was linked.')) : resolve('')),
    }).open());
  }).then(look);
  return (
    <section className={s.form}>
      <h3>Bank link</h3>
      <p className={s.hint}>{status.consent}{status.sandbox ? ' Test banks only: nothing here is a real account.' : ''}</p>
      {status.items.map((i) => <div key={i.id} className={s.bank}><b>{i.institutionName}</b><span className={i.lastError ? s.bad : s.hint}>{i.status === 'needs_reauth' ? 'Needs you to sign in again' : i.lastError || (i.lastSyncAt ? `Updated ${day(i.lastSyncAt)}` : 'Not updated yet')}</span>
        <span className={s.row}><button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void desk.act(async () => { const r = await ask<{ added: number; modified: number }>('plaid-sync', { itemId: i.id }); return r.added + r.modified ? `${plural(r.added, 'new transaction')} from ${i.institutionName}.` : `Nothing new from ${i.institutionName}.`; }).then(look)}>Update now</button>
          <Sure ask="Unlink, keep the records" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('plaid-disconnect', { itemId: i.id, deleteImported: false }); return `${i.institutionName} is unlinked. What it brought in is now yours to edit.`; }).then(look)}>Unlink</Sure>
          <Sure ask="Unlink and delete its records" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('plaid-disconnect', { itemId: i.id, deleteImported: true }); return `${i.institutionName} and everything it brought in are gone.`; }).then(look)}>Unlink and delete</Sure></span></div>)}
      <button type="button" className={s.quiet} disabled={desk.busy} onClick={() => void connect()}>Link a bank</button>
      {status.items.length > 0 && <Sure ask="Delete all linked bank data" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('plaid-delete-all-data', { confirm: 'DELETE' }); return 'All linked bank data is deleted.'; }).then(look)}>Delete all linked bank data</Sure>}
    </section>
  );
}

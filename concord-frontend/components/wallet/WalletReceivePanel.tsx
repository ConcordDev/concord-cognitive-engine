'use client';

/** Receive — your page. Human @handle link + QR of the link + optional
 *  amount request. The raw QR token is never shown. */

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { LedgerAvatar } from './LedgerBits';
import { formatCC, receiveLink, type WalletPanelProps } from './wallet-model';
import { useWalletLedgerSummary } from './useWalletQueries';

export function WalletReceivePanel(_props: WalletPanelProps) {
  const { user } = useAuth();
  const { data: summary } = useWalletLedgerSummary();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);

  const username = user?.username || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://concord-os.org';
  const link = useMemo(
    () => (username ? receiveLink(origin, username, amount, note) : ''),
    [origin, username, amount, note],
  );
  const displayLink = link.replace(/^https?:\/\//, '');
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!link) { setQrUrl(null); return; }
    import('qrcode')
      .then((QR) => QR.toDataURL(link, { width: 440, margin: 2 }))
      .then((url) => { if (live) setQrUrl(url); })
      .catch(() => { if (live) setQrUrl(null); });
    return () => { live = false; };
  }, [link]);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <section className="ledger-panel px-5 py-6 sm:px-8" aria-label="Your receive page">
        <p className="ledger-masthead">Receive · Your page</p>
        <div className="mt-5 flex items-center gap-4">
          <LedgerAvatar name={username || '?'} size={56} />
          <div className="min-w-0">
            <p className="ledger-numeral text-2xl truncate">{username ? `@${username}` : 'Sign in to get your page'}</p>
            <p className="text-sm ledger-muted">
              Share to receive tips and payments directly to your ledger.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs ledger-secondary" htmlFor="receive-amount">
              Request amount (optional, CC)
            </label>
            <input
              id="receive-amount"
              className="ledger-input ledger-amount"
              inputMode="decimal"
              placeholder="Open amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs ledger-secondary" htmlFor="receive-note">
              Note (optional)
            </label>
            <input
              id="receive-note"
              className="ledger-input"
              placeholder="What is it for?"
              value={note}
              maxLength={140}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <div className="ledger-rule-top mt-6 pt-4">
          <p className="text-xs ledger-muted">Your link</p>
          <p className="ledger-amount mt-1 break-all text-sm ledger-brass">{displayLink || '—'}</p>
          <button type="button" onClick={copy} disabled={!link} className="ledger-btn-brass mt-4 flex w-full items-center justify-center gap-2 px-4 sm:w-auto sm:min-w-[220px]">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Link copied' : 'Copy link'}
          </button>
          <p className="mt-3 text-xs ledger-muted">
            Anyone with the link lands on Send with you already named. They still review the
            entry before it is written — nothing moves from the link alone.
          </p>
          {summary && summary.onHold > 0 && (
            <p className="mt-2 text-xs ledger-muted ledger-amount">
              {formatCC(summary.onHold)} CC of earnings currently on hold.
            </p>
          )}
        </div>
      </section>

      <section className="ledger-panel px-5 py-6 text-center" aria-label="Receive QR code">
        <p className="ledger-masthead">Show to receive</p>
        {qrUrl ? (
          <div className="mx-auto mt-5 w-fit rounded-xl bg-[#f2e8d5] p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrUrl} alt={`QR code linking to @${username}'s receive page`} width={220} height={220} />
          </div>
        ) : (
          <p className="mt-5 text-sm ledger-muted">Your QR appears once you are signed in.</p>
        )}
        <p className="ledger-amount mt-4 break-all text-xs ledger-muted">{displayLink}</p>
        {amount && Number(amount) > 0 && (
          <p className="ledger-numeral mt-2 text-xl">
            Requesting {formatCC(Number(amount))} <span className="ledger-brass text-sm">CC</span>
          </p>
        )}
      </section>
    </div>
  );
}

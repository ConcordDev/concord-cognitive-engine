'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Coins,
  Info,
  Loader2,
  Send,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ds } from '@/lib/design-system';
import { LedgerAvatar } from './LedgerBits';
import { coinFee, formatCC } from './wallet-model';
import { ECONOMIC_POLICY_MIRROR } from '@/lib/economic-policy';

// Ruled policy (lib/economic-policy.ts mirror of the server registry):
// typed circulation settles at 0%; plain person-to-person transfers are
// disabled at launch and the backend refuses them (p2p_disabled).
const TRANSFER_FEE_RATE = ECONOMIC_POLICY_MIRROR.transferRate;

interface PickedUser { id: string; username: string; displayName: string; avatarUrl?: string | null }

type Step = 'input' | 'confirm' | 'loading' | 'success' | 'error';

export function TransferFlow({
  balance,
  mode = 'inline',
  onClose,
  onSuccess,
}: {
  balance: number;
  mode?: 'inline' | 'modal';
  onClose?: () => void;
  onSuccess: () => void;
}) {
  const [recipientId, setRecipientId] = useState('');
  const [resolved, setResolved] = useState<{ id: string; displayName: string; username?: string; avatarUrl?: string | null } | null>(null);
  const [picked, setPicked] = useState<PickedUser | null>(null);
  const [suggestions, setSuggestions] = useState<PickedUser[]>([]);
  const [note, setNote] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [resolving, setResolving] = useState(false);
  const [amount, setAmount] = useState('');
  const [step, setStep] = useState<Step>('input');
  const [errorMessage, setErrorMessage] = useState('');
  const transferAbortRef = useRef<AbortController | null>(null);
  const resolveSeq = useRef(0);

  useEffect(() => {
    return () => {
      transferAbortRef.current?.abort();
    };
  }, []);

  // Receive-link landing: /lenses/wallet?pay=@handle&amount=&note=
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const pay = q.get('pay');
    if (pay) setRecipientId(pay);
    const amt = q.get('amount');
    if (amt && Number(amt) > 0) setAmount(String(Math.round(Number(amt) * 100) / 100));
    const n = q.get('note');
    if (n) setNote(n.slice(0, 140));
  }, []);

  // Recipient autocomplete — same user search the message lens uses.
  useEffect(() => {
    const q = recipientId.trim().replace(/^@/, '');
    if (picked && (recipientId === `@${picked.username}` || recipientId === picked.id)) {
      setSuggestions([]);
      return;
    }
    if (q.length < 2 || q.includes('@') || /\s/.test(q)) {
      setSuggestions([]);
      return;
    }
    const seq = ++resolveSeq.current;
    const t = setTimeout(async () => {
      try {
        const r = await api.get('/api/social/users/search', { params: { q } });
        if (seq !== resolveSeq.current) return;
        const users = (r.data?.users ?? []) as PickedUser[];
        setSuggestions(Array.isArray(users) ? users.slice(0, 6) : []);
      } catch {
        if (seq === resolveSeq.current) setSuggestions([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [recipientId, picked]);

  // Whole coins or cents: a receive link for 12.75 CC must send 12.75, not 12.
  const parsedAmount = Math.round((parseFloat(amount) || 0) * 100) / 100;
  const fee = coinFee(parsedAmount, TRANSFER_FEE_RATE);
  const netAmount = Math.round((parsedAmount - fee) * 100) / 100;
  const overBalance = parsedAmount > balance;
  const detailsReady = parsedAmount > 0 && !overBalance && recipientId.trim().length > 0;
  const sendLabel = overBalance
    ? `Insufficient balance (${balance.toLocaleString()} CC available)`
    : detailsReady
      ? `Send ${parsedAmount.toLocaleString()} CC`
      : 'Enter transfer details';

  const handleContinue = async () => {
    if (!detailsReady || resolving) return;
    const query = recipientId.trim();
    const seq = ++resolveSeq.current;
    setResolving(true);
    setRecipientError('');
    try {
      const res = await api.get('/api/economy/resolve-recipient', {
        params: { q: query },
      });
      if (seq !== resolveSeq.current) return;
      const data = res.data as {
        ok?: boolean;
        user?: { id?: string; displayName?: string; username?: string; avatarUrl?: string | null };
      };
      const user = data?.user;
      if (!data?.ok || !user?.id || !user.displayName) {
        setRecipientError('Unknown user');
        setResolved(null);
        return;
      }
      setResolved({ id: user.id, displayName: user.displayName, username: user.username || picked?.username, avatarUrl: user.avatarUrl ?? picked?.avatarUrl ?? null });
      setStep('confirm');
    } catch (err: unknown) {
      if (seq !== resolveSeq.current) return;
      const code = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setResolved(null);
      setRecipientError(code === 'unknown_user' ? 'Unknown user' : 'Could not look up that recipient.');
    } finally {
      if (seq === resolveSeq.current) setResolving(false);
    }
  };

  const handleTransfer = async () => {
    if (!detailsReady || !resolved) return;
    transferAbortRef.current?.abort();
    const abortController = new AbortController();
    transferAbortRef.current = abortController;
    setStep('loading');
    try {
      const res = await api.post(
        '/api/economy/transfer',
        { to: resolved.id, amount: parsedAmount, metadata: note.trim() ? { note: note.trim() } : {} },
        { signal: abortController.signal },
      );
      const data = res.data as { ok?: boolean; error?: string };
      if (data.ok) {
        setStep('success');
        onSuccess();
      } else {
        setErrorMessage(data.error === 'p2p_disabled'
          ? 'Direct person-to-person transfers are not available at launch. CC moves through sales, tips for work, bounties and commissions.'
          : data.error?.replace(/_/g, ' ') || 'Transfer failed');
        setStep('error');
      }
    } catch (err: unknown) {
      setErrorMessage(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error?.replace(
          /_/g,
          ' ',
        ) || 'Transfer failed. Please try again.',
      );
      setStep('error');
    }
  };

  const body = (
    <>
      {step === 'input' && (
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[var(--lens-accent)]/20">
              <Send className="w-5 h-5" style={{ color: 'var(--lens-accent)' }} />
            </div>
            <div>
              <h3 className={ds.heading3}>Send CC</h3>
              <p className={ds.textMuted}>Pay another Concord user from your balance</p>
              <p className="text-xs ledger-muted" role="note">
                Direct person-to-person transfers aren&apos;t available at launch — CC moves
                through sales, tips for work, bounties and commissions, fee-free.
              </p>
            </div>
          </div>

          <div>
            <label className={ds.label} htmlFor="wallet-transfer-recipient">Recipient</label>
            <input
              id="wallet-transfer-recipient"
              type="text"
              value={recipientId}
              onChange={(e) => {
                resolveSeq.current += 1;
                setRecipientId(e.target.value);
                setPicked(null);
                setResolved(null);
                setRecipientError('');
                setResolving(false);
              }}
              placeholder="@username or email"
              autoComplete="off"
              aria-invalid={recipientError ? true : undefined}
              aria-describedby={recipientError ? 'wallet-transfer-recipient-error' : undefined}
              className={cn(ds.input, 'font-mono')}
            />
            {recipientError && (
              <p id="wallet-transfer-recipient-error" className="text-xs text-red-400 mt-1" role="alert">
                {recipientError} — check the @handle and try again.
              </p>
            )}
            {picked && (
              <p className="mt-2 flex items-center gap-2 text-sm">
                <LedgerAvatar name={picked.displayName} avatarUrl={picked.avatarUrl} size={28} />
                <span>{picked.displayName}</span>
                <span className="ledger-muted ledger-amount">@{picked.username}</span>
              </p>
            )}
            {suggestions.length > 0 && (
              <ul className="ledger-panel mt-2 overflow-hidden" aria-label="Recipient suggestions">
                {suggestions.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/5 min-h-[48px]"
                      onClick={() => {
                        setPicked(u);
                        setRecipientId(`@${u.username}`);
                        setSuggestions([]);
                        setRecipientError('');
                      }}
                    >
                      <LedgerAvatar name={u.displayName} avatarUrl={u.avatarUrl} size={32} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm">{u.displayName}</span>
                        <span className="block text-xs ledger-muted ledger-amount">@{u.username}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <label className={ds.label} htmlFor="wallet-transfer-amount">Amount</label>
            <div className="relative">
              <Coins className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                id="wallet-transfer-amount"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^\d.]/g, '');
                  if (/^\d*(\.\d{0,2})?$/.test(v)) setAmount(v);
                }}
                placeholder="0"
                className={cn(ds.input, 'pl-10 font-mono')}
              />
            </div>
            <p className="text-xs text-gray-400 mt-1">Available: {balance.toLocaleString()} CC</p>
          </div>

          <div>
            <label className={ds.label} htmlFor="wallet-transfer-note">Note (optional)</label>
            <input
              id="wallet-transfer-note"
              type="text"
              value={note}
              maxLength={140}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What is it for?"
              className={ds.input}
            />
          </div>

          {parsedAmount > 0 && detailsReady && (
            <div className="bg-lattice-deep rounded-lg p-4 border border-lattice-border space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-400">Amount</span>
                <span className="font-mono text-white">{parsedAmount.toLocaleString()} CC</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-400 flex items-center gap-1">
                  Fee (0%)
                  <Info className="w-3 h-3" />
                </span>
                <span className="font-mono text-red-400">-{fee.toFixed(2)} CC</span>
              </div>
              <div className="border-t border-lattice-border pt-2 flex items-center justify-between">
                <span className="text-sm font-medium text-white">Recipient gets</span>
                <span className="font-mono text-lg font-bold" style={{ color: 'var(--lens-accent)' }}>
                  {netAmount.toFixed(2)} CC
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleContinue}
            disabled={!detailsReady || resolving}
            aria-busy={resolving || undefined}
            className={cn(
              ds.btnBase,
              'w-full px-6 py-3',
              detailsReady && !resolving
                ? 'bg-[var(--lens-accent)]/20 text-[var(--lens-accent)] border border-[var(--lens-accent)]/50 hover:bg-[var(--lens-accent)]/30'
                : 'bg-lattice-elevated text-gray-400 cursor-not-allowed',
            )}
          >
            {resolving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
            {resolving ? 'Looking up recipient' : sendLabel}
          </button>
        </div>
      )}

      {step === 'confirm' && (
        <div className="space-y-5">
          <div>
            <p className="ledger-masthead">Send · Review entry</p>
            <h3 className={cn(ds.heading3, 'mt-2')}>Confirm transfer</h3>
            <p className={ds.textMuted}>Check the person before this entry is written.</p>
          </div>
          <div className="ledger-panel px-4 py-4 space-y-3">
            <div className="flex items-center gap-3">
              <LedgerAvatar name={resolved?.displayName || '?'} avatarUrl={resolved?.avatarUrl} size={48} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{resolved?.displayName}</p>
                {resolved?.username && (
                  <p className="text-sm ledger-muted ledger-amount">@{resolved.username}</p>
                )}
              </div>
            </div>
            <dl className="ledger-rule-top pt-2">
              <div className="ledger-row flex items-baseline justify-between py-2">
                <dt className="text-sm ledger-secondary">Amount</dt>
                <dd className="ledger-amount">{formatCC(parsedAmount)} CC</dd>
              </div>
              <div className="ledger-row flex items-baseline justify-between py-2">
                <dt className="text-sm ledger-secondary">Fee (0%)</dt>
                <dd className="ledger-amount ledger-muted">-{formatCC(fee)} CC</dd>
              </div>
              <div className="flex items-baseline justify-between py-2">
                <dt className="text-sm font-medium">They receive</dt>
                <dd className="ledger-numeral text-2xl">{formatCC(netAmount)} <span className="ledger-brass text-sm">CC</span></dd>
              </div>
              {note.trim() && (
                <div className="ledger-row flex items-baseline justify-between gap-4 py-2">
                  <dt className="text-sm ledger-secondary">Note</dt>
                  <dd className="text-sm text-right">{note.trim()}</dd>
                </div>
              )}
            </dl>
          </div>
          <p className="text-xs ledger-muted" role="note">
            Ledger entries can&apos;t be unwritten. Concord will never ask you to send CC to
            &ldquo;verify&rdquo; or &ldquo;unlock&rdquo; an account — if someone did, stop and
            report them instead.
          </p>
          <div className="flex gap-3">
            <button type="button" onClick={() => setStep('input')} className="ledger-btn-quiet flex-1 px-4">
              Back
            </button>
            <button type="button" onClick={handleTransfer} className="ledger-btn-brass flex-1 px-4">
              Write this entry
            </button>
          </div>
        </div>
      )}

      {step === 'loading' && (
        <div className="text-center py-12">
          <Loader2 className="w-10 h-10 mx-auto animate-spin" style={{ color: 'var(--lens-accent)' }} />
          <p className="text-gray-400 mt-3">Processing transfer...</p>
        </div>
      )}

      {step === 'success' && (
        <div className="text-center py-8 space-y-4">
          <CheckCircle2 className="w-16 h-16 mx-auto" style={{ color: 'var(--lens-accent)' }} />
          <h3 className={ds.heading2}>Transfer complete</h3>
          <p className="text-gray-400">
            <span className="font-mono font-bold" style={{ color: 'var(--lens-accent)' }}>
              {netAmount.toFixed(2)} CC
            </span>{' '}
            sent to <span className="text-white">{resolved?.displayName}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              setStep('input');
              setAmount('');
              setRecipientId('');
              setResolved(null);
              setRecipientError('');
              onClose?.();
            }}
            className={cn(ds.btnPrimary, 'mt-4')}
          >
            Done
          </button>
        </div>
      )}

      {step === 'error' && (
        <div className="text-center py-8 space-y-4">
          <XCircle className="w-16 h-16 mx-auto text-red-400" />
          <h3 className={ds.heading2}>Transfer failed</h3>
          <p className="text-gray-400" role="alert">
            {errorMessage}
          </p>
          <button type="button" onClick={() => setStep('input')} className={cn(ds.btnSecondary, 'mt-4')}>
            Try again
          </button>
        </div>
      )}
    </>
  );

  if (mode === 'modal') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div
          className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
          aria-hidden="true"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onClose?.();
            }
          }}
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative w-full max-w-lg bg-lattice-surface border border-lattice-border rounded-xl shadow-2xl p-6 max-h-[85vh] overflow-y-auto"
        >
          {body}
        </motion.div>
      </div>
    );
  }

  return <div className={ds.panel}>{body}</div>;
}

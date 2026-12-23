'use client';

// Second step of a two-factor sign-in (FIX-settings-005). The server
// mints the challenge only after the password (or the OAuth provider)
// verifies, and it lives five minutes. This page collects the
// authenticator code — or a single-use recovery code — and posts it to
// /api/auth/login/verify-2fa, which sets the session cookies on
// success. Nothing about the account is revealed here: a bad or
// expired challenge gets one honest message and a way back to sign-in.

import { serverErrorMessage } from '@/lib/errors';
import { useState, FormEvent, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { connectSocket } from '@/lib/realtime/socket';
import { AccountButton, AccountScreen, loginHref } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';
import { validateReturnTo } from '@/lib/return-to';

function TwoFactorForm() {
  const searchParams = useSearchParams();
  const challengeId = searchParams.get('challenge') || '';
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/api/auth/login/verify-2fa', { challengeId, code: code.trim() });
      if (res.data?.ok) {
        localStorage.setItem('concord_entered', 'true');
        await api.get('/api/auth/csrf-token').catch(() => {});
        connectSocket();
        localStorage.setItem('concord_login_ts', String(Date.now()));
        window.location.href = validateReturnTo(searchParams.get('from'));
      } else {
        const message = res.data?.error || 'That code didn\'t match.';
        setError(message);
        if (/expired/i.test(message)) setExpired(true);
      }
    } catch (err: unknown) {
      const message = serverErrorMessage(err, 'That code didn\'t match.');
      setError(message);
      if (/expired/i.test(message)) setExpired(true);
    } finally {
      setLoading(false);
    }
  }

  const back = loginHref(searchParams.get('from'));
  return (
    <AccountScreen
      title="Two-factor authentication"
      description={!challengeId
        ? 'This sign-in step is missing its challenge. Sign in again to get a new one.'
        : useRecovery
          ? 'Enter one of the recovery codes you saved when you turned two-factor on. Each code works once.'
          : 'Enter the 6-digit code from your authenticator app. This step expires in 5 minutes.'}
    >
      {challengeId && (
        <form onSubmit={handleSubmit} className={styles.form} data-testid="two-factor-form">
          <div>
            <label htmlFor="code">{useRecovery ? 'Recovery code' : 'Authenticator code'}</label>
            <input
              id="code"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={useRecovery ? 'XXXX-XXXX-XXXX' : '123456'}
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              autoFocus
              required
              aria-invalid={!!error}
              aria-describedby={error ? 'code-error' : undefined}
            />
          </div>
          {error && <p role="alert" id="code-error">{error}</p>}
          <AccountButton busy={loading} disabled={!code.trim()}>
            {loading ? 'Checking…' : 'Verify and sign in'}
          </AccountButton>
        </form>
      )}
      {challengeId && (
        <button
          type="button"
          disabled={loading}
          onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(''); }}
          className={styles.secondary}
        >
          {useRecovery ? 'Use my authenticator instead' : 'Use a recovery code instead'}
        </button>
      )}
      {(!challengeId || expired) && (
        <Link href={back} className={styles.secondary}>Back to sign in</Link>
      )}
    </AccountScreen>
  );
}

export default function TwoFactorPage() {
  return (
    <Suspense fallback={null}>
      <TwoFactorForm />
    </Suspense>
  );
}

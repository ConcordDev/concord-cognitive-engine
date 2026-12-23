'use client';

import { serverErrorCode, serverErrorMessage } from '@/lib/errors';
import { useState, FormEvent, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AccountButton, AccountScreen, BirthDateField, birthDateError } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';
import { api } from '@/lib/api/client';
import { validateReturnTo } from '@/lib/return-to';

// Post-OAuth age gate. Google/Apple never return a date of birth, so an OAuth
// account lands with date_of_birth = NULL and the server redirects it here
// (see routes/oauth.js#completeOAuthLogin). The user confirms an adult DOB once;
// 18+ unlocks the account, under-18 deactivates it. Mirrors the password-register
// age gate so the two sign-up paths enforce the same floor.
function ConfirmAgeInner() {
  const router = useRouter();
  const params = useSearchParams();
  const provider = params.get('provider') || '';
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const invalidDate = birthDateError(dateOfBirth);
    if (invalidDate) {
      setError(invalidDate);
      return;
    }

    setLoading(true);
    try {
      // Refresh the CSRF token first (this is a state-changing write).
      await api.get('/api/auth/csrf-token');
      const res = await api.post('/api/auth/confirm-age', { dateOfBirth });
      if (res.data?.ok) {
        localStorage.setItem('concord_entered', 'true');
        // GB-1536: the age gate carries the return-to — after
        // confirming, land back exactly where the guest was. Founder
        // ruling (2026-11-14): for a first-time OAuth signup the chain
        // runs confirm-age → brain-mode → return-to, so the signup=1
        // marker routes through the kept brain-mode step first.
        if (params.get('signup') === '1') {
          router.push(`/onboarding/brain-mode?from=${encodeURIComponent(validateReturnTo(params.get('from')))}`);
        } else {
          router.push(validateReturnTo(params.get('from')));
        }
      } else {
        setError(res.data?.error || 'Could not confirm your age. Please try again.');
      }
    } catch (err: unknown) {
      if (serverErrorCode(err) === 'AGE_RESTRICTED') {
        // Account was deactivated server-side. Send them out.
        setError(serverErrorMessage(err, 'You must be at least 18 years old to use Concord.'));
        setTimeout(() => router.push('/login?reason=age'), 2500);
      } else {
        setError(serverErrorMessage(err, 'Could not confirm your age. Please try again.'));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountScreen
      homeLink={false}
      title="Confirm your date of birth"
      description={`One more step${provider ? ` after your ${provider} sign-in` : ''}. You must be 18 or older to use Concord.`}
    >
      <form onSubmit={handleSubmit} className={styles.form}>
        <BirthDateField
          value={dateOfBirth}
          autoFocus
          onChange={(e) => { setDateOfBirth(e.target.value); setError(''); }}
          hint="Concordia contains mature, violent content."
          error={error}
        />
        <AccountButton busy={loading}>{loading ? 'Confirming…' : 'Confirm and continue'}</AccountButton>
      </form>
    </AccountScreen>
  );
}

export default function ConfirmAgePage() {
  return (
    <Suspense fallback={null}>
      <ConfirmAgeInner />
    </Suspense>
  );
}

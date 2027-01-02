'use client';

import { serverErrorCode, serverErrorMessage } from '@/lib/errors';
import { Suspense, useState, useRef, useEffect, FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { signupDestination } from '@/lib/signup-destination';
import { captureRefFromUrl, storedRef } from '@/lib/referral-capture';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import {
  AccountButton, AccountScreen, BirthDateField, GuestLink, PasswordField, birthDateError, loginHref,
} from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}

function RegisterForm() {
  const searchParams = useSearchParams();
  const hydrated = useHydrated();
  const [ageError, setAgeError] = useState('');
  const [usernameError, setUsernameError] = useState(false);
  const [emailError, setEmailError] = useState(false);
  const [passwordError, setPasswordError] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  // Form-shown marks, set once on mount (not during render). `pageLoadMark` is
  // monotonic, so the server can time the fill on one clock.
  const pageLoadTime = useRef(0);
  const pageLoadMark = useRef(0);
  useEffect(() => {
    pageLoadTime.current = Date.now();
    pageLoadMark.current = performance.now();
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');

    // Preserve what was typed or autofilled before React hydrated the form.
    const form = new FormData(e.currentTarget);
    const username = String(form.get('username') ?? '');
    const email = String(form.get('email') ?? '');
    const dateOfBirth = String(form.get('dateOfBirth') ?? '');
    const password = String(form.get('password') ?? '');
    const honeypot = form.get('website');
    if (password.length < 12) {
      setError('Password must be at least 12 characters');
      return;
    }
    const invalidDate = birthDateError(dateOfBirth);
    if (invalidDate) {
      setAgeError(invalidDate);
      return;
    }

    setLoading(true);

    try {
      // Fetch CSRF token first
      await api.get('/api/auth/csrf-token');
      const ref = captureRefFromUrl(window.location.search) || storedRef();
      const res = await api.post('/api/auth/register', {
        username, email, password, dateOfBirth,
        ...(ref && { ref }),
        _t: pageLoadTime.current,
        _elapsed: Math.round(performance.now() - pageLoadMark.current),
        ...(honeypot && { website: honeypot }),
      });
      // A REAL registration returns a `token` (and auto-sets the auth cookies). The
      // anti-bot defenses (honeypot / sub-2s timing check) return a SILENT fake-success
      // — { ok: true, user: { id: 'ok' } } with NO token, NO cookie — so we must not
      // treat a bare `ok` as logged-in, or the user lands on /onboarding unauthenticated
      // and bounces to /login ("I registered but I'm not logged in"). Require the token.
      const realSuccess = res.data?.ok && (res.data?.token || (res.data?.user?.id && res.data?.user?.id !== 'ok'));
      if (realSuccess) {
        // Registration auto-logged you in (cookies set). GB-1536 as
        // amended by founder ruling (2026-11-14): the universe picker
        // is gone, but a NEW account routes once through the kept
        // brain-mode screen carrying the validated return-to; after
        // the choice it hard-lands back exactly where the visitor was
        // (default /hub).
        localStorage.setItem('concord_entered', 'true');
        window.location.href = `/onboarding/brain-mode?from=${encodeURIComponent(signupDestination(searchParams.get('from')))}`;
      } else if (res.data?.ok) {
        // Silently rejected by a bot-defense (most often: form submitted too fast).
        setError('Registration could not be completed. Please wait a moment, then try again.');
      } else {
        setError(res.data?.error || 'Registration failed');
      }
    } catch (err: unknown) {
      // Capacity gate on: new anonymous sign-ups go to the waitlist page.
      if (serverErrorCode(err) === 'CAPACITY_PACKED') {
        window.location.href = '/packed';
        return;
      }
      setError(serverErrorMessage(err, 'Registration failed. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountScreen
      layout="register"
      title="Create your account"
      description="Free. No ads. Your work stays yours."
      action={<Link href={loginHref(searchParams.get('from'))} className={styles.switch}>Sign in</Link>}
    >
      <form method="post" onSubmit={handleSubmit} className={styles.form} aria-describedby={error ? 'register-error' : undefined}>
        {/* Honeypot — hidden from real users, bots auto-fill it */}
        <div className="absolute -left-[9999px]" aria-hidden="true">
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </div>

        <div>
          <label htmlFor="username">Username</label>
          <input
            id="username"
            type="text"
            name="username"
            required
            autoComplete="username"
            pattern="^[a-zA-Z0-9_\-]+$"
            minLength={3}
            maxLength={50}
            aria-describedby="username-hint"
            aria-invalid={usernameError}
            onBlur={(e) => setUsernameError(!e.currentTarget.validity.valid)}
            onChange={(e) => { if (usernameError) setUsernameError(!e.currentTarget.validity.valid); }}
            placeholder="Choose a username"
          />
          <p id="username-hint" role={usernameError ? 'alert' : undefined} className={styles.hint}>
            {usernameError ? 'Use 3–50 letters, numbers, underscores or hyphens.' : '3–50 letters, numbers, underscores or hyphens.'}
          </p>
        </div>

        <div>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            name="email"
            required
            autoComplete="email"
            aria-invalid={emailError}
            aria-describedby={emailError ? 'email-error' : undefined}
            onBlur={(e) => setEmailError(!e.currentTarget.validity.valid)}
            onChange={(e) => { if (emailError) setEmailError(!e.currentTarget.validity.valid); }}
            placeholder="you@example.com"
          />
          {emailError && <p role="alert" id="email-error">Enter an email address with a name and a domain.</p>}
        </div>

        <BirthDateField
          name="dateOfBirth"
          onChange={() => setAgeError('')}
          onBlur={(e) => setAgeError(birthDateError(e.currentTarget.value))}
          hint="Only used to confirm you’re 18 or older."
          error={ageError}
        />
        <PasswordField
          name="password"
          minLength={12}
          autoComplete="new-password"
          aria-invalid={passwordError}
          aria-describedby={passwordError ? 'password-error' : undefined}
          onBlur={(e) => setPasswordError(e.currentTarget.value.length < e.currentTarget.minLength)}
          onChange={(e) => { if (passwordError) setPasswordError(e.currentTarget.value.length < e.currentTarget.minLength); }}
          placeholder="At least 12 characters"
        />
        {passwordError && <p role="alert" id="password-error">Use at least 12 characters for your password.</p>}

        <label className={styles.terms}>
          <input
            type="checkbox"
            disabled={!hydrated}
            checked={agreedToTerms}
            onChange={(e) => setAgreedToTerms(e.target.checked)}
            required
          />
          <span>
            I’m 18 or older and agree to the{' '}
            <Link href="/legal/terms" target="_blank">Terms of Service</Link>
            {' '}and{' '}
            <Link href="/legal/privacy" target="_blank">Privacy Policy</Link>.
          </span>
        </label>

        {error && <p id="register-error" role="alert">{error}</p>}
        <AccountButton busy={loading} disabled={!agreedToTerms}>
          {loading ? 'Creating account…' : 'Create account'}
        </AccountButton>
      </form>
      <GuestLink />
    </AccountScreen>
  );
}

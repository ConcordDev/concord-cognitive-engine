'use client';

import { serverErrorMessage } from '@/lib/errors';
import { useState, FormEvent, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { connectSocket } from '@/lib/realtime/socket';
import { validateReturnTo } from '@/lib/return-to';
import { registerHref } from '@/lib/signup-destination';
import { AccountButton, AccountScreen, GuestLink, PasswordField } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';

function LoginForm() {
  const searchParams = useSearchParams();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const username = form.get('username');
    const password = form.get('password');
    setError('');
    setLoading(true);

    try {
      // Fetch CSRF token before login (needed for the POST itself in production)
      await api.get('/api/auth/csrf-token').catch((e) => console.warn('[Auth] CSRF pre-fetch failed:', e));
      const res = await api.post('/api/auth/login', { username, password });
      if (res.data?.ok && res.data?.twoFactorRequired && res.data?.challengeId) {
        // FIX-settings-005: the password checked out, but this account
        // has two-factor on — no session exists yet. Hand off to the
        // challenge step, carrying the validated destination.
        const dest = validateReturnTo(searchParams.get('from'));
        window.location.href = `/login/2fa?challenge=${encodeURIComponent(res.data.challengeId)}&from=${encodeURIComponent(dest)}`;
        return;
      }
      if (res.data?.ok) {
        // Mark as entered so HomeClient shows dashboard
        localStorage.setItem('concord_entered', 'true');
        // Eagerly refresh CSRF token now that we have a real session
        await api.get('/api/auth/csrf-token').catch((e) => console.warn('[Auth] CSRF post-login fetch failed:', e));
        // Connect WebSocket now that we have a session cookie
        connectSocket();
        // Record login timestamp so HomeClient won't redirect back during auth check race
        localStorage.setItem('concord_login_ts', String(Date.now()));
        // Redirect to the page they were trying to reach, or /hub.
        // GB-1536: the shared returnTo validation (same-origin relative
        // path, never back into the auth flow) — one rule everywhere.
        const safeRedirect = validateReturnTo(searchParams.get('from'));
        // Use hard navigation (not router.push) so the browser sends cookies
        // with the request headers — prevents middleware redirect loop
        window.location.href = safeRedirect;
      } else {
        setError(res.data?.error || 'Login failed');
      }
    } catch (err: unknown) {
      setError(serverErrorMessage(err, 'Invalid credentials'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountScreen
      title="Sign in to Concord"
      description="Welcome back. Pick up where you left off."
      action={<Link href={registerHref(searchParams.get('from'))} className={styles.switch}>Sign up</Link>}
    >
      <form
        method="post"
        onSubmit={handleSubmit}
        className={styles.form}
        aria-describedby={error ? 'login-error' : undefined}
        data-testid="login-form"
      >
        {searchParams.get('verified') === 'true' && (
          <p role="status">Email verified! You can now sign in.</p>
        )}
        {searchParams.get('reset') === 'true' && (
          <p role="status">Password reset! Sign in with your new password.</p>
        )}
        {searchParams.get('reason') === 'age' && (
          <p role="alert">You must be at least 18 years old to use Concord.</p>
        )}
        <div>
          <label htmlFor="username">Username or email</label>
          <input
            id="username"
            data-testid="login-username"
            type="text"
            name="username"
            required
            autoFocus
            autoComplete="username"
            aria-describedby={error ? 'login-error' : undefined}
            placeholder="Enter username or email"
          />
        </div>
        <PasswordField
          data-testid="login-password"
          name="password"
          autoComplete="current-password"
          aria-describedby={error ? 'login-error' : undefined}
          placeholder="Enter password"
        />
        <p className={styles.forgot}>
          <Link href="/forgot-password" className={styles.textLink}>Forgot password?</Link>
        </p>
        {error && <p id="login-error" role="alert">{error}</p>}
        <AccountButton data-testid="login-submit" busy={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </AccountButton>
      </form>
      <GuestLink />
    </AccountScreen>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

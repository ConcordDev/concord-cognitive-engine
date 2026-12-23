'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { getApiBase } from '@/lib/api/base';
import { safeSetItem } from '@/lib/safe-storage';
import { useAuth } from '@/hooks/useAuth';
import { registerHref } from '@/lib/signup-destination';
import { validateReturnTo } from '@/lib/return-to';
import { OAuthButtons } from './OAuthButtons';
import { AccountButton, AccountScreen, PasswordField } from './AccountScreen';
import styles from './AccountScreen.module.css';

const BASE_URL = getApiBase();

type AuthMode = 'signin' | 'signup';

interface AuthPageProps {
  redirectTo?: string;
  onAuthSuccess?: (user: { id: string; username: string; email: string }) => void;
  embedded?: boolean;
  initialMode?: AuthMode;
}

export function AuthPage({ redirectTo: rawRedirectTo = '/', onAuthSuccess, embedded = false, initialMode = 'signin' }: AuthPageProps) {
  const redirectTo = validateReturnTo(rawRedirectTo);
  const { user, isLoading: isCheckingAuth, isAuthenticated } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [providerCount, setProviderCount] = useState(0);
  const signingIn = mode === 'signin';
  const layout = embedded ? 'embedded' : 'standard';

  useEffect(() => {
    if (isAuthenticated && user) {
      if (onAuthSuccess) {
        onAuthSuccess(user);
      } else {
        window.location.href = redirectTo;
      }
    }
  }, [isAuthenticated, user, redirectTo, onAuthSuccess]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth') === 'success') {
      const provider = params.get('provider') || 'OAuth';
      setSuccessMessage(params.get('new') === '1'
        ? `Account created with ${provider}! Redirecting…`
        : `Signed in with ${provider}! Redirecting…`);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const resp = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      if (data.twoFactorRequired && data.challengeId) {
        window.location.href = `/login/2fa?challenge=${encodeURIComponent(data.challengeId)}&from=${encodeURIComponent(redirectTo)}`;
        return;
      }
      safeSetItem(localStorage, 'concord_entered', 'true');
      if (onAuthSuccess && data.user) {
        onAuthSuccess(data.user);
      } else {
        window.location.href = redirectTo;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isCheckingAuth) {
    return <AccountScreen layout={layout} title="Checking authentication…" />;
  }

  return (
    <AccountScreen
      layout={layout}
      title={signingIn ? 'Sign in to Concord' : 'Create your account'}
      description={signingIn ? 'Welcome back. Pick up where you left off.' : 'Free. No ads. Your work stays yours.'}
    >
      <OAuthButtons
        labelPrefix={signingIn ? 'Sign in with' : 'Sign up with'}
        onError={setError}
        className={styles.providers}
        returnTo={redirectTo}
        onProvidersLoaded={setProviderCount}
      />
      {providerCount > 0 && (
        <div className={styles.divider}>or continue with email</div>
      )}
      {successMessage && <p role="status">{successMessage}</p>}
      {signingIn ? (
        <form onSubmit={handleSubmit} className={styles.form} aria-describedby={error ? 'auth-error' : undefined}>
          <div>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
          </div>
          <PasswordField
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Enter password"
          />
          <p className={styles.forgot}>
            {/* Leave the guest dialog and its focus trap on a fresh page. */}
            <a href="/forgot-password" className={styles.textLink}>Forgot password?</a>
          </p>
          {error && <p id="auth-error" role="alert">{error}</p>}
          <AccountButton busy={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</AccountButton>
        </form>
      ) : (
        <div className={styles.form}>
          {error && <p role="alert">{error}</p>}
          {/* Only the registration form collects the required date of birth. */}
          <a href={registerHref(redirectTo)} data-testid="auth-signup-handoff" className={styles.primary}>
            Create your free account <ArrowRight size={20} strokeWidth={1.6} aria-hidden="true" />
          </a>
        </div>
      )}
      <p className={styles.footnote}>
        {signingIn ? 'Don’t have an account?' : 'Already have an account?'}{' '}
        <button
          type="button"
          className={styles.textLink}
          disabled={isSubmitting}
          onClick={() => {
            setMode(signingIn ? 'signup' : 'signin');
            setError(null);
            setSuccessMessage(null);
          }}
        >
          {signingIn ? 'Sign up' : 'Sign in'}
        </button>
      </p>
      <p className={styles.footnote}>
        By continuing, you agree to the{' '}
        <Link href="/legal/terms" target="_blank">Terms of Service</Link> and{' '}
        <Link href="/legal/privacy" target="_blank">Privacy Policy</Link>.
      </p>
    </AccountScreen>
  );
}

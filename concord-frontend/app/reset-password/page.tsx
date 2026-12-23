'use client';

import { useState, Suspense, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AccountButton, AccountScreen, PasswordField } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';

function ResetPasswordForm() {
  const token = useSearchParams().get('token') || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (password.length < 12) {
      setError('Password must be at least 12 characters');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setSuccess(true);
      } else {
        setError(data.error || 'Failed to reset password');
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <AccountScreen title="Password reset" description="Your password has been updated. You can now sign in.">
        <Link href="/login" className={styles.secondary}>Sign in</Link>
      </AccountScreen>
    );
  }

  return (
    <AccountScreen title="Set a new password">
      {token ? (
        <form onSubmit={handleSubmit} className={styles.form} aria-describedby={error ? 'reset-error' : undefined}>
          <PasswordField
            label="New password"
            autoFocus
            minLength={12}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 12 characters"
          />
          <PasswordField
            id="confirmPassword"
            label="Confirm password"
            minLength={12}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm your password"
          />
          {error && <p role="alert" id="reset-error">{error}</p>}
          <AccountButton busy={loading} disabled={!password || !confirmPassword}>
            {loading ? 'Resetting…' : 'Reset password'}
          </AccountButton>
        </form>
      ) : (
        <p role="alert">Invalid or missing reset token.</p>
      )}
      {(!token || error) && (
        <Link href="/forgot-password" className={styles.secondary}>Request a new reset link</Link>
      )}
    </AccountScreen>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p role="status">Loading…</p>}>
      <ResetPasswordForm />
    </Suspense>
  );
}

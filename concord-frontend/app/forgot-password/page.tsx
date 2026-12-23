'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AccountButton, AccountScreen } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not request a reset link. Please try again.');
      } else if (data.emailConfigured === false) {
        setError('Email delivery is not set up. Contact your Concord administrator to reset your password.');
      } else {
        setSubmitted(true);
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AccountScreen
      title={submitted ? 'Check your email' : 'Reset your password'}
      description={submitted
        ? <>If an account exists for <strong>{email}</strong>, look for a reset link in your inbox or spam folder.</>
        : 'Enter the email address on your account to request a reset link.'}
    >
      {!submitted && (
        <form onSubmit={handleSubmit} className={styles.form}>
          <div>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              value={email}
              disabled={loading}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={error ? 'email-error' : undefined}
              placeholder="you@example.com"
            />
          </div>
          {error && <p role="alert" id="email-error">{error}</p>}
          <AccountButton busy={loading} disabled={!email}>{loading ? 'Sending…' : 'Send reset link'}</AccountButton>
        </form>
      )}
      <Link href="/login" className={styles.secondary}>Back to sign in</Link>
    </AccountScreen>
  );
}

'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import { validateReturnTo } from '@/lib/return-to';
import styles from './AccountScreen.module.css';

export function loginHref(from: string | null) {
  return from ? `/login?from=${encodeURIComponent(validateReturnTo(from))}` : '/login';
}

interface AccountScreenProps {
  title: string;
  description?: ReactNode;
  eyebrow?: string;
  action?: ReactNode;
  layout?: 'register' | 'standard' | 'embedded';
  homeLink?: boolean;
  children?: ReactNode;
}

export function AccountScreen({
  title, description, eyebrow, action, layout = 'standard', homeLink = true, children,
}: AccountScreenProps) {
  const embedded = layout === 'embedded';
  return (
    <section className={`${styles.screen} ${styles[layout]}`}>
      <header className={styles.header}>
        {embedded || !homeLink
          ? <span className={styles.brand}>Concord</span>
          : <Link href="/" className={styles.brand}>Concord</Link>}
        {action}
      </header>
      <div className={styles.content}>
        {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
        <h1 id={embedded ? 'guest-auth-title' : undefined}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {children}
      </div>
    </section>
  );
}

export function GuestLink() {
  // A document navigation lets the middleware mark this as a guest visit.
  return <a href="/hub" className={styles.secondary}>Explore as a guest</a>;
}

export function AccountButton({
  children, busy, disabled, type = 'submit', ...props
}: ComponentProps<'button'> & { busy?: boolean }) {
  // Native submission before hydration would lose the validated return-to.
  const hydrated = useHydrated();
  return (
    <button
      {...props}
      type={type}
      aria-busy={busy}
      disabled={!hydrated || busy || disabled}
      className={styles.primary}
    >
      {children}
      {!busy && <ArrowRight size={20} strokeWidth={1.6} aria-hidden="true" />}
    </button>
  );
}

export function PasswordField({
  id = 'password', label = 'Password', ...props
}: ComponentProps<'input'> & { label?: string }) {
  const [visible, setVisible] = useState(false);
  const hydrated = useHydrated();
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className={styles.password}>
        <input {...props} id={id} type={visible ? 'text' : 'password'} required />
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => setVisible(!visible)}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          aria-controls={id}
        >
          <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function BirthDateField({
  hint, error, ...props
}: ComponentProps<'input'> & { hint: string; error?: string }) {
  return (
    <div>
      <label htmlFor="date-of-birth">Date of birth</label>
      <input
        {...props}
        id="date-of-birth"
        type="date"
        autoComplete="bday"
        required
        max={new Date().toISOString().slice(0, 10)}
        aria-invalid={!!error}
        aria-describedby={error ? 'dob-hint dob-error' : 'dob-hint'}
      />
      <p id="dob-hint" className={styles.hint}>{hint}</p>
      {error && <p role="alert" id="dob-error">{error}</p>}
    </div>
  );
}

// Match the server's UTC cutoff on both password and OAuth signup.
export function birthDateError(value: string): string {
  if (!value) return 'Please enter your date of birth';
  const dob = new Date(`${value}T00:00:00Z`);
  const today = new Date();
  if (Number.isNaN(dob.getTime()) || dob > today) return 'Please enter a valid date of birth';
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const month = today.getUTCMonth() - dob.getUTCMonth();
  if (month < 0 || (month === 0 && today.getUTCDate() < dob.getUTCDate())) age--;
  return age < 18 ? 'You must be at least 18 years old to use Concord.' : '';
}

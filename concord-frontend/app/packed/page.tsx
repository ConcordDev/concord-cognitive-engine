'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { serverErrorMessage } from '@/lib/errors';

/**
 * /packed — overflow page shown when the capacity gate
 * (CONCORD_CAPACITY_GATE=1 on the server) routes new anonymous
 * sign-ups here. Captures one email or handle into the waitlist.
 * Nothing is emailed from this page; the copy says exactly that.
 * Already-signed-in people are never routed here by the gate.
 */
export default function PackedPage() {
  const [contact, setContact] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'joined' | 'error'>('idle');
  const [error, setError] = useState('');

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState('sending');
    setError('');
    try {
      const res = await api.post('/api/waitlist', { contact });
      if (res.data?.ok) {
        setState('joined');
      } else {
        setState('error');
        setError(res.data?.error || 'Could not join the waitlist. Please try again.');
      }
    } catch (err: unknown) {
      setState('error');
      setError(serverErrorMessage(err, 'Could not join the waitlist. Please try again.'));
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-5 py-12">
      <p className="text-sm font-medium uppercase tracking-wide opacity-70">Concord</p>
      <h1 className="mt-2 text-4xl font-semibold leading-tight">We&apos;re packed right now.</h1>
      <p className="mt-4 text-base leading-relaxed opacity-85">
        New accounts are paused while we make room, so the people already
        inside keep a fast, working Concord. Leave an email or a handle and
        you&apos;ll be on the waitlist for when sign-ups reopen.
      </p>
      <p className="mt-2 text-sm leading-relaxed opacity-70">
        Joining only saves your contact on the waitlist — no email is sent
        from this page, and your contact is not shown publicly.
      </p>

      {state === 'joined' ? (
        <p role="status" className="mt-8 rounded-lg border border-current/20 p-4 text-base">
          You're on the waitlist. Thanks for your patience.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-3">
          <label htmlFor="waitlist-contact" className="text-sm font-medium">
            Email or handle
          </label>
          <input
            id="waitlist-contact"
            name="contact"
            type="text"
            required
            autoComplete="email"
            placeholder="you@example.com or @handle"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            className="min-h-11 rounded-lg border border-current/25 bg-transparent px-3 py-2 text-base"
          />
          {state === 'error' && (
            <p role="alert" className="text-sm">{error}</p>
          )}
          <button
            type="submit"
            disabled={state === 'sending'}
            className="min-h-11 rounded-lg bg-current px-4 py-2 text-base font-medium text-[var(--background,#fff)] disabled:opacity-60"
          >
            {state === 'sending' ? 'Joining…' : 'Join the waitlist'}
          </button>
        </form>
      )}

      <p className="mt-8 text-sm opacity-80">
        Already have an account?{' '}
        <Link href="/login" className="underline">Sign in</Link>
        {' '}— the pause only applies to new sign-ups.
      </p>
    </main>
  );
}

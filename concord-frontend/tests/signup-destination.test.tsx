// CB-1595/1596: one signup form at /register; a new account lands in Chat.
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { signupDestination, registerHref, SIGNUP_LANDING } from '@/lib/signup-destination';
import { GuestAuthProvider, useGuestAuth } from '@/lib/guest';

afterEach(cleanup);

describe('signup destination', () => {
  it('lands in Chat by default and keeps a safe return-to', () => {
    expect(SIGNUP_LANDING).toBe('/lenses/chat');
    expect(signupDestination(null)).toBe('/lenses/chat');
    expect(signupDestination('/lenses/music')).toBe('/lenses/music');
    expect(signupDestination('https://evil.example')).toBe('/hub');
  });

  it('registerHref carries a validated return-to', () => {
    expect(registerHref(null)).toBe('/register');
    expect(registerHref('/lenses/art')).toBe('/register?from=%2Flenses%2Fart');
  });

  it("openAuth('signup') goes to /register instead of a second form", () => {
    const orig = window.location;
    let assigned = '';
    // @ts-expect-error test stub
    delete window.location;
    // @ts-expect-error test stub
    window.location = { ...orig, pathname: '/lenses/art', search: '', hash: '', set href(v: string) { assigned = v; }, get href() { return assigned; } };
    let open: ((m?: 'signin' | 'signup') => void) | null = null;
    function Grab() { open = useGuestAuth().openAuth; return null; }
    const { queryByTestId } = render(<GuestAuthProvider><Grab /></GuestAuthProvider>);
    act(() => open!('signup'));
    expect(assigned).toBe('/register?from=%2Flenses%2Fart');
    expect(queryByTestId('guest-auth-modal')).toBeNull();
    // @ts-expect-error restore
    window.location = orig;
  });
});

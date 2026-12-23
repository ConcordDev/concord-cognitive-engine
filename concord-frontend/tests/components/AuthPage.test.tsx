import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// Mock useAuth
const mockUseAuth = vi.fn();
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

// Mock OAuthButtons
vi.mock('@/components/auth/OAuthButtons', () => ({
  OAuthButtons: ({ labelPrefix, onError: _onError, className }: { labelPrefix?: string; onError?: (e: string) => void; className?: string }) =>
    React.createElement('div', { 'data-testid': 'oauth-buttons', className }, [
      React.createElement('button', { key: 'google', onClick: () => {} }, `${labelPrefix || 'Continue with'} Google`),
      React.createElement('button', { key: 'apple', onClick: () => {} }, `${labelPrefix || 'Continue with'} Apple`),
    ]),
}));

import { AuthPage } from '@/components/auth/AuthPage';

describe('AuthPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({
      user: null,
      isLoading: false,
      isAuthenticated: false,
      logout: vi.fn(),
      refresh: vi.fn(),
    });

    // Mock fetch for form submissions
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ ok: true, user: { id: '1', username: 'test', email: 'test@test.com' } }),
    });

    // Mock window.location
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { href: '', search: '', pathname: '/auth' },
    });
  });

  it('renders OAuth buttons', () => {
    render(<AuthPage />);
    expect(screen.getByTestId('oauth-buttons')).toBeDefined();
    expect(screen.getByText(/Google/)).toBeDefined();
    expect(screen.getByText(/Apple/)).toBeDefined();
  });

  it('renders sign in form by default', () => {
    render(<AuthPage />);
    expect(screen.getByText(/sign in to concord/i)).toBeDefined();
    expect(screen.getByLabelText(/email/i)).toBeDefined();
    expect(screen.getByLabelText('Password')).toBeDefined();
  });

  it('toggle between Sign In and Sign Up', () => {
    render(<AuthPage />);

    // Default is sign in
    expect(screen.getByText(/sign in to concord/i)).toBeDefined();

    // Click "Sign up" toggle
    fireEvent.click(screen.getByText(/sign up/i));

    expect(screen.getByText(/create your account/i)).toBeDefined();
    // CB-1595: sign-up hands off to the one form at /register (it carries
    // the 18+ check the server requires) instead of a second form here.
    expect(screen.queryByLabelText(/username/i)).toBeNull();
    expect(screen.getByTestId('auth-signup-handoff').getAttribute('href')).toMatch(/^\/register/);
  });

  it('toggle back to Sign In from Sign Up', () => {
    render(<AuthPage />);

    // Switch to sign up
    fireEvent.click(screen.getByText(/sign up/i));
    expect(screen.getByText(/create your account/i)).toBeDefined();

    // Switch back to sign in
    fireEvent.click(screen.getByText(/sign in/i));
    expect(screen.getByText(/sign in to concord/i)).toBeDefined();
  });

  it('email/password form validation - email required', () => {
    render(<AuthPage />);
    const emailInput = screen.getByLabelText(/email/i) as HTMLInputElement;
    expect(emailInput.required).toBe(true);
  });

  it('email/password form validation - password required', () => {
    render(<AuthPage />);
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.required).toBe(true);
  });

  it('submit calls login API in sign-in mode', async () => {
    render(<AuthPage />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'test@test.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'mypassword123' },
    });

    fireEvent.submit(screen.getByText(/^sign in$/i).closest('form')!);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/login'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('test@test.com'),
        })
      );
    });
  });

  it('sign-up mode never posts to the register API from this card (CB-1595)', () => {
    render(<AuthPage />);
    fireEvent.click(screen.getByText(/sign up/i));
    expect(screen.queryByText(/^create account$/i)).toBeNull();
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/register'),
      expect.anything(),
    );
  });

  it('error display on authentication failure', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ ok: false, error: 'Invalid credentials' }),
    });

    render(<AuthPage />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'test@test.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'wrongpassword' },
    });

    const submitButton = screen.getByText(/sign in$/i);
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Invalid credentials')).toBeDefined();
    });
  });

  it('error display on network failure', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Network error'));

    render(<AuthPage />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'test@test.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'password' },
    });

    fireEvent.click(screen.getByText(/sign in$/i));

    await waitFor(() => {
      expect(screen.getByText(/network error/i)).toBeDefined();
    });
  });

  it('shows loading state while checking auth', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      isLoading: true,
      isAuthenticated: false,
      logout: vi.fn(),
      refresh: vi.fn(),
    });

    render(<AuthPage />);
    expect(screen.getByText(/checking authentication/i)).toBeDefined();
  });

  it('password toggle show/hide works', () => {
    render(<AuthPage />);
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput.type).toBe('password');
  });

  it('calls onAuthSuccess callback on successful auth', async () => {
    const onAuthSuccess = vi.fn();
    render(<AuthPage onAuthSuccess={onAuthSuccess} />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'test@test.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'mypassword123' },
    });

    fireEvent.click(screen.getByText(/sign in$/i));

    await waitFor(() => {
      expect(onAuthSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ id: '1', username: 'test' })
      );
    });
  });

  it('shows OAuth label prefix based on mode', () => {
    render(<AuthPage />);
    expect(screen.getByText(/sign in with google/i)).toBeDefined();

    fireEvent.click(screen.getByText(/sign up/i));
    expect(screen.getByText(/sign up with google/i)).toBeDefined();
  });

  it('shows terms of service text', () => {
    render(<AuthPage />);
    expect(screen.getByText(/terms of service/i)).toBeDefined();
  });

  it('preserves the guest destination through a mode switch and two-factor sign-in', async () => {
    const from = '/lenses/research?paper=42#notes';
    const encoded = encodeURIComponent(from);
    render(<AuthPage embedded redirectTo={from} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'member@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(screen.getByTestId('auth-signup-handoff')).toHaveAttribute('href', `/register?from=${encoded}`);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email')).toHaveValue('member@example.com');
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, twoFactorRequired: true, challengeId: 'ch_7' }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(window.location.href).toBe(`/login/2fa?challenge=ch_7&from=${encoded}`));
  });
});

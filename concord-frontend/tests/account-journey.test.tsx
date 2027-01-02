import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoginPage from '@/app/login/page';
import RegisterPage from '@/app/register/page';
import BrainModePage from '@/app/onboarding/brain-mode/page';
import ConfirmAgePage from '@/app/onboarding/confirm-age/page';
import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/page';

const { params, push, get, post } = vi.hoisted(() => ({
  params: new URLSearchParams(),
  push: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push }) }));
vi.mock('@/lib/api/client', () => ({ api: { get, post } }));
vi.mock('@/lib/realtime/socket', () => ({ connectSocket: vi.fn() }));

const from = '/lenses/research?paper=42#notes';
const encoded = encodeURIComponent(from);
const originalLocation = window.location;
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  params.set('from', from);
  get.mockResolvedValue({ data: { ok: true } });
  post.mockResolvedValue({ data: { ok: true } });
  Object.defineProperty(window, 'location', { configurable: true, value: { href: '', search: '' } });
});

afterEach(() => {
  for (const key of Array.from(params.keys())) params.delete(key);
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  localStorage.removeItem('concord_entered');
  vi.unstubAllGlobals();
});

describe('account entry', () => {
  it('explains invalid fields before submission and clears the hints on correction', () => {
    render(<RegisterPage />);
    for (const [label, invalid, valid] of [
      ['Username', 'two words', 'two-words'],
      ['Email', 'missing-domain', 'hello@example.org'],
      ['Date of birth', '2022-06-14', '1990-06-14'],
      ['Password', 'short', 'long enough for signup'],
    ]) {
      const field = screen.getByLabelText(label);
      fill(label, invalid);
      fireEvent.blur(field);
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field.getAttribute('aria-describedby')).toContain(screen.getByRole('alert').id);
      fill(label, valid);
      expect(screen.queryByRole('alert')).toBeNull();
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps the guest destination when changing forms, then names the app without dropping query or hash', async () => {
    const { rerender } = render(<LoginPage />);
    expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', `/register?from=${encoded}`);
    rerender(<RegisterPage />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/login?from=${encoded}`);
    expect(screen.getByRole('link', { name: 'Explore as a guest' })).toHaveAttribute('href', '/hub');
    fill('Username', 'new-user');
    fill('Email', 'new@example.org');
    fill('Date of birth', '2022-01-01');
    fill('Password', 'twelve-or-more');
    const submit = screen.getByRole('button', { name: 'Create account' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 18/);
    expect(post).not.toHaveBeenCalled();

    fill('Date of birth', '1990-01-01');
    post.mockResolvedValueOnce({ data: { ok: true, token: 'registered' } });
    fireEvent.click(submit);
    await waitFor(() => expect(window.location.href).toBe(`/onboarding/brain-mode?from=${encoded}`));
    expect(get).toHaveBeenCalledWith('/api/auth/csrf-token');
    expect(post).toHaveBeenCalledWith('/api/auth/register', expect.objectContaining({ dateOfBirth: '1990-01-01' }));

    rerender(<BrainModePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Return to Research' }));
    await waitFor(() => expect(window.location.href).toBe(from));
  });

  it('validates before passing on or naming an unsafe destination', async () => {
    params.set('from', '//outside.example/lenses/research');
    const { rerender } = render(<RegisterPage />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?from=%2Fhub');
    rerender(<BrainModePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Home' }));
    await waitFor(() => expect(window.location.href).toBe('/hub'));
  });

  it('keeps the OAuth signup age gate and validated handoff', async () => {
    params.set('signup', '1');
    render(<ConfirmAgePage />);
    fill('Date of birth', '2021-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 18/);
    expect(post).not.toHaveBeenCalled();
    fill('Date of birth', '1990-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and continue' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/onboarding/brain-mode?from=${encoded}`));
    expect(post).toHaveBeenCalledWith('/api/auth/confirm-age', { dateOfBirth: '1990-01-01' });
  });

  it('explains unconfigured mail and an expired reset link rather than reporting a fake success or network failure', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, emailConfigured: false }))
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'Invalid or expired reset link' }, { status: 400 })));
    const { rerender } = render(<ForgotPasswordPage />);
    fill('Email address', 'new@example.org');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/delivery is not set up/);
    params.set('token', 'expired');
    rerender(<ResetPasswordPage />);
    fill('New password', 'twelve-or-more');
    fill('Confirm password', 'twelve-or-more');
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired reset link/);
    expect(screen.getByRole('link', { name: /request a new reset link/i })).toHaveAttribute('href', '/forgot-password');
  });
});

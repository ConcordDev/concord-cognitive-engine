/** What a signed-out visitor is shown and asked for: an invitation, never a breakage. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';

let path = '/lenses/hr';
vi.mock('next/navigation', () => ({
  usePathname: () => path,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
let guest = true;
const openAuth = vi.fn();
vi.mock('@/lib/guest', () => ({ useGuest: () => guest, useGuestAuth: () => ({ openAuth }) }));

import { ErrorState } from '@/components/ui/ErrorState';
import { ErrorState as CommonErrorState } from '@/components/common/EmptyState';
import { EmptyState } from '@/components/ui/EmptyState';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { WritingLocalSection, CodeLocalSection, ConKayLocalSection } from '@/components/concord-local/LensLocalSections';
import { api, lensRun } from '@/lib/api/client';
import { GUEST_BLOCKED_MESSAGE, isAccountOnlyRead, setGuestMode } from '@/lib/guest-bridge';
import { APP_LINES, APP_PHOTOS } from '@/lib/shell/app-lines';

beforeEach(() => { path = '/lenses/hr'; guest = true; openAuth.mockClear(); setGuestMode(false); });

describe('a screen with no account to open', () => {
  it.each([
    ['ui', <ErrorState key="a" message={GUEST_BLOCKED_MESSAGE} onRetry={() => {}} />],
    ['common', <CommonErrorState key="b" error={GUEST_BLOCKED_MESSAGE} onRetry={() => {}} />],
  ])('introduces the app instead of reporting a failure (%s)', (_name, el) => {
    render(el);
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /retry|try again/i })).toBeNull();
    expect(screen.getByRole('heading', { name: 'HR' })).toBeInTheDocument();
    expect(screen.getByText(APP_LINES.hr)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /HR in use/ })).toHaveAttribute('src', '/app-screens/hr.webp');
    expect(screen.getByRole('link', { name: 'Create a free account' }).getAttribute('href')).toMatch(/^\/register\?from=/);
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(openAuth).toHaveBeenCalledWith('signin');
  });

  it('shows no picture for an app that has not been photographed, and still says something off the shelf', () => {
    path = '/lenses/crypto';
    const { unmount } = render(<ErrorState message={GUEST_BLOCKED_MESSAGE} />);
    expect(screen.getByRole('heading', { name: 'Crypto' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /in use/ })).toBeNull();
    unmount();
    path = '/settings';
    render(<ErrorState message={GUEST_BLOCKED_MESSAGE} />);
    expect(screen.getByText(/needs an account/)).toBeInTheDocument();
  });

  it('still reports a real failure, to a visitor and to a member', () => {
    const { rerender } = render(<ErrorState message="The server did not answer." onRetry={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The server did not answer.');
    guest = false;
    rerender(<ErrorState message={GUEST_BLOCKED_MESSAGE} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('keeps quiet in one-line spots and in panels about the reader', () => {
    const { container } = render(<>
      <ErrorState message={GUEST_BLOCKED_MESSAGE} variant="inline" />
      <CrossLensRecentsPanel lensId="hr" />
      <WritingLocalSection /><CodeLocalSection /><ConKayLocalSection />
    </>);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('requests a visitor never needs to make', () => {
  const sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    api.defaults.adapter = (config: AxiosRequestConfig) => {
      sent.push(String(config.url));
      return Promise.resolve({ data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config } as AxiosResponse);
    };
  });

  it('answers account-only reads without sending them, and sends the public ones', async () => {
    setGuestMode(true);
    await expect(api.get('/api/guidance/first-win')).rejects.toThrow(GUEST_BLOCKED_MESSAGE);
    await expect(api.get('/api/social/dm/conversations', { params: { userId: 'x' } })).rejects.toThrow(GUEST_BLOCKED_MESSAGE);
    await api.get('/api/lens/household');
    expect(sent).toEqual(['/api/lens/household']);
  });

  it('sends every one of them for a member', async () => {
    await api.get('/api/guidance/first-win');
    expect(sent).toEqual(['/api/guidance/first-win']);
  });

  it('a read the server refuses says why in words, not a status code', async () => {
    setGuestMode(true);
    await expect(api.get('/api/lens/agents', {
      adapter: (config) => Promise.reject(Object.assign(new Error('Request failed with status code 401'), { isAxiosError: true, config, response: { status: 401, data: { ok: false }, headers: {} } })),
    })).rejects.toMatchObject({ message: GUEST_BLOCKED_MESSAGE, response: { status: 401 } });
  });

  it('matches whole path parts only', () => {
    expect(isAccountOnlyRead('/api/chat/sessions?limit=5')).toBe(true);
    expect(isAccountOnlyRead('/api/local/bindings/code')).toBe(true);
    expect(isAccountOnlyRead('/api/chat/sessions-public')).toBe(false);
    expect(isAccountOnlyRead('/api/auth/me')).toBe(false);
    expect(isAccountOnlyRead(undefined)).toBe(false);
  });

  it('a refused action carries words a screen can show', async () => {
    setGuestMode(true);
    const { data } = await lensRun('trades', 'quote-list', {});
    expect(data).toMatchObject({ ok: false, error: GUEST_BLOCKED_MESSAGE, message: GUEST_BLOCKED_MESSAGE, code: 'guest' });
    expect(sent).toEqual([]);
  });
});

it('lists exactly the apps that have a photo on disk', () => {
  const files = readdirSync(join(__dirname, '../public/app-screens')).filter((f) => f.endsWith('.webp') && f !== 'concord.webp').map((f) => f.slice(0, -5));
  expect([...APP_PHOTOS].sort()).toEqual(files.sort());
});

it('shared boxes take their colours from the app they sit in', () => {
  const { container } = render(<EmptyState title="No matters yet" description="Open one." action={{ label: 'Open', onClick: () => {} }} />);
  expect(container.innerHTML).toContain('currentColor');
  for (const f of ['components/ui/EmptyState.tsx', 'components/concord-local/LensLocalSections.tsx', 'components/concord-local/WorkspaceBindingPicker.tsx']) {
    expect(readFileSync(join(__dirname, '..', f), 'utf8'), f).not.toMatch(/\btext-(?:white|gray-\d+|slate-\d+)\b|bg-lattice-/);
  }
});

it('names the app being opened while its code arrives', async () => {
  const { default: Loading } = await import('@/app/lenses/loading');
  const { default: Global } = await import('@/app/loading');
  const { unmount } = render(<Loading />);
  expect(screen.getByRole('status')).toHaveTextContent('Opening HR');
  unmount();
  render(<Global />);
  expect(screen.getByRole('status')).toHaveTextContent('Opening Concord');
});

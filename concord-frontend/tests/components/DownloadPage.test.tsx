import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DownloadPage from '@/components/download/DownloadPage';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.PropsWithChildren<{ href: string }>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

describe('DownloadPage', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
    });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'iPhone' });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows the real three-step iOS Safari install flow and uses the safe next path', async () => {
    render(<DownloadPage nextPath="/lenses/chat?thread=work" />);
    expect(await screen.findByText('Install on iPhone or iPad')).toBeTruthy();
    expect(screen.getByText('Tap the Share button in Safari.')).toBeTruthy();
    expect(screen.getByText('Choose Add to Home Screen.')).toBeTruthy();
    expect(screen.getByText('Tap Add.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /continue in the browser/i })).toHaveAttribute(
      'href',
      '/lenses/chat?thread=work',
    );
  });

  it('uses the captured beforeinstallprompt event instead of replacing it with fake UI', async () => {
    render(<DownloadPage nextPath="/hub" />);
    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = new Event('beforeinstallprompt');
    Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) });
    act(() => window.dispatchEvent(event));
    const button = screen.getByRole('button', { name: 'Install Concord' });
    await act(async () => fireEvent.click(button));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Concord is already installed')).toBeTruthy();
  });

  it('offers Open Concord when the PWA is already running standalone', async () => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    render(<DownloadPage nextPath="/lenses/code" />);
    expect(await screen.findByText('Concord is already installed')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Concord' })).toHaveAttribute(
      'href',
      '/lenses/code',
    );
  });

  it('does not make pairing controls available to a signed-out visitor', async () => {
    render(<DownloadPage nextPath="/hub" />);
    await waitFor(() => expect(screen.getByText(/sign in to create a code/i)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Get pairing code' })).toBeNull();
  });

  it.each([
    [
      'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      'Install with Safari',
      'Choose Add to Dock.',
    ],
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0',
      'Install with Firefox',
      'Choose Install this site as an app when Firefox offers it.',
    ],
  ])('shows honest desktop instructions for %s', async (userAgent, title, step) => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Desktop' });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
    render(<DownloadPage nextPath="/hub" />);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(step)).toBeTruthy();
  });
});

import { describe, expect, it } from 'vitest';
import { detectInstallPlatform, isInstalledPwa } from '@/lib/pwa/install';

describe('PWA install platform detection', () => {
  it('recognizes the iPhone Safari install path, including iPad desktop mode', () => {
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('ios-safari');
    expect(
      detectInstallPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe('ios-safari');
  });

  it('separates iOS Chrome, desktop Safari, Firefox, and prompt-capable Chromium', () => {
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/130.0 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('ios-other');
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe('desktop-safari');
    expect(
      detectInstallPlatform({
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0',
        platform: 'Linux x86_64',
        maxTouchPoints: 0,
      }),
    ).toBe('desktop-firefox');
    expect(
      detectInstallPlatform({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    ).toBe('chromium');
  });

  it('recognizes installed standalone and iOS standalone modes', () => {
    const nav = { standalone: true } as Navigator & { standalone: boolean };
    const win = {
      matchMedia: () => ({ matches: false }),
    } as unknown as Window;
    expect(isInstalledPwa(win, nav)).toBe(true);

    const desktop = {
      matchMedia: (query: string) => ({ matches: query === '(display-mode: standalone)' }),
    } as unknown as Window;
    expect(isInstalledPwa(desktop, {} as Navigator)).toBe(true);
  });
});

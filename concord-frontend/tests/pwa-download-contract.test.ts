import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

const root = resolve(__dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('public PWA download contract', () => {
  it('keeps /download public and suppresses the global install banner there', () => {
    expect(read('middleware.ts')).toMatch(/['"]\/download['"]/);
    expect(read('lib/lens-chrome.ts')).toMatch(/pathname !== ['"]\/download['"]/);
    expect(read('components/shell/AppShell.tsx')).toMatch(/['"]\/download['"]/);
  });

  it('uses the existing return-to validator and signed-in local pairing API', () => {
    expect(read('app/download/page.tsx')).toContain('validateReturnTo(rawNext)');
    expect(read('components/download/PairingPanel.tsx')).toContain('/api/pwa/pair/start');
    expect(read('components/download/PairClaimPanel.tsx')).toContain('/api/pwa/pair/claim');
    expect(read('components/download/DownloadPage.tsx')).toContain('beforeinstallprompt');
  });

  it('publishes the exact public QR target and no unpublished native-app hints', () => {
    const download = read('components/download/DownloadPage.tsx');
    expect(download).toContain('https://concord-os.org/download?from=qr');
    expect(read('components/shell/AppRootLayout.tsx')).not.toContain('apple-itunes-app');
    expect(read('components/shell/PublicRootLayout.tsx')).not.toContain('android-app://');
  });

  it('adds shortcuts and real narrow/wide screenshots to the manifest', async () => {
    const manifest = JSON.parse(read('app/manifest.json'));
    expect(manifest.id).toBe('/');
    expect(manifest.shortcuts.map((entry: { url: string }) => entry.url)).toEqual(
      ['/lenses/conkay', '/lenses/marketplace', '/lenses/services', '/lenses/wallet'],
    );
    expect(manifest.screenshots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: '390x844', form_factor: 'narrow' }),
        expect.objectContaining({ sizes: '1440x900', form_factor: 'wide' }),
      ]),
    );
    for (const screenshot of manifest.screenshots) {
      const metadata = await sharp(
        readFileSync(resolve(root, `public${screenshot.src}`)),
      ).metadata();
      expect(`${metadata.width}x${metadata.height}`).toBe(screenshot.sizes);
    }
  });

  it('loads a queue reader on the offline page and precaches it', () => {
    expect(read('public/offline.html')).toContain('Queued non-money actions');
    expect(read('public/offline.html')).toContain('/offline.js');
    expect(read('public/offline.js')).toMatch(/purchase\|payment\|trade/);
    expect(read('public/sw-policy.js')).toContain("'/offline.js'");
  });
});

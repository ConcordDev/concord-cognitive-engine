import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Air-gap frontend pins (NEXT_PUBLIC_CONCORD_AIRGAP=1 mirrors the server's
 * CONCORD_AIRGAP=1). External tiles, cloud backup, and video embeds must
 * refuse/fall back locally without dialling out; Monaco must come from the
 * local bundle, never a CDN.
 */

const root = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('airgap frontend flag + tiles', () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_CONCORD_AIRGAP = '1'; });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP;
    delete process.env.NEXT_PUBLIC_CONCORD_TILE_URL;
    delete process.env.NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL;
    vi.restoreAllMocks();
  });

  it('lib/airgap reads the public flag and classifies external URLs', async () => {
    const spec = '../lib/airgap';
    const { isAirgapEnabled, isExternalUrl, airgapOfflineResult } =
      await import(/* @vite-ignore */ spec);
    expect(isAirgapEnabled()).toBe(true);
    expect(isExternalUrl('https://tile.openstreetmap.org/1/2/3.png')).toBe(true);
    expect(isExternalUrl('/tiles/1/2/3.png')).toBe(false);
    expect(isExternalUrl('http://localhost:8080/tiles/1/2/3.png')).toBe(false);
    expect(airgapOfflineResult()).toEqual({ ok: false, error: 'airgap_offline', offline: true });
  });

  it('OSM style has no external tiles under air-gap; local tile URL is honoured', async () => {
    const { getOsmStyle, resolveTileUrl } = await import('@/lib/maplibre/osm');
    const style = getOsmStyle();
    const tiles = (style.sources.osm as { tiles?: string[] }).tiles ?? [];
    expect(tiles.every((t) => !t.includes('openstreetmap.org'))).toBe(true);
    expect(resolveTileUrl()).toBeNull();
    process.env.NEXT_PUBLIC_CONCORD_TILE_URL = '/tiles/{z}/{x}/{y}.png';
    expect(resolveTileUrl()).toBe('/tiles/{z}/{x}/{y}.png');
    const local = getOsmStyle();
    expect((local.sources.osm as { tiles?: string[] }).tiles).toEqual(['/tiles/{z}/{x}/{y}.png']);
  });

  it('terrain contours fetch nothing under air-gap without a local tile URL', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('must not dial'); });
    vi.stubGlobal('fetch', fetchSpy);
    const { contoursIn, resolveTerrainTileUrl } = await import('@/components/environment/flag/contours');
    expect(resolveTerrainTileUrl()).toBeNull();
    const fc = await contoursIn({ west: 0, south: 0, east: 1, north: 1 }, 8);
    expect(fc.features).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('cloud backup bridge refuses every operation without dialling', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('must not dial'); });
    vi.stubGlobal('fetch', fetchSpy);
    localStorage.setItem('concord_cloud_config', JSON.stringify({
      provider: 'gdrive', accessToken: 'test-token', folderId: 'f1',
    }));
    const bridge = await import('@/lib/offline/cloud-bridge');
    expect(bridge.isCloudConnected()).toBe(false);
    const up = await bridge.uploadArtifact(new Blob(['x']), 'x.bin', 'application/octet-stream');
    expect(up).toEqual({ ok: false, error: 'airgap_offline' });
    const ref = {
      provider: 'gdrive' as const, fileId: '1', fileName: 'x.bin',
      size: 1, mimeType: 'application/octet-stream', uploadedAt: new Date().toISOString(),
    };
    expect(await bridge.downloadArtifact(ref)).toBeNull();
    expect(await bridge.deleteArtifact(ref)).toBe(false);
    expect(await bridge.checkCloudConnection()).toEqual({ connected: false, error: 'airgap_offline' });
    expect(await bridge.getCloudUsage()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    localStorage.removeItem('concord_cloud_config');
  });

  it('external video embeds are refused under air-gap; local files still play', async () => {
    const { videoEmbed } = await import('@/components/education/reading/rr');
    expect(videoEmbed('https://www.youtube.com/watch?v=abcdefghijk'))
      .toEqual({ kind: 'offline', src: '' });
    expect(videoEmbed('https://vimeo.com/123456')).toEqual({ kind: 'offline', src: '' });
    expect(videoEmbed('/api/media/abc/stream')).toEqual({ kind: 'file', src: '/api/media/abc/stream' });
  });
});

describe('airgap frontend source pins', () => {
  it('Monaco loads locally in all three editors and no jsdelivr CSP remains', () => {
    for (const rel of [
      'components/code/MonacoWrapper.tsx',
      'components/code/MonacoDiffViewer.tsx',
      'app/lenses/dx-platform/web-editor/page.tsx',
    ]) {
      const src = read(rel);
      expect(src, rel).toContain('ensureLocalMonaco');
      expect(src, rel).not.toContain('cdn.jsdelivr.net');
    }
    expect(read('middleware.ts')).not.toContain('cdn.jsdelivr.net');
  });

  it('launch webcast embed is gated on the air-gap flag', () => {
    const src = read('components/space/LaunchCountdown.tsx');
    expect(src).toContain('isAirgapEnabled');
  });
});

describe('audit-1 D7 frontend pins', () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_CONCORD_AIRGAP = '1'; });
  afterEach(() => { delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP; });

  it('isExternalUrl catches protocol-relative, backslash and metadata/CGNAT forms', async () => {
    const spec = '../lib/airgap';
    const { isExternalUrl } = await import(/* @vite-ignore */ spec);
    for (const u of [
      '//evil.example/x.png',
      'https:\\\\evil.example/x.png',
      '\\\\evil.example/x.png',
      '/\\evil.example/x.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://100.64.1.2/x',
      'https://0.1.2.3/x',
      'https://cdn.plaid.com/link/v2/stable/link-initialize.js',
    ]) {
      expect(isExternalUrl(u), u).toBe(true);
    }
    for (const u of ['/tiles/1/2/3.png', 'http://localhost:8080/x', 'http://127.0.0.1:5050/x',
      'http://192.168.1.10/x', 'data:image/png;base64,AAAA', 'blob:https://localhost/x']) {
      expect(isExternalUrl(u), u).toBe(false);
    }
  });

  it('Plaid bank link is gated on the air-gap flag before any CDN load', () => {
    const src = read('components/finance/desk/BankLink.tsx');
    expect(src).toContain('isAirgapEnabled');
    // The gate must be consulted inside loadPlaid/connect path, not merely imported.
    expect(src.match(/isAirgapEnabled\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('middleware CSP tightens img/media/connect/frame in air-gap builds only', async () => {
    const spec = '../middleware';
    const mod = await import(/* @vite-ignore */ spec);
    expect(typeof mod.buildCsp).toBe('function');
    const airgapCsp: string = mod.buildCsp('nonce123');
    const directive = (csp: string, name: string) =>
      csp.split(';').map((d: string) => d.trim()).find((d: string) => d.startsWith(name)) || '';
    for (const name of ['img-src', 'media-src', 'connect-src', 'frame-src']) {
      expect(directive(airgapCsp, name), name).not.toMatch(/(^|\s)(https:|wss:|ws:)(\s|$)/);
      expect(directive(airgapCsp, name), name).not.toContain('youtube');
    }
    delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP;
    const normalCsp: string = mod.buildCsp('nonce123');
    expect(directive(normalCsp, 'img-src')).toContain('https:');
    expect(directive(normalCsp, 'frame-src')).toContain('youtube');
  });
});

describe('audit-2 M4/R1/R4 + census frontend pins', () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_CONCORD_AIRGAP = '1'; });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP;
    delete process.env.NEXT_PUBLIC_API_URL;
  });

  it('M4: air-gap CSP appends NEXT_PUBLIC_API_URL origin only when local/internal', async () => {
    const spec = '../middleware';
    const mod = await import(/* @vite-ignore */ spec);
    const connectSrc = (csp: string) =>
      csp.split(';').map((d: string) => d.trim()).find((d: string) => d.startsWith('connect-src')) || '';
    for (const apiUrl of [
      'http://198.51.100.7:5050',
      'http://api.example.com:5050',
      'http://169.254.169.254:5050',
      'http://metadata.google.internal:5050',
    ]) {
      process.env.NEXT_PUBLIC_API_URL = apiUrl;
      const csp: string = mod.buildCsp('nonce123');
      expect(connectSrc(csp), apiUrl).not.toContain(new URL(apiUrl).origin);
    }
    for (const apiUrl of [
      'http://localhost:5050',
      'http://127.0.0.1:5050',
      'http://192.168.1.10:5050',
      'http://api:5050',
      'http://concord.internal:5050',
    ]) {
      process.env.NEXT_PUBLIC_API_URL = apiUrl;
      const csp: string = mod.buildCsp('nonce123');
      expect(connectSrc(csp), apiUrl).toContain(new URL(apiUrl).origin);
    }
    // Non-air-gap builds keep the existing explicit-http-origin behaviour.
    delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP;
    process.env.NEXT_PUBLIC_API_URL = 'http://198.51.100.7:5050';
    expect(connectSrc(mod.buildCsp('nonce123'))).toContain('http://198.51.100.7:5050');
  });

  it('R4: isExternalUrl strips ASCII tab/newline in scheme before classifying', async () => {
    const spec = '../lib/airgap';
    const { isExternalUrl } = await import(/* @vite-ignore */ spec);
    for (const u of [
      'ht\ttps://evil.example/x.png',
      'ht\ntps://evil.example/x.png',
      'h\tt\r\ntps://evil.example/x.png',
      '\thttps://evil.example/x.png',
      'https://evil.example/x.png',
    ]) {
      expect(isExternalUrl(u), JSON.stringify(u)).toBe(true);
    }
    expect(isExternalUrl('ht\ttps://localhost:8080/x.png')).toBe(false);
    expect(isExternalUrl('/tiles/1/2/3.png')).toBe(false);
  });

  it('R1: frontend classifier canonicalizes IPv6 metadata spellings', async () => {
    const spec = '../lib/airgap';
    const { isLocalOrInternalHost, isExternalUrl } = await import(/* @vite-ignore */ spec);
    for (const h of [
      'fd00:0ec2::254', 'fd00:ec2::0254', 'fd00:ec2:0:0:0:0:0:254',
      '::ffff:0:a9fe:a9fe', '0:0:0:0:0:ffff:a9fe:a9fe',
    ]) {
      expect(isLocalOrInternalHost(h), h).toBe(false);
    }
    expect(isExternalUrl('https://[fd00:0ec2::254]/latest/meta-data/')).toBe(true);
    expect(isLocalOrInternalHost('fd00:0001::1')).toBe(true);
    expect(isLocalOrInternalHost('fe80:0:0:0::1')).toBe(true);
  });

  it('census: Stripe.js loader refuses offline before script injection', async () => {
    const spec = '../lib/stripe/load-stripe-js';
    const { loadStripeJs } = await import(/* @vite-ignore */ spec);
    const before = document.querySelectorAll('script[src*="js.stripe.com"]').length;
    expect(await loadStripeJs('pk_test_notreal')).toBeNull();
    expect(document.querySelectorAll('script[src*="js.stripe.com"]').length).toBe(before);
    expect(read('lib/stripe/load-stripe-js.ts')).toContain('isAirgapEnabled');
  });

  it('census: default ICE servers are empty offline; no hardcoded Google STUN at call sites', async () => {
    const spec = '../lib/airgap';
    const { defaultIceServers } = await import(/* @vite-ignore */ spec);
    expect(typeof defaultIceServers).toBe('function');
    expect(defaultIceServers()).toEqual([]);
    delete process.env.NEXT_PUBLIC_CONCORD_AIRGAP;
    expect(defaultIceServers().length).toBeGreaterThan(0);
    for (const rel of [
      'components/audio-rooms/RoomStage.tsx',
      'components/collab/CollabSessionViews.tsx',
      'components/concordia/social/ProximityVoiceChat.ts',
      'components/healthcare/TelehealthVideoCall.tsx',
      'components/voice/VoiceMesh.tsx',
      'hooks/useWorldVoice.ts',
      'lib/p2p-dtu.ts',
    ]) {
      const src = read(rel);
      expect(src, rel).not.toContain('stun.l.google.com');
      expect(src, rel).toContain('defaultIceServers');
    }
  });

  it('census: Sentry instrumentation is air-gap gated on client, server and edge', () => {
    for (const rel of ['instrumentation.ts', 'instrumentation-client.ts']) {
      const src = read(rel);
      expect(src, rel).toMatch(/NEXT_PUBLIC_CONCORD_AIRGAP|isAirgapEnabled/);
    }
  });
});

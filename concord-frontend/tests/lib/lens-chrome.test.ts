import { describe, it, expect } from 'vitest';
import {
  isLensPath,
  isListeningLens,
  showsLegalFooter,
  showsInstallBanner,
  showsPlayerBar,
} from '@/lib/lens-chrome';

describe('lens-chrome: inside a lens, the lens owns the screen', () => {
  it('knows a lens path from the lens index and the rest of the site', () => {
    expect(isLensPath('/lenses/chat')).toBe(true);
    expect(isLensPath('/lenses/studio/project')).toBe(true);
    expect(isLensPath('/lenses')).toBe(false);
    expect(isLensPath('/lenses/')).toBe(false);
    expect(isLensPath('/hub')).toBe(false);
    expect(isLensPath('/legal/terms')).toBe(false);
    expect(isLensPath(null)).toBe(false);
  });

  it('keeps the footer and install banner off lenses and on everything else', () => {
    for (const p of ['/lenses/chat', '/lenses/code', '/lenses/photos', '/lenses/world']) {
      expect(showsLegalFooter(p)).toBe(false);
      expect(showsInstallBanner(p)).toBe(false);
    }
    for (const p of ['/hub', '/lenses', '/settings']) {
      expect(showsLegalFooter(p)).toBe(true);
      expect(showsInstallBanner(p)).toBe(true);
    }
  });

  it('treats only the music lens as a listening lens', () => {
    expect(isListeningLens('/lenses/music')).toBe(true);
    expect(isListeningLens('/lenses/music/library')).toBe(true);
    expect(isListeningLens('/lenses/musicx')).toBe(false);
    expect(isListeningLens('/lenses/chat')).toBe(false);
  });

  it('shows a paused player bar outside lenses and on the music lens only', () => {
    expect(showsPlayerBar('/hub', false)).toBe(true);
    expect(showsPlayerBar('/lenses/music', false)).toBe(true);
    expect(showsPlayerBar('/lenses/chat', false)).toBe(false);
    expect(showsPlayerBar('/lenses/studio', false)).toBe(false);
    expect(showsPlayerBar('/lenses/photos', false)).toBe(false);
  });

  it('shows a playing bar everywhere, so playback can always be stopped', () => {
    for (const p of ['/hub', '/lenses/music', '/lenses/chat', '/lenses/studio', '/lenses/code']) {
      expect(showsPlayerBar(p, true)).toBe(true);
    }
  });
});

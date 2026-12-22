'use client';

import { useEffect, useState } from 'react';

export interface SplashScreenProps {
  /** Show the splash. Caller flips to false when ready. */
  visible: boolean;
  /** Override the displayed tagline. Default: "A system for the people" */
  tagline?: string;
  /** Show the brand mark + wordmark. Default true. */
  showLogo?: boolean;
  /** Auto-hide after this many ms. Optional. */
  autoHideMs?: number;
  /** Fired when the splash transitions to hidden. */
  onHidden?: () => void;
}

/**
 * Branded splash overlay used on first paint + cold start.
 *
 * Renders an animated gradient mesh background + the brand mark + the
 * "CONCORD" wordmark + a tagline. Fades out in 600ms when `visible`
 * flips to false; `onHidden` fires after the fade.
 *
 * The animation is pure CSS — no JS RAF — so the splash works even
 * before the React tree has hydrated.
 */
export default function SplashScreen({
  visible,
  tagline = 'A system for the people',
  showLogo = true,
  autoHideMs,
  onHidden,
}: SplashScreenProps) {
  const [mounted, setMounted] = useState(visible);
  const [opacity, setOpacity] = useState(visible ? 1 : 0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      // Allow the element to mount before bumping opacity to 1
      const id = setTimeout(() => setOpacity(1), 16);
      return () => clearTimeout(id);
    }
    setOpacity(0);
    const id = setTimeout(() => {
      setMounted(false);
      onHidden?.();
    }, 620);
    return () => clearTimeout(id);
  }, [visible, onHidden]);

  useEffect(() => {
    if (!visible || !autoHideMs) return;
    const id = setTimeout(() => setOpacity(0), autoHideMs);
    return () => clearTimeout(id);
  }, [visible, autoHideMs]);

  if (!mounted) return null;

  return (
    <div
      role="status"
      aria-label="Loading Concord"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background:
          'radial-gradient(circle at 30% 20%, rgba(95,191,255,0.16) 0%, transparent 60%),' +
          'radial-gradient(circle at 70% 80%, rgba(236,72,153,0.14) 0%, transparent 55%),' +
          'linear-gradient(180deg, #060812 0%, #0a0f1e 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 28,
        opacity,
        transition: 'opacity 600ms cubic-bezier(0.4, 0, 0.2, 1)',
        pointerEvents: opacity > 0.05 ? 'auto' : 'none',
      }}
    >
      {showLogo && (
        // The brand mark — the same tree-in-a-crystal orb the landing page and
        // the sidebar use (it was a separate target-ring glyph here, so a new
        // visitor saw three different logos in their first few seconds).
        // eslint-disable-next-line @next/next/no-img-element -- tiny static SVG shown before hydration settles
        <img src="/logo-cosmic.svg" alt="" aria-hidden="true" width={96} height={96} data-testid="splash-mark" />
      )}
      <div
        style={{
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
          fontSize: 38,
          fontWeight: 600,
          letterSpacing: '0.16em',
          background: 'linear-gradient(90deg, #5fbfff 0%, #a78bfa 50%, #ec4899 100%)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        CONCORD
      </div>
      <div
        style={{
          color: '#94a3b8',
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
          fontSize: 13,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
        }}
      >
        {tagline}
      </div>
    </div>
  );
}

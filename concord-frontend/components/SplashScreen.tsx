'use client';

import { useEffect, useState } from 'react';
import { BrandCrystal } from './BrandCrystal';
import css from './SplashScreen.module.css';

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
 * The loading screen: Concord's crystal in front of an eclipse, over still water.
 * It fades out in 600ms when `visible` flips to false, then calls `onHidden`.
 * All of it is drawn with CSS and SVG, so it is complete on the first paint and
 * moves without waiting for the page's code. It shows no progress, because it
 * does not know any.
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
      className={css.scene}
      style={{ opacity, pointerEvents: opacity > 0.05 ? 'auto' : 'none' }}
    >
      <div className={css.stars} />
      <div className={css.sun}><i className={css.bead} /></div>
      <svg width="0" height="0" aria-hidden="true"><filter id="splash-ripple"><feTurbulence type="fractalNoise" baseFrequency=".003 .05" numOctaves="1" seed="4" /><feDisplacementMap in="SourceGraphic" scale="9" xChannelSelector="R" yChannelSelector="A" /></filter></svg>
      <div className={css.water}>{showLogo && <BrandCrystal id="splash-mirror" className={css.mirror} />}</div>
      {showLogo && <BrandCrystal id="splash-mark" className={css.gem} sweep={css.sweep} />}
      <div className={css.words}>
        <div className={css.name}>CONCORD</div>
        <div className={css.tag}>{tagline}</div>
      </div>
    </div>
  );
}

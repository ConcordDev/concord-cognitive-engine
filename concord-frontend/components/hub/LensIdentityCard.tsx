'use client';

/**
 * LensIdentityCard — the one renderer for a lens wherever it appears.
 * Variants: card (large art), tile (explorer / search), row, chip.
 * LensIdentityMark is the same identity at icon size (sidebar, top bar).
 * Reads the lens's identity metadata (lib/lens-world.ts); with no artwork, or
 * if it fails to load, shows the lens's generated atmosphere instead.
 */

import { useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { LensEntry } from '@/lib/lens-registry';
import { getLensWorld } from '@/lib/lens-world';
import type { AppEntry } from '@/lib/shell/app-directory';
import { APP_ICONS } from '@/lib/shell/app-icons';
import styles from './LensIdentity.module.css';

export type LensIdentityVariant = 'card' | 'tile' | 'row' | 'chip';

interface Props {
  lens: LensEntry;
  variant?: LensIdentityVariant;
  /** Replaces the mood line (e.g. search showing the description). */
  line?: string;
  /** Stagger index for the entrance animation (card variant). */
  index?: number;
  /** Load the art eagerly (above-the-fold cards). */
  priority?: boolean;
}

export function LensIdentityCard({ lens, variant = 'tile', line, index = 0, priority = false }: Props) {
  const world = getLensWorld(lens);
  const [broken, setBroken] = useState(false);
  const Icon = lens.icon;
  const showArt = !!world.art && !broken;
  const vars = {
    '--p': world.palette.primary,
    '--s': world.palette.secondary,
    '--g': world.palette.glow,
    '--i': index,
  } as CSSProperties;
  const text = line ?? world.mood;

  const backdrop = (
    <span className={styles.bg} aria-hidden="true">
      {showArt ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={world.art}
          alt=""
          width={640}
          height={360}
          sizes={variant === 'card' ? '(max-width: 640px) 92vw, 300px' : '200px'}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          className={styles.art}
          onError={() => setBroken(true)}
        />
      ) : (
        <>
          <span className={styles.atmo} data-atmosphere={world.atmosphere} />
          <Icon className={styles.motif} />
        </>
      )}
    </span>
  );

  if (variant === 'chip') {
    return (
      <Link href={lens.path} className={styles.chip} style={vars} data-lens-id={world.id} data-atmosphere={world.atmosphere}>
        <span className={styles.dot} aria-hidden="true" />
        {lens.name}
      </Link>
    );
  }

  if (variant === 'row') {
    return (
      <Link href={lens.path} className={styles.row} style={vars} data-lens-id={world.id} data-atmosphere={world.atmosphere}>
        <span className={styles.thumb}>{backdrop}</span>
        <span className={styles.rowText}>
          <span className={styles.name}>{lens.name}</span>
          <span className={styles.line}>{text}</span>
        </span>
        <ArrowRight className={styles.arrow} aria-hidden="true" />
      </Link>
    );
  }

  return (
    <Link
      href={lens.path}
      className={variant === 'card' ? styles.card : styles.tile}
      style={vars}
      data-lens-id={world.id}
      data-atmosphere={world.atmosphere}
      data-art={showArt ? 'image' : 'generated'}
    >
      {backdrop}
      <span className={styles.shade} aria-hidden="true" />
      <span className={styles.body}>
        <span className={styles.name}>
          {lens.name}
          <ArrowRight className={styles.arrow} aria-hidden="true" />
        </span>
        <span className={styles.line}>{text}</span>
      </span>
    </Link>
  );
}

const SCULPTED_MARKS = new Set(['conkay', 'research', 'studio', 'music', 'creative-writing', 'projects', 'sports']);

/**
 * LensIdentityMark — the icon-size identity for app chrome: the rail, menus,
 * the top bar title. An app on the shelf wears its own drawn icon, or its
 * sculpted one; an older page keeps its artwork, or its generated atmosphere.
 * Not a link; the caller owns the control, and the icon comes alive when that
 * control is pointed at or focused.
 */
export function LensIdentityMark({
  lens,
  size = 28,
  className,
}: {
  lens: AppEntry;
  size?: number;
  className?: string;
}) {
  const world = getLensWorld(lens);
  const [broken, setBroken] = useState(false);
  const Icon = lens.icon;
  const customMark = lens.id === 'world' ? '/lens-identity/game.webp'
    : SCULPTED_MARKS.has(lens.id) ? `/orrery/${lens.id}-icon.webp` : undefined;
  const art = customMark ?? world.art;
  const showArt = !!art && !broken;
  const vars = {
    '--p': world.palette.primary,
    '--s': world.palette.secondary,
    '--g': world.palette.glow,
    width: size,
    height: size,
  } as CSSProperties;
  const icon = lens.shelf && (broken || !customMark) ? APP_ICONS[lens.id] : undefined;
  if (icon) {
    const [Glyph, hue] = icon;
    return (
      <span className={className ? `${styles.app} ${className}` : styles.app} aria-hidden="true"
        style={{ '--h': hue, width: size, height: size } as CSSProperties} data-app-icon={lens.id}>
        <Glyph />
      </span>
    );
  }
  return (
    <span
      className={className ? `${styles.mark} ${className}` : styles.mark}
      style={vars}
      aria-hidden="true"
      data-lens-mark={world.id}
      data-art={showArt ? 'image' : 'generated'}
    >
      {showArt ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={art}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          className={styles.markArt}
          onError={() => setBroken(true)}
        />
      ) : (
        <>
          <span className={styles.atmo} data-atmosphere={world.atmosphere} />
          <Icon className={styles.markIcon} />
        </>
      )}
    </span>
  );
}

/** The lens's identity colours as CSS custom properties (--p / --s / --g). */
export function lensIdentityVars(lens: LensEntry): CSSProperties {
  const world = getLensWorld(lens);
  return { '--p': world.palette.primary, '--s': world.palette.secondary, '--g': world.palette.glow } as CSSProperties;
}

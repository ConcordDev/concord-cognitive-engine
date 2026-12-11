/**
 * The open lens's identity for the shell's lens bar: its accent colour and
 * its family (Create / Build / Work / Library). Rail lenses read the rail's
 * own anchor table, so the bar and the rail can never disagree. Every other
 * lens takes the glow of its own lens-world palette (lib/lens-world.ts), so
 * no two lenses share a bar; non-lens pages get the gem's violet.
 */

import { RAIL_ANCHORS } from './rail-anchors';
import { getLensById } from '@/lib/lens-registry';
import { getLensWorld } from '@/lib/lens-world';

export const GEM_ACCENT = '#a78bfa';

export interface LensIdentity {
  /** Hex accent for the bar's icon chip and underline. */
  color: string;
  /** Rail family label, e.g. "Create"; null outside the rail's lenses. */
  family: string | null;
}

export function lensIdentity(pathname: string | null | undefined): LensIdentity {
  const p = pathname ?? '';
  for (const anchor of RAIL_ANCHORS) {
    for (const tile of anchor.tiles ?? []) {
      if (p === tile.href || p.startsWith(`${tile.href}/`)) {
        return { color: tile.color, family: anchor.label };
      }
    }
  }
  const slug = /^\/lenses\/([^/?#]+)/.exec(p)?.[1];
  const entry = slug ? getLensById(slug) : null;
  if (entry) return { color: getLensWorld(entry).palette.glow, family: null };
  return { color: GEM_ACCENT, family: null };
}

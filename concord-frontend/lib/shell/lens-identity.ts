/**
 * The open lens's identity for the shell's lens bar: its accent colour and
 * its family (Create / Build / Work / Library), read from the rail's own
 * anchor table so the bar and the rail can never disagree.
 *
 * Lenses the rail does not list get the gem's violet and no family.
 */

import { RAIL_ANCHORS } from './rail-anchors';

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
  return { color: GEM_ACCENT, family: null };
}

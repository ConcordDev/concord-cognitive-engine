'use client';

import { useMemo } from 'react';
import { drawPlate } from './plateArt';
import type { Recipe } from './lib';

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * A recipe's plate. With a photo, the photo sits in the well. Without one, the food on the plate
 * is drawn from the recipe's own ingredients (see plateArt.ts). Each time the server records a cook,
 * a notch is cut in the rim: the notches are the cook count, up to twelve.
 */
export function Plate({ recipe, photo, size = 140, fresh, decorative }: {
  recipe: Pick<Recipe, 'id' | 'title' | 'ingredients' | 'cookCount'>; photo?: string | null; size?: number; fresh?: boolean; decorative?: boolean;
}) {
  const d = useMemo(() => drawPlate(recipe), [recipe]);
  const notches = Math.min(12, recipe.cookCount || 0);
  const clipId = `ct-well-${recipe.id}`;
  const label = decorative ? undefined
    : photo ? `Photo of ${recipe.title}`
      : d.empty ? `${recipe.title}: an empty plate, no ingredients recognised yet`
        : `${recipe.title}, drawn from its ingredients: ${d.blobs.map((b) => b.item).join(', ')}`;
  return (
    <svg className={`ct-plate ${fresh ? 'ct-plate-fresh' : ''}`} viewBox="0 0 100 100" width={size} height={size}
      role={decorative ? undefined : 'img'} aria-hidden={decorative ? true : undefined} aria-label={label}>
      <defs>
        <clipPath id={clipId}><circle cx="50" cy="50" r="34" /></clipPath>
      </defs>
      <circle cx="51.5" cy="53" r="47" className="ct-plate-shadow" />
      <circle cx="50" cy="50" r="47" className="ct-plate-rim" />
      <circle cx="50" cy="50" r="41" className="ct-plate-band" />
      <circle cx="50" cy="50" r="36" className="ct-plate-well" />
      {photo ? (
        <image href={photo} x="14" y="14" width="72" height="72" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} />
      ) : (
        <g clipPath={`url(#${clipId})`}>
          {d.blobs.map((b, i) => {
            const cls = `ct-food ct-food-${b.group}`;
            if (b.shape === 1) {
              // a leaf / wedge
              return <path key={i} className={cls} transform={`translate(${b.x} ${b.y}) rotate(${b.rot})`}
                d={`M ${-b.r} 0 Q 0 ${-b.r * 0.9} ${b.r} 0 Q 0 ${b.r * 0.9} ${-b.r} 0 Z`} />;
            }
            if (b.shape === 2) {
              return <rect key={i} className={cls} x={-b.r * 0.8} y={-b.r * 0.7} width={b.r * 1.6} height={b.r * 1.4} rx={b.r * 0.45}
                transform={`translate(${b.x} ${b.y}) rotate(${b.rot})`} />;
            }
            return <ellipse key={i} className={cls} cx={b.x} cy={b.y} rx={b.r} ry={b.r * 0.82} transform={`rotate(${b.rot} ${b.x} ${b.y})`} />;
          })}
          {d.blobs.map((b, i) => <circle key={`h${i}`} className="ct-food-shine" cx={b.x - b.r * 0.3} cy={b.y - b.r * 0.35} r={b.r * 0.22} />)}
        </g>
      )}
      <circle cx="50" cy="50" r="36" className="ct-plate-gloss" />
      {Array.from({ length: notches }, (_, i) => {
        const a = (-90 + i * 30) * (Math.PI / 180);
        return <line key={i} className="ct-plate-notch" x1={50 + Math.cos(a) * 42.5} y1={50 + Math.sin(a) * 42.5} x2={50 + Math.cos(a) * 46} y2={50 + Math.sin(a) * 46} />;
      })}
    </svg>
  );
}

/** The cook count in words beside a plate. */
export function CookTally({ recipe, fresh }: { recipe: Pick<Recipe, 'cookCount' | 'lastCookedAt'>; fresh?: boolean }) {
  if (!recipe.cookCount) return null;
  const when = fmtDate(recipe.lastCookedAt);
  return (
    <span className={`ct-tally ${fresh ? 'ct-tally-fresh' : ''}`} data-testid="cooked-stamp"
      aria-label={`Cooked ${recipe.cookCount} ${recipe.cookCount === 1 ? 'time' : 'times'}${when ? `, last on ${when}` : ''}`}>
      <strong>{recipe.cookCount}×</strong>{when && <time dateTime={recipe.lastCookedAt || undefined}>{when}</time>}
    </span>
  );
}

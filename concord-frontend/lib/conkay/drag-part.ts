/**
 * Drag-parts / in-scene parameter edit (client shape). A pointer drag
 * on a part becomes a typed delta for POST /api/conkay/build/:id/drag
 * (server validates bounds/snap and re-runs solvers). The client never
 * edits geometry cosmetically and never clamps silently: out-of-bound
 * drags are shown as refused by the server response.
 */

export interface DragIntent {
  parameterId: string;
  delta: string; // typed length, e.g. "12 mm"
  snap?: string;
  min?: string;
  max?: string;
}

/** Pixel drag -> typed mm delta at a stated scene scale (mm per pixel). */
export function dragIntentFromPixels(
  parameterId: string,
  dxPx: number,
  mmPerPx: number,
  opts: { snapMm?: number; minMm?: number; maxMm?: number } = {},
): DragIntent {
  if (!Number.isFinite(dxPx) || !Number.isFinite(mmPerPx) || mmPerPx <= 0) {
    throw new Error('drag needs finite pixels and a positive mm-per-pixel scene scale');
  }
  const deltaMm = Math.round(dxPx * mmPerPx * 1000) / 1000;
  return {
    parameterId,
    delta: `${deltaMm} mm`,
    ...(opts.snapMm ? { snap: `${opts.snapMm} mm` } : {}),
    ...(opts.minMm != null ? { min: `${opts.minMm} mm` } : {}),
    ...(opts.maxMm != null ? { max: `${opts.maxMm} mm` } : {}),
  };
}

/** Slider position (mm) -> drag intent from the current value (mm). */
export function dragIntentFromSlider(
  parameterId: string, currentMm: number, targetMm: number,
  opts: { snapMm?: number; minMm?: number; maxMm?: number } = {},
): DragIntent {
  if (!Number.isFinite(currentMm) || !Number.isFinite(targetMm)) {
    throw new Error('slider drag needs finite current/target mm');
  }
  return dragIntentFromPixels(parameterId, targetMm - currentMm, 1, opts);
}

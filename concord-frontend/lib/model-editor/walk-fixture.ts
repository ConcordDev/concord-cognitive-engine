/**
 * Parameter rules for the model-editor walk fixture page
 * (app/lenses/model-editor-walk). The fixture is a TEST surface, not a
 * product route:
 *
 * - Production builds refuse it outright (the page renders nothing).
 * - It never accepts an arbitrary model URL. The only remote source is
 *   the stream URL of the exact parent record named beside it, so the
 *   bytes loaded are the bytes whose provenance a save would inherit —
 *   an arbitrary URL paired with someone else's parent id would be
 *   licence laundering through the fixture.
 * - With no parent, the fixture model is a local import: licence class
 *   unknown, declared as such on save. That is the explicit provenance
 *   decision for fixture content.
 */

export interface WalkFixtureParams {
  /** Fixture is unavailable (production build). */
  gated: boolean;
  parentDtuId?: string;
  sourceUrl?: string;
  title?: string;
  /** True when the fixture content must be declared a local import. */
  localImport: boolean;
}

export function parseWalkFixtureParams(
  search: string,
  nodeEnv: string | undefined,
): WalkFixtureParams {
  if (nodeEnv === 'production') return { gated: true, localImport: true };
  const q = new URLSearchParams(search);
  const parent = q.get('parent') || undefined;
  const url = q.get('url') || undefined;
  const title = q.get('title') || undefined;
  // Parent ids are plain record ids. Anything with a slash, dot-dot,
  // query/fragment or percent-encoding is a traversal attempt against
  // the stream URL (the raw form once let ../ segments ride through
  // URL normalisation to a different endpoint) — reject it outright
  // and fall back to the local-import fixture.
  const safeParent = parent !== undefined
    && /^[A-Za-z0-9][A-Za-z0-9._~-]*$/.test(parent)
    && !parent.includes('..');
  if (parent && url && safeParent) {
    const encoded = encodeURIComponent(parent);
    const allowed = [
      `/api/artifact/${encoded}/stream`,
      `/api/media/${encoded}/stream`,
    ];
    if (allowed.includes(url)) {
      return { gated: false, parentDtuId: parent, sourceUrl: url, title, localImport: false };
    }
  }
  // Anything else — arbitrary URL, parent without its own stream URL,
  // or no params — falls back to the generated TEST model, honestly
  // declared a local import (licence unknown).
  return { gated: false, title, localImport: true };
}

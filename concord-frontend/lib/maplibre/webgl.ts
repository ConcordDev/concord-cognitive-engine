/**
 * Maps need WebGL. A browser without it (or with it switched off) throws
 * when a MapLibre map is built, and that used to take the whole page down.
 * Check first, and let callers show a plain message instead.
 */
export function hasWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return !!canvas.getContext('webgl2');
  } catch {
    return false;
  }
}

export const MAP_NEEDS_WEBGL = 'Map needs WebGL, which this browser has turned off. The list below has everything the map shows.';

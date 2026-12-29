// First-touch referral capture: the first ?ref= a visitor arrives
// with is kept (localStorage) and sent once at registration. Later
// links never overwrite it. The server allowlists codes; unknown
// values fall through to organic assignment there.
const KEY = 'concord_ref';

export function captureRefFromUrl(search: string): string | null {
  try {
    const existing = window.localStorage.getItem(KEY);
    if (existing) return existing;
    const ref = new URLSearchParams(search).get('ref')?.trim().toLowerCase();
    if (ref && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(ref) && ref !== 'organic') {
      window.localStorage.setItem(KEY, ref);
      return ref;
    }
    return null;
  } catch {
    return null;
  }
}

export function storedRef(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

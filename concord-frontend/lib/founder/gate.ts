import { dtuBackendBase } from '@/lib/dtu/public-fetch';

/** Ask the server whether these cookies belong to the founder. Anything but a clear yes is a no. */
export async function founderLetsIn(cookie: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!cookie) return false;
  try {
    const r = await fetchImpl(`${dtuBackendBase()}/api/founder/me`, { headers: { accept: 'application/json', cookie }, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return r.ok && (await r.json())?.ok === true;
  } catch { return false; }
}

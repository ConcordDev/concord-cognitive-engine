// Inside a lens, the lens owns the screen below the top bar
// (docs/LENS_REDESIGN_PLAYBOOK.md: only the left bar and the top bar are
// shared). The lens walks of 2026-12-17 (docs/lens-walks/) found the
// site's bottom-of-window chrome crowding every lens they tried: the legal
// footer made app-style lenses scroll, the install banner sat over
// composers and editors, and a music bar left over from earlier listening
// covered the bottom of Chat, Code and Darkroom while nothing was playing.
//
// These helpers are the one place that decides which of those pieces may
// show on a given path. Outside the lenses (hub, legal pages, settings)
// nothing changes.

/** True on /lenses/<anything>, the paths where a lens owns the screen. */
export function isLensPath(pathname: string | null | undefined): boolean {
  return !!pathname && pathname.startsWith('/lenses/') && pathname.length > '/lenses/'.length;
}

/**
 * Lenses whose job is listening. There the player bar is part of the lens,
 * so it stays up while paused too.
 */
export const LISTENING_LENSES: readonly string[] = ['/lenses/music'];

export function isListeningLens(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return LISTENING_LENSES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** The legal footer shows outside the lenses only. */
export function showsLegalFooter(pathname: string | null | undefined): boolean {
  return !isLensPath(pathname);
}

/** The PWA install banner shows outside the lenses only. */
export function showsInstallBanner(pathname: string | null | undefined): boolean {
  return !isLensPath(pathname) && pathname !== '/download';
}

/**
 * A player bar (the music lens's NowPlayingBar or the chat-song MiniPlayer)
 * shows outside the lenses whenever it has a track, in a listening lens
 * whenever it has a track, and in any other lens only while sound is
 * actually playing. A paused track left over from earlier listening is
 * noise over someone else's work, so it waits until they leave the lens or
 * press play somewhere that shows the bar.
 */
export function showsPlayerBar(pathname: string | null | undefined, audible: boolean): boolean {
  if (audible) return true;
  if (!isLensPath(pathname)) return true;
  return isListeningLens(pathname);
}

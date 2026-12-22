import { useMusicStore } from '@/lib/music/store';
import { isAudible } from '@/lib/music/now-playing-visibility';

/**
 * Pause the site-wide music player when the studio starts playing, so two
 * songs never play over each other. Does nothing when no music is playing,
 * and only loads the player code when there is something to pause.
 */
export async function quietSiteMusic(
  loadPlayer: () => Promise<{ pause(): void }> = async () => (await import('@/lib/music/player')).getPlayer(),
): Promise<boolean> {
  const store = useMusicStore.getState();
  if (!isAudible(store.nowPlaying.playbackState)) return false;
  try {
    (await loadPlayer()).pause();
  } catch {
    // The player failed to load; still mark it paused so the bar steps aside.
  }
  useMusicStore.getState().setPlaybackState('paused');
  return true;
}

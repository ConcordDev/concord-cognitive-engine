'use client';

import { useCallback } from 'react';
import { LinerNotesApp } from '@/components/music/liner/LinerNotesApp';
import { MusicBarStrip } from '@/components/music/MusicBarStrip';
import { MusicLibraryPanel } from '@/components/music/MusicLibraryPanel';
import { MusicRadioPanel } from '@/components/music/MusicRadioPanel';
import { SignedOutMusicBrowse } from '@/components/public/SignedOutMusicBrowse';
import { useAnonBrowse } from '@/lib/anon-browse';

/** /lenses/music: Liner Notes for members, the read-only public catalog for a signed-out visitor. */
export function MusicLensEntry() {
  const anon = useAnonBrowse();
  // Stable parent notification for the mounted panels; they own their own
  // refresh and call this only after a mutation, never on mount.
  const refresh = useCallback(() => {}, []);
  if (anon) return <SignedOutMusicBrowse />;
  return (
    <div>
      <MusicBarStrip />
      <LinerNotesApp />
      <div className="mt-6" data-testid="music-library">
        <MusicLibraryPanel onChange={refresh} />
      </div>
      <div className="mt-6" data-testid="music-radio">
        <MusicRadioPanel onChange={refresh} />
      </div>
    </div>
  );
}

export default MusicLensEntry;

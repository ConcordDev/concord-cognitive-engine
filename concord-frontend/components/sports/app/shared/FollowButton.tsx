'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';
import { openGuestAuth } from '@/lib/guest-bridge';
import { useFollows } from './follows';

export function FollowButton({ league, team, replaces }: { league: string; team: { id: string | null; name: string }; replaces?: string }) {
  const { signedIn, isFollowing, setFollow } = useFollows();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!team.id) return null;
  const id = team.id;
  const on = isFollowing(league, id);
  if (!signedIn) {
    return <button type="button" className="sb-follow" onClick={() => openGuestAuth()}><Star size={16} aria-hidden /> <span>Sign in to follow</span><span className="sr-only"> {team.name}</span></button>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <button
        type="button" className="sb-follow" aria-pressed={on} disabled={busy}
        aria-label={on ? `Unfollow ${team.name}` : `Follow ${team.name}`}
        onClick={async () => { setBusy(true); setNote(await setFollow(league, { id, name: team.name }, !on, replaces)); setBusy(false); }}
      >
        <Star size={16} aria-hidden fill={on ? 'currentColor' : 'none'} /> <span>{on ? 'Following' : 'Follow'}</span>
      </button>
      {note && <span role="alert" className="sb-warn text-sm">{note}</span>}
    </span>
  );
}

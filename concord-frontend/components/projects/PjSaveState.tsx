'use client';

import { useEffect, useState } from 'react';

/**
 * Says only what is true: your browser is online (changes save to your
 * workspace as you make them) or it is offline (they will not). It does not
 * claim a live feed; that old "Connected / Disconnected" chip reported a
 * socket, not whether your work was safe.
 */
export function PjSaveState() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return (
    <span
      role="status"
      data-testid="pj-save-state"
      className={`rounded-full border px-2.5 py-1 text-xs ${online ? 'border-white/10 text-zinc-400' : 'border-amber-400/40 text-amber-300'}`}
    >
      {online ? 'Saved to your workspace as you work' : 'Offline — changes will not save until you reconnect'}
    </span>
  );
}

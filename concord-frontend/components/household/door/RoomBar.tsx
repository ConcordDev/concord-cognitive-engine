'use client';

// The phone room bar: five rooms in one bottom bar (Today, Chores, Food, House, More), arrow keys
// move between them, and "More" opens the rest. It sits over the site's bottom nav on this lens,
// and the lens button floats above it. Hidden from 600px up, where the frame's tab strip serves.
import { useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { Home as HomeIcon, CheckSquare, UtensilsCrossed, Wrench, MoreHorizontal } from 'lucide-react';

export type RoomId = 'Dashboard' | 'Meals' | 'Chores' | 'Home' | 'Calendar' | 'Budget' | 'Emergency' | 'Family' | 'Kids' | 'Pets' | 'Projects' | 'Workshop';

const MAIN: { id: RoomId; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: 'Dashboard', label: 'Today', icon: HomeIcon },
  { id: 'Chores', label: 'Chores', icon: CheckSquare },
  { id: 'Meals', label: 'Food', icon: UtensilsCrossed },
  { id: 'Home', label: 'House', icon: Wrench },
];
const MORE: RoomId[] = ['Family', 'Kids', 'Pets', 'Projects', 'Workshop', 'Calendar', 'Budget', 'Emergency'];

export function nextRoomIndex(current: number, key: string, count: number): number | null {
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export function RoomBar({ room, onRoom }: { room: RoomId; onRoom: (r: RoomId) => void }) {
  const [more, setMore] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const inMore = MORE.includes(room);
  const count = MAIN.length + 1;

  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMore(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more]);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const to = nextRoomIndex(index, e.key, count);
    if (to === null) return;
    e.preventDefault();
    refs.current[to]?.focus();
  };

  const cell = 'flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium';
  return (
    <>
      {more && (
        <div role="menu" aria-label="More rooms" className="fixed inset-x-2 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-[56] grid grid-cols-3 gap-2 rounded-xl border border-[#A9C9BA] bg-[#FBF6EA] p-3 text-[#1C1C1A] sm:hidden">
          {MORE.map((r) => (
            <button key={r} role="menuitem" type="button" onClick={() => { onRoom(r); setMore(false); }}
              className={`min-h-[48px] rounded-lg border border-[#A9C9BA] px-2 text-sm ${room === r ? 'bg-[#1C1C1A] text-[#FBF6EA]' : 'bg-white'}`}>
              {r === 'Emergency' ? 'Contacts' : r === 'Workshop' ? 'DIY' : r}
            </button>
          ))}
        </div>
      )}
      <nav aria-label="Rooms" role="tablist" data-testid="room-bar"
        className="fixed inset-x-0 bottom-0 z-[55] flex border-t border-[#A9C9BA] bg-[#FBF6EA] pb-[env(safe-area-inset-bottom,0px)] text-[#4F5A54] sm:hidden">
        {MAIN.map((m, i) => {
          const on = room === m.id;
          const Icon = m.icon;
          return (
            <button key={m.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" aria-selected={on}
              tabIndex={on || (!MAIN.some((x) => x.id === room) && !inMore && i === 0) ? 0 : -1}
              onClick={() => { setMore(false); onRoom(m.id); }} onKeyDown={(e) => onKeyDown(e, i)}
              className={`${cell} ${on ? 'text-[#1C1C1A] font-semibold' : ''}`}>
              <Icon className="h-5 w-5" />{m.label}
            </button>
          );
        })}
        <button ref={(el) => { refs.current[MAIN.length] = el; }} type="button" role="tab" aria-selected={inMore} aria-haspopup="menu" aria-expanded={more}
          tabIndex={inMore ? 0 : -1} onClick={() => setMore((v) => !v)} onKeyDown={(e) => onKeyDown(e, MAIN.length)}
          className={`${cell} ${inMore ? 'text-[#1C1C1A] font-semibold' : ''}`}>
          <MoreHorizontal className="h-5 w-5" />More
        </button>
      </nav>
    </>
  );
}

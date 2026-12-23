'use client';

/**
 * PlacesBar — the one menu in ConKay: Kay, then the four places. A place with
 * more than one tool shows them beside it (under it on a phone).
 */

import { MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PLACES, placeOf, type WorkshopView } from './places';

export function PlacesBar({ view, onKay, onView, slim = false }: {
  /** The phone drawer is open: only the places, so the model keeps the room. */
  slim?: boolean;
  /** The open view; null while the conversation is the whole screen. */
  view: WorkshopView | null; onKay: () => void; onView: (v: WorkshopView) => void;
}) {
  const place = view ? placeOf(view) : null;
  const tab = (on: boolean) => cn(
    'flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-2 text-[13px] font-medium transition-colors sm:flex-none sm:px-3.5 sm:text-[14px]',
    on ? 'border-[color:var(--ws-arc)] text-[color:var(--ws-text)]' : 'border-transparent text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]',
  );
  return (
    <div className="flex shrink-0 flex-col border-b border-[color:var(--ws-line)] sm:flex-row sm:items-center sm:px-2">
      <nav aria-label="ConKay" className="flex">
        <button type="button" onClick={onKay} aria-current={!view ? 'page' : undefined} data-testid="place-kay" className={tab(!view)}>
          <MessageSquare className={cn('h-4 w-4 max-sm:hidden', !view && 'text-[color:var(--ws-arc)]')} aria-hidden /> Kay
        </button>
        {PLACES.map((p) => (
          <button key={p.id} type="button" onClick={() => onView(p.tools[0].view)} aria-current={place?.id === p.id ? 'page' : undefined} data-testid={`place-${p.id}`} className={tab(place?.id === p.id)}>
            <p.icon className={cn('h-4 w-4 max-sm:hidden', place?.id === p.id && 'text-[color:var(--ws-arc)]')} aria-hidden /> {p.label}
          </button>
        ))}
      </nav>
      {place && place.tools.length > 1 && !slim && (
        <nav aria-label={`${place.label} tools`} className="flex gap-1 overflow-x-auto px-2 max-sm:border-t max-sm:border-[color:var(--ws-line)] sm:ml-2 sm:border-l sm:border-[color:var(--ws-line)] sm:pl-3">
          {place.tools.map((t) => (
            <button key={t.view} type="button" onClick={() => onView(t.view)} aria-current={view === t.view ? 'page' : undefined}
              className={cn('min-h-[40px] shrink-0 rounded-md px-2.5 text-[12.5px] transition-colors sm:min-h-[32px]', view === t.view ? 'bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]' : 'text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]')}>
              {t.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

'use client';

import { useState } from 'react';
import { AudioLines, Bell, Drum, Piano, TrendingUp, Waves } from 'lucide-react';
import { STOCK_CATEGORIES, STOCK_SOUNDS, filterStockSounds, type StockCategory } from '@/lib/daw/stock-sounds';
import { CrateHead, Crates, Nothing, rowGrid, SoundRow, type ShelfProps } from './rows';

const ICONS: Partial<Record<StockCategory, typeof Drum>> = { keys: Piano, bell: Bell, pad: Waves, '808': AudioLines, fx: TrendingUp };

/** One-shots made by Concord's own synth code. */
export function HitShelf({ onAdd, ...s }: ShelfProps & { onAdd: (stockId: string) => void }) {
  const [open, setOpen] = useState<StockCategory | null>(null);
  const searching = !!s.query.trim() || s.onlyStarred;
  if (!open && !searching) {
    return (
      <Crates
        wide={s.wide}
        testId="studio-stock-category"
        onOpen={(id) => setOpen(id as StockCategory)}
        crates={STOCK_CATEGORIES.map((c) => {
          const list = STOCK_SOUNDS.filter((x) => x.category === c.id);
          const Icon = ICONS[c.id] || Drum;
          return { id: c.id, label: c.label, count: list.length, hint: [...new Set(list.map((x) => x.pack))].slice(0, 3).join(', '), icon: <Icon className="h-4 w-4" aria-hidden /> };
        })}
      />
    );
  }
  const list = filterStockSounds(s.query, searching ? 'all' : open || 'all').filter((x) => !s.onlyStarred || s.starred.has(`stock:${x.id}`));
  return (
    <>
      {!searching && <CrateHead label={STOCK_CATEGORIES.find((c) => c.id === open)?.label || ''} onBack={() => setOpen(null)} />}
      {list.length === 0 && <Nothing>{s.onlyStarred ? 'No starred hits yet. Tap the star beside a sound to keep it here.' : 'No hit matches that.'}</Nothing>}
      <div className={rowGrid(s.wide)}>
        {list.map((x) => (
          <SoundRow
            key={x.id}
            {...s}
            testId="studio-stock-sound"
            item={{ kind: 'stock', id: x.id }}
            name={x.name}
            detail={x.pack}
            badge={x.seconds < 10 ? `${x.seconds.toFixed(1)}s` : `${x.seconds}s`}
            title="Click to place it at the playhead, or drag it onto a track or a drum pad"
            payload={{ type: 'stock', stockId: x.id }}
            onAdd={() => onAdd(x.id)}
          />
        ))}
      </div>
    </>
  );
}

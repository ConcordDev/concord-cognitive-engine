'use client';

import { ArrowUpRight } from 'lucide-react';
import { LensIdentityMark, lensIdentityVars } from '@/components/hub/LensIdentityCard';
import { useAppDirectory } from '@/lib/shell/app-directory';
import { SHELF_CATEGORIES, type ShelfCategory } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';
import styles from './AppShelves.module.css';

export function AppShelves({ compact = false }: { compact?: boolean }) {
  const apps = useAppDirectory();
  const show = useUIStore((s) => s.setSidebarOpen);
  const categories = Object.keys(SHELF_CATEGORIES) as ShelfCategory[];
  return (
    <div className={compact ? styles.list : styles.grid} role="group" aria-label="App shelves">
      {categories.map((id) => {
        const inside = apps.filter((app) => app.shelf?.category === id);
        if (!inside.length) return null;
        return (
          <button key={id} type="button" aria-haspopup="dialog" style={lensIdentityVars(inside[0])}
            onClick={() => show(true, id)}>
            <span className={styles.art} aria-hidden>
              {inside.slice(0, compact ? 1 : 3).map((app) => (
                <LensIdentityMark key={app.id} lens={app} size={compact ? 28 : 46} />
              ))}
            </span>
            {SHELF_CATEGORIES[id]}<ArrowUpRight aria-hidden size={16} />
          </button>
        );
      })}
    </div>
  );
}

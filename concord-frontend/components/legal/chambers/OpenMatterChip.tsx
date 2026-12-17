'use client';

/** OpenMatterChip — shows which matter the rooms are working on, with a clear button (dossier step 12). */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { setOpenMatter, useOpenMatter, useLegalDataVersion } from './matterContext';

export function OpenMatterChip() {
  const id = useOpenMatter();
  const version = useLegalDataVersion();
  const [name, setName] = useState('');

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void lensRun({ domain: 'legal', action: 'matters-list', input: {} })
      .then((r) => {
        if (cancelled) return;
        const m = ((r.data?.result?.matters || []) as Array<{ id: string; name: string }>).find((x) => x.id === id);
        setName(m?.name || '');
      })
      .catch(() => { if (!cancelled) setName(''); });
    return () => { cancelled = true; };
  }, [id, version]);

  if (!id) return null;
  return (
    <p className="mt-3 inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--ch-foolscap)] px-3 py-1 text-xs text-[var(--ch-foolscap-text)]" data-testid="open-matter-chip">
      <span className="truncate">Working on: <strong>{name || 'open matter'}</strong></span>
      <button type="button" onClick={() => setOpenMatter('')} aria-label="Clear open matter" className="rounded-full p-0.5 hover:bg-black/10">
        <X className="h-3 w-3" />
      </button>
    </p>
  );
}

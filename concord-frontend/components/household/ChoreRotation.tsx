'use client';

/**
 * ChoreRotation — hands the household's real chores around the real people
 * (the Family list) and saves each chore's new assignee.
 */

import { useMemo, useState } from 'react';
import { Wand2, Loader2, Check } from 'lucide-react';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { ds } from '@/lib/design-system';
import { rotate, type ChoreData, type ChoreRecord } from './chore-model';

export function ChoreRotation() {
  const chores = useLensData<ChoreData>('household', 'Chore', { noSeed: true });
  const family = useLensData<{ name?: string }>('household', 'FamilyMember', { noSeed: true });
  const [shift, setShift] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const list = chores.items as unknown as ChoreRecord[];
  const people = useMemo(() => family.items.map((f) => f.title).filter(Boolean), [family.items]);
  const plan = useMemo(() => rotate(list, people, shift), [list, people, shift]);

  if (chores.isLoading || family.isLoading) return <div className="flex items-center justify-center py-6 text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  if (people.length === 0) return <p className={ds.textMuted}>Add the people who live here first (Family), then you can share the chores out between them.</p>;
  if (list.length === 0) return <p className={ds.textMuted}>No chores to share out yet.</p>;

  const apply = async () => {
    setSaving(true); setError(''); setSaved(false);
    try {
      for (const p of plan) {
        const c = list.find((x) => x.id === p.id);
        if (!c || c.data.assignee === p.to) continue;
        await chores.update(c.id, { data: { ...c.data, assignee: p.to } as unknown as ChoreData });
      }
      setSaved(true);
      setShift((s) => s + 1);
    } catch {
      setError('Could not save the new assignments. Nothing was lost; try again.');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-3">
      <h3 className={ds.heading3}>Share the chores out</h3>
      <p className={ds.textMuted}>{people.length} {people.length === 1 ? 'person' : 'people'}: {people.join(', ')}. Pressing Apply moves each chore to the next person in line.</p>
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {plan.map((p) => (
          <li key={p.id} className="flex items-center justify-between rounded border border-lattice-border px-2 py-1.5 text-sm text-white">
            <span className="truncate">{p.title}</span>
            <span className="flex items-center gap-2">
              {p.from && p.from !== p.to && <span className={`${ds.textMuted} line-through`}>{p.from}</span>}
              <span className="text-neon-cyan">{p.to}</span>
            </span>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {saved && <p role="status" className="text-xs text-green-400 flex items-center gap-1"><Check className="w-3 h-3" /> Saved. Everyone&apos;s chores are updated.</p>}
      <button type="button" className={ds.btnPrimary} onClick={() => void apply()} disabled={saving}>
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />} Apply
      </button>
    </div>
  );
}

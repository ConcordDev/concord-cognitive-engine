'use client';

import { useEffect, useState } from 'react';
import { Bell, Car, Cloud, Cog, Droplets, DoorOpen, Footprints, Hammer, House, MapPin, PawPrint, Repeat, Sparkles, Tornado, Users, Waves, Wind } from 'lucide-react';
import { EFFECT_GROUPS, effectCredit, effectsNow, effectSeconds, filterEffects, loadEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import { CrateHead, Crates, Nothing, rowGrid, SoundRow, Wave, type ShelfProps } from './rows';

const ICONS: Record<string, typeof Bell> = {
  transitions: Sparkles, whooshes: Wind, impacts: Hammer, weather: Cloud, water: Droplets, ambience: MapPin, people: Users, footsteps: Footprints, doors: DoorOpen, home: House, foley: Waves, machines: Cog, vehicles: Car, signals: Bell, animals: PawPrint, texture: Tornado,
};
const PAGE = 80;
const time = (sec: number) => (sec < 10 ? `${sec.toFixed(1)}s` : `${Math.round(sec)}s`);

export function EffectShelf({ onAdd, ...s }: ShelfProps & { onAdd: (effectId: string) => void | Promise<void> }) {
  const [all, setAll] = useState<SoundEffect[] | null>(effectsNow);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState({ key: '', n: PAGE });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (all) return;
    let alive = true;
    loadEffects().then((l) => { if (alive) setAll(l); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [all, tries]);

  if (!all) {
    return failed ? (
      <Nothing>
        The effects list didn&apos;t load. <button type="button" className="underline underline-offset-2 hover:text-[var(--bo-text)]" onClick={() => { setFailed(false); setTries((n) => n + 1); }}>Try again</button>
      </Nothing>
    ) : <Nothing><span role="status">Opening the effects shelf…</span></Nothing>;
  }
  const searching = !!s.query.trim() || s.onlyStarred;
  if (!open && !searching) {
    return (
      <Crates
        wide={s.wide}
        testId="studio-effect-crate"
        onOpen={setOpen}
        crates={EFFECT_GROUPS.map(({ id, label }) => {
          const list = all.filter((e) => e.group === id);
          const Icon = ICONS[id] || Waves;
          return { id, label, count: list.length, hint: [...new Set(list.map((e) => e.name.replace(/[ ,]+\d.*$/, '')))].slice(0, 3).join(', '), icon: <Icon className="h-4 w-4" aria-hidden /> };
        })}
      />
    );
  }
  const list = filterEffects(all, s.query, searching ? 'all' : open || 'all').filter((e) => !s.onlyStarred || s.starred.has(`effect:${e.id}`));
  const listKey = `${s.query}|${open}|${s.onlyStarred}`;
  const n = shown.key === listKey ? shown.n : PAGE;
  return (
    <>
      {!searching && <CrateHead label={EFFECT_GROUPS.find((g) => g.id === open)?.label || ''} onBack={() => setOpen(null)} />}
      {list.length === 0 && <Nothing>{s.onlyStarred ? 'No starred effects yet. Tap the star beside a sound to keep it here.' : 'No effect matches that. Try one plain word: rain, door, crowd, bell.'}</Nothing>}
      <div className={rowGrid(s.wide)}>
        {list.slice(0, n).map((e) => {
          const credit = effectCredit(e);
          return (
            <SoundRow
              key={e.id}
              {...s}
              testId="studio-effect"
              item={{ kind: 'effect', id: e.id }}
              name={e.name}
              badge={<span className="inline-flex items-center gap-1">{e.loop ? <Repeat className="h-2.5 w-2.5" aria-label="Loops" /> : null}{time(effectSeconds(e))}</span>}
              extra={<Wave peaks={e.peaks} active={s.preview?.key === `effect:${e.id}`} />}
              detail={credit.text}
              title={`${credit.text}. Click to place it at the playhead, or drag it onto the timeline${e.loop ? '. It repeats without a gap for as long as you stretch it' : ''}.`}
              payload={{ type: 'effect', effectId: e.id }}
              onAdd={() => onAdd(e.id)}
            />
          );
        })}
      </div>
      {list.length > n && <button type="button" onClick={() => setShown({ key: listKey, n: n + PAGE })} className="bo-key mx-2 mb-2 h-7 rounded px-3 text-[11px]">Show {Math.min(PAGE, list.length - n)} more</button>}
    </>
  );
}

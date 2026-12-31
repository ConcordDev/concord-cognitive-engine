'use client';

import { useMemo, useState } from 'react';
import { AudioWaveform, Bell, Cloud, Drum, Globe, Guitar, Megaphone, Music3, Piano, Speaker, Wind } from 'lucide-react';
import type { DAWProject } from '@/lib/daw/types';
import { instrumentOptions } from '@/lib/daw/presets';
import { FAMILIES, recordedInstrument, recordedKit } from '@/lib/daw/sounds/recorded';
import { CrateHead, Crates, Nothing, rowGrid, SoundRow, type ShelfProps } from './rows';

interface Entry { id: string; name: string; shelf: string; about: string; words: string }

const ICONS: Record<string, typeof Piano> = {
  drums: Drum, keys: Piano, mallets: Bell, guitars: Guitar, basses: Speaker, strings: Music3, brass: Megaphone, winds: Wind, world: Globe, atmos: Cloud, synths: AudioWaveform,
};
const SHELVES = [{ id: 'drums', label: 'Drum kits' }, ...FAMILIES, { id: 'synths', label: 'Synths' }];
const BUILT_IN: Record<string, string> = {
  'drums:808': 'Drum machine made in the browser. Trap, drill, house.',
  'drums:acoustic': 'Synthesized acoustic kit.',
  'drums:sampler': 'Chop any sound across the pads.',
};

/** One good sound of each kind, so a first song starts without a search. */
const FIRST_PICKS = ['drums:808', 'drums:kit-tight', 'rec:grand-piano', 'rec:clean-guitar', 'rec:finger-bass', 'bass-808', 'rec:strings', 'rec:flute'];

export function instrumentEntries(presets: DAWProject['synthPresets']): Entry[] {
  return instrumentOptions(presets).map((o) => {
    const rec = recordedInstrument(o.id) || recordedKit(o.id);
    const shelf = o.kind === 'drums' ? 'drums' : o.kind === 'recorded' ? o.category : 'synths';
    const about = rec?.about || BUILT_IN[o.id] || `Synth ${o.category}`;
    return { id: o.id, name: o.name, shelf, about, words: `${o.name} ${o.category} ${SHELVES.find((s) => s.id === shelf)?.label} ${about} ${(rec?.tags || []).join(' ')}`.toLowerCase() };
  });
}

export function InstrumentShelf({ project, onAdd, ...s }: ShelfProps & { project: DAWProject; onAdd: (instrumentId: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const all = useMemo(() => instrumentEntries(project.synthPresets), [project.synthPresets]);
  const words = s.query.toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0 || s.onlyStarred;
  const row = (e: Entry) => (
    <SoundRow
      key={e.id}
      {...s}
      testId="studio-browser-instrument"
      item={{ kind: 'instrument', id: e.id }}
      name={e.name}
      detail={e.about}
      title={`${e.about} Click to add a track with this sound, or drag it onto a track.`}
      payload={{ type: 'instrument', instrumentId: e.id }}
      onAdd={() => onAdd(e.id)}
    />
  );
  if (!open && !searching) {
    return (
      <>
      <h3 className="px-2.5 pt-2 text-[11px] text-[var(--bo-soft)]">Good ones to start with</h3>
      <div className={rowGrid(s.wide)} data-testid="studio-first-picks">{FIRST_PICKS.flatMap((id) => all.filter((e) => e.id === id)).map(row)}</div>
      <h3 className="px-2.5 pt-2 text-[11px] text-[var(--bo-soft)]">Every sound, by kind</h3>
      <Crates
        wide={s.wide}
        testId="studio-instrument-crate"
        onOpen={setOpen}
        crates={SHELVES.map(({ id, label }) => {
          const list = all.filter((e) => e.shelf === id);
          const Icon = ICONS[id] || Piano;
          return { id, label, count: list.length, hint: list.slice(0, 3).map((e) => e.name).join(', '), icon: <Icon className="h-4 w-4" aria-hidden /> };
        })}
      />
      </>
    );
  }
  const list = all.filter((e) => (searching || e.shelf === open) && words.every((w) => e.words.includes(w)) && (!s.onlyStarred || s.starred.has(`instrument:${e.id}`)));
  return (
    <>
      {!searching && <CrateHead label={SHELVES.find((x) => x.id === open)?.label || ''} onBack={() => setOpen(null)} />}
      {list.length === 0 && <Nothing>{s.onlyStarred ? 'No starred instruments yet. Tap the star beside any sound to keep it here.' : 'No instrument matches that.'}</Nothing>}
      <div className={rowGrid(s.wide)}>
        {list.map(row)}
      </div>
    </>
  );
}

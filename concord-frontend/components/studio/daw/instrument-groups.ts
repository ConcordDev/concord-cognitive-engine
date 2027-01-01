import type { instrumentOptions } from '@/lib/daw/presets';
import { FAMILIES } from '@/lib/daw/sounds/recorded';

const SYNTH_LABELS: Record<string, string> = { bass: 'Synth basses', keys: 'Synth keys', lead: 'Synth leads', pad: 'Synth pads', pluck: 'Synth plucks', strings: 'Synth strings' };

/** The instrument list in shelf order: recorded families first, then the synths. A drum track lists its kits first. */
export function instrumentGroups(opts: ReturnType<typeof instrumentOptions>, first: 'drums' | 'notes'): Array<{ label: string; list: typeof opts }> {
  const drums = [{ label: 'Drum kits', list: opts.filter((o) => o.kind === 'drums') }];
  const recorded = FAMILIES.map((f) => ({ label: f.label, list: opts.filter((o) => o.kind === 'recorded' && o.category === f.id) }));
  const synths = opts.filter((o) => o.kind === 'synth');
  const kinds = [...new Set([...Object.keys(SYNTH_LABELS), ...synths.map((o) => o.category)])];
  const rest = kinds.map((c) => ({ label: SYNTH_LABELS[c] || `Synth ${c}`, list: synths.filter((o) => o.category === c) }));
  return (first === 'drums' ? [...drums, ...recorded, ...rest] : [...recorded, ...rest, ...drums]).filter((g) => g.list.length);
}

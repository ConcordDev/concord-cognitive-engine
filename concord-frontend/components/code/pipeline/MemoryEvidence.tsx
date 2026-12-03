'use client';

/**
 * CC-UI-07: "Seen before" memory evidence for one ticket (server lib: memory.js, CC-MEM-05).
 * Shows only what the server returned. Seed and private items carry different badges, and
 * a text-overlap match says so: it is a word match, not semantic search. Evidence is shown
 * to the person and the model; nothing here applies it.
 */

export interface MemoryItem { id: string; title: string; snippet: string; source?: string; origin: 'seed' | 'private'; match: 'signature' | 'text-overlap'; weight?: number }

const ORIGIN = { seed: 'Concord pattern', private: 'Your pattern' } as const;
const MATCH = { signature: 'same failure signature', 'text-overlap': 'similar words' } as const;

export function MemoryEvidence({ items }: { items: MemoryItem[] | null }) {
  if (items === null) return null; // memory is off or not connected: say nothing rather than "none found"
  const shown = items.filter((i) => i && i.source === 'memory' && (i.origin === 'seed' || i.origin === 'private')).slice(0, 8);
  return (
    <section className="border-t pf-rule p-2 text-[12px]" aria-label="Seen before" data-testid="pf-memory">
      <p className="pf-label">Seen before</p>
      {!shown.length && <p className="pf-faint">No earlier fix matched this ticket.</p>}
      <ul>
        {shown.map((i) => (
          <li key={i.id} className="pt-1" data-testid={`pf-memory-${i.id}`}>
            <span className="rounded border pf-rule px-1 text-[10px]" data-origin={i.origin}>{ORIGIN[i.origin]}</span>{' '}
            <span>{i.title}</span>
            <span className="pf-faint"> · {MATCH[i.match] ?? 'match'}</span>
            <p className="pf-faint">{i.snippet}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

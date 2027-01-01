/**
 * places — ConKay's four places. Build is the design itself; Test is what the
 * solvers say and the tools to ask them more; Make is getting it into the real
 * world; My work is everything kept. Every tool lives in exactly one place, and
 * its ?view= address is unchanged, so old links still land where they did.
 */

import { Box, FlaskConical, FolderOpen, Hammer } from 'lucide-react';

export type WorkshopView = 'table' | 'hood' | 'chain' | 'phase2' | 'make' | 'duct' | 'wall' | 'idea' | 'sculpt';
export type PlaceId = 'build' | 'test' | 'make' | 'work';

export interface Place { id: PlaceId; label: string; icon: typeof Box; tools: Array<{ view: WorkshopView; label: string }> }

export const PLACES: Place[] = [
  { id: 'build', label: 'Build', icon: Box, tools: [{ view: 'table', label: 'Design' }, { view: 'sculpt', label: 'From scratch' }] },
  { id: 'test', label: 'Test', icon: FlaskConical, tools: [{ view: 'hood', label: 'Results' }, { view: 'chain', label: 'Solver chain' }, { view: 'phase2', label: 'Test bench' }] },
  { id: 'make', label: 'Make', icon: Hammer, tools: [{ view: 'make', label: 'This design' }, { view: 'idea', label: 'One idea' }, { view: 'duct', label: 'Duct takeoff' }] },
  { id: 'work', label: 'My work', icon: FolderOpen, tools: [{ view: 'wall', label: 'Everything' }] },
];

const VIEWS = new Set<string>(PLACES.flatMap((p) => p.tools.map((t) => t.view)));
export const isView = (v: string | null): v is WorkshopView => Boolean(v && VIEWS.has(v));
export const placeOf = (v: WorkshopView): Place => PLACES.find((p) => p.tools.some((t) => t.view === v)) ?? PLACES[0];

/** `?stage=` names a place (build, test, make, work; "workshop" means Build)
 *  and opens that place's first tool. Anything else is not a place. */
export function viewForStage(stage: string | null): WorkshopView | null {
  if (!stage) return null;
  const id = stage.toLowerCase() === 'workshop' ? 'build' : stage.toLowerCase();
  const place = PLACES.find((p) => p.id === id || p.label.toLowerCase() === id);
  return place ? place.tools[0].view : null;
}

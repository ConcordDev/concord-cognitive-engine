import { useMemo } from 'react';
import { useHUDContext } from '@/components/world/concordia-hud/HUDContextProvider';
import { LENS_REGISTRY, isLensVisible, meetsExpertiseGate, type LensEntry } from '@/lib/lens-registry';
import { scoreEntry, WEAK_MATCH } from '@/lib/palette-search';
import { TRY_LENSES } from '@/lib/try-lenses';
import { useUIStore } from '@/store/ui';

export function useAppDirectory() {
  const role = useUIStore((s) => s.userRole);
  const level = useHUDContext((s) => s.expertiseLevel);
  return useMemo(() => LENS_REGISTRY.filter((app) =>
    app.id !== 'hub' && app.id !== 'global' && isLensVisible(app.id, role) && meetsExpertiseGate(app, level)
  ), [role, level]);
}

export function resolveApps(ids: readonly string[], apps: LensEntry[]) {
  return ids.flatMap((id) => apps.find((app) => app.id === id) ?? []);
}

export function appName(app: LensEntry) {
  return TRY_LENSES.find((link) => link.lensId === app.id)?.name ?? app.name;
}

export function searchApps(apps: LensEntry[], query: string) {
  if (!query.trim()) return [];
  const scored = apps.map((app) => ({ app, score: scoreEntry(app, query) }))
    .filter(({ score }) => score !== -1)
    .sort((a, b) => a.score - b.score || a.app.order - b.app.order);
  const strong = scored.filter(({ score }) => score < WEAK_MATCH);
  return (strong.length ? strong : scored).map(({ app }) => app);
}

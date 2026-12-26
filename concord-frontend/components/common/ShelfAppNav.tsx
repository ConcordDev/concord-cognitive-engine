'use client';

/**
 * ShelfAppNav — "More in <app>" for a lens that belongs to one of the
 * owner's shelf apps (lib/shell/shelf.ts, the final list). The older
 * destination groups disagreed with the shelf for 50 lenses (Agriculture
 * said "More in Lab", Carpentry's tab said Trades), so the shelf, the
 * owner's decided structure, is the one source: the app's own page and the
 * older pages that fold into it.
 */

import { usePathname } from 'next/navigation';
import { getLensById } from '@/lib/lens-registry';
import { getShelfApp, homeLens } from '@/lib/shell/shelf';
import { WorkspaceTabs } from '@/components/common/WorkspaceTabs';

export function shelfTabs(appId: string) {
  const app = getShelfApp(appId);
  if (!app) return null;
  const home = getLensById(homeLens(app));
  if (!home) return null;
  const members = app.folds
    .map((id) => getLensById(id))
    .filter((l): l is NonNullable<typeof l> => Boolean(l) && l!.id !== home.id);
  if (members.length === 0) return null;
  return {
    app,
    tabs: [
      { id: home.id, label: app.name, path: home.path, icon: home.icon },
      ...members.map((lens) => ({ id: lens.id, label: lens.tabLabel || lens.name, path: lens.path, icon: lens.icon })),
    ],
  };
}

export function ShelfAppNav({ appId }: { appId: string }) {
  const pathname = usePathname();
  const nav = shelfTabs(appId);
  if (!nav) return null;
  return <WorkspaceTabs tabs={nav.tabs} activePath={pathname} label={`${nav.app.name} workspace navigation`} />;
}

export default ShelfAppNav;

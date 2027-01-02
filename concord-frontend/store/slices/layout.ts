import type { StateCreator } from 'zustand';

import { getShelfApp, parentApp } from '@/lib/shell/shelf';

const pinOf = (id: string) => (getShelfApp(id) ?? parentApp(id))?.id ?? id;

export interface LayoutSlice {
  sidebarOpen: boolean;
  sidebarView: 'apps' | 'pins' | 'recent';
  pinnedApps: string[];
  toggleAppPin: (id: string) => void;
  /** Home's sections in this person's order, and the ones they put away. */
  homeOrder: string[];
  homeHidden: string[];
  /** Apps they asked Home to stop suggesting. */
  mutedApps: string[];
  setDesk: (desk: Partial<Pick<LayoutSlice, 'pinnedApps' | 'homeOrder' | 'homeHidden' | 'mutedApps'>>) => void;
  sidebarCollapsed: boolean;
  startHereOpen: boolean;
  commandPaletteOpen: boolean;
  theme: 'dark' | 'light';
  fullPageMode: boolean;
  // Viewport height covered by the PWA install banner while it is showing
  // (px, measured from the banner's real rect — includes the bottom-bar +
  // safe-area clearance it sits above). 0 when hidden/dismissed. Published
  // by InstallPrompt so floating chrome can keep clear of the banner
  // (HelpButton) and <main> can reserve matching scroll padding (AppShell).
  installBannerFootprint: number;

  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean, view?: LayoutSlice['sidebarView']) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setStartHereOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setFullPageMode: (mode: boolean) => void;
  setInstallBannerFootprint: (px: number) => void;
}

export const createLayoutSlice: StateCreator<LayoutSlice, [], [], LayoutSlice> = (set) => ({
  sidebarOpen: false,
  sidebarView: 'apps',
  pinnedApps: ['conkay', 'studio', 'research'],
  toggleAppPin: (id) => set(({ pinnedApps }) => ({
    // A pin saved on an older page is a pin on the app that page now belongs to.
    pinnedApps: pinnedApps.some((pin) => pinOf(pin) === id)
      ? pinnedApps.filter((pin) => pinOf(pin) !== id)
      : [...pinnedApps, id],
  })),
  homeOrder: [],
  homeHidden: [],
  mutedApps: [],
  setDesk: (desk) => set(desk),
  // Thin icon rail by default (lens north stars); users can still expand it.
  sidebarCollapsed: true,
  startHereOpen: false,
  commandPaletteOpen: false,
  theme: 'dark',
  fullPageMode: false,
  installBannerFootprint: 0,

  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen, sidebarView: 'apps' })),
  setSidebarOpen: (open, view = 'apps') => set({ sidebarOpen: open, sidebarView: view }),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  setStartHereOpen: (open) => set({ startHereOpen: open }),
  toggleCommandPalette: () => set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setTheme: (theme) => set({ theme }),
  setFullPageMode: (mode) => set({ fullPageMode: mode }),
  setInstallBannerFootprint: (px) => set({ installBannerFootprint: Math.max(0, Math.round(px)) }),
});

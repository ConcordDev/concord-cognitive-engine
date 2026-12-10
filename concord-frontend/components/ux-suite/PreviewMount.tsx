'use client';

/**
 * PreviewMount — FIX-ux-suite-002.
 *
 * The Preview tab mounts the component itself, interactive — not only
 * an inspector shell (tag + state + JSON props). Each catalog entry maps
 * to its real component:
 *
 * - Components that fetch their own data mount bare (AchievementSystem,
 *   ProgressionPanel, DailyRituals, EnvironmentalStorytelling,
 *   WorldTravel, AgentBuilder, MobileCompanion, SettingsPanel,
 *   SoundSystem). Their loading / empty / error states are their own.
 * - Where a workbench prop genuinely maps onto the component's real
 *   prop it is passed through (AccessibilityPanel's font scale /
 *   motion / contrast, AnalyticsDashboard's time range,
 *   SeasonalContent's season). Where the workbench schema has no
 *   counterpart in the real interface the mount uses the component's
 *   own data path and the schema prop stays in the inspector detail
 *   below — the schema is the workbench's prop model, not the
 *   component's interface, and the mount does not pretend otherwise.
 * - Provider wrappers (AdaptiveComplexity, SecretsDiscovery,
 *   HiddenAssistance) mount with a small labelled sandbox probe child
 *   that consumes the context read-only, so the provider is observably
 *   live instead of an empty shell.
 * - SaveSystem reuses its live mount's data path (/api/save/status +
 *   /api/save/manual) with the same pending / error honesty.
 *
 * Three entries cannot mount in the sandbox and fall back to the honest
 * inspector with the reason stated in place of a fake render:
 * ARPreview needs a DTU artifact; LensPluginSystem needs the
 * installed-plugin catalogue, which the workbench has no macro for;
 * DistrictTimeline needs a district. Unknown names fall back to the
 * inspector too, which keeps the workbench usable for any catalog the
 * server returns.
 */

import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { Award, Backpack, CalendarDays, Coins, Database, Globe, Users } from 'lucide-react';
import { api } from '@/lib/api/client';
import AccessibilityPanel from '@/components/world-lens/AccessibilityPanel';
import { SettingsPanel } from '@/components/world-lens/SettingsPanel';
import SaveSystem from '@/components/world-lens/SaveSystem';
import SoundSystem from '@/components/world-lens/SoundSystem';
import AdaptiveComplexity, { useAdaptiveComplexity } from '@/components/world-lens/AdaptiveComplexity';
import AchievementSystem from '@/components/world-lens/AchievementSystem';
import ProgressionPanel from '@/components/world-lens/ProgressionPanel';
import DailyRituals from '@/components/world-lens/DailyRituals';
import SecretsDiscovery, { useDiscovery } from '@/components/world-lens/SecretsDiscovery';
import SeasonalContent from '@/components/world-lens/SeasonalContent';
import EnvironmentalStorytelling from '@/components/world-lens/EnvironmentalStorytelling';
import WorldTravel from '@/components/world-lens/WorldTravel';
import AgentBuilder from '@/components/world-lens/AgentBuilder';
import AnalyticsDashboard from '@/components/world-lens/AnalyticsDashboard';
import HiddenAssistance, { useHiddenAssistance } from '@/components/world-lens/HiddenAssistance';
import MobileCompanion from '@/components/world-lens/MobileCompanion';

export type PropValues = Record<string, unknown>;

type MountAdapter = ComponentType<{ props: PropValues }>;

/* ── AccessibilityPanel: the workbench's three props map onto the real
   settings (fontScale -> textScale, reduceMotion, highContrast). The
   rest of the settings keep the component's defaults. Toggles inside
   the mount are preview-local; the Controls tab + Save stays the write
   path for saved overrides. ── */
type AccessibilitySettingsShape = {
  colorblindMode: 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';
  textScale: number;
  screenReader: boolean;
  keyboardNavigation: boolean;
  reducedMotion: boolean;
  subtitles: boolean;
  subtitleFontSize: number;
  oneHandedMode: 'off' | 'left' | 'right';
  gameSpeed: number;
  highContrast: boolean;
};
function AccessibilityMount({ props }: { props: PropValues }) {
  const [settings, setSettings] = useState<AccessibilitySettingsShape>(() => ({
    colorblindMode: 'none',
    textScale: typeof props.fontScale === 'number' ? props.fontScale : 1,
    screenReader: false,
    keyboardNavigation: false,
    reducedMotion: props.reduceMotion === true,
    subtitles: true,
    subtitleFontSize: 16,
    oneHandedMode: 'off',
    gameSpeed: 1,
    highContrast: props.highContrast === true,
  }));
  return <AccessibilityPanel settings={settings} onChange={setSettings} />;
}

/* ── SaveSystem: mirrors its live mount's data path
   (app/lenses/world/save/page.tsx) — /api/save/status, pending until
   the endpoint reports, error on failure, manual save posts
   /api/save/manual. The pending / error shapes mirror the page's. ── */
type SubsystemStatus = 'saved' | 'saving' | 'pending' | 'error';
interface SaveStateShape {
  autoSaving: boolean;
  lastSaveTime: string;
  subsystems: { name: string; status: SubsystemStatus; lastSaved: string }[];
}
interface WorldPersistenceShape {
  entries: { label: string; lastUpdated: string; icon: ComponentType<{ className?: string }> }[];
}
const ICON_BY_NAME: Record<string, ComponentType<{ className?: string }>> = {
  Database, Globe, Coins, Users, Backpack, Award, CalendarDays,
};
function resolveIcon(name?: string): ComponentType<{ className?: string }> {
  return (name && ICON_BY_NAME[name]) || Database;
}
const PENDING_SAVE_STATE: SaveStateShape = {
  autoSaving: false,
  lastSaveTime: '',
  subsystems: [
    { name: 'Player inventory', status: 'pending', lastSaved: '—' },
    { name: 'World buildings', status: 'pending', lastSaved: '—' },
    { name: 'Skill progression', status: 'pending', lastSaved: '—' },
    { name: 'Wallet ledger', status: 'pending', lastSaved: '—' },
  ],
};
const PENDING_PERSISTENCE: WorldPersistenceShape = {
  entries: [
    { label: 'World snapshot', lastUpdated: '—', icon: Globe },
    { label: 'NPC state', lastUpdated: '—', icon: Users },
    { label: 'Wallet', lastUpdated: '—', icon: Coins },
    { label: 'DTU substrate', lastUpdated: '—', icon: Database },
  ],
};
const ERROR_SAVE_STATE: SaveStateShape = {
  autoSaving: false,
  lastSaveTime: '',
  subsystems: PENDING_SAVE_STATE.subsystems.map((s) => ({ ...s, status: 'error' as SubsystemStatus })),
};
function SaveSystemMount() {
  const [saveState, setSaveState] = useState<SaveStateShape>(PENDING_SAVE_STATE);
  const [offlineCalcs, setOfflineCalcs] = useState<{ label: string; value: string; icon: ComponentType<{ className?: string }>; change?: string }[] | null>(null);
  const [worldPersistence, setWorldPersistence] = useState<WorldPersistenceShape>(PENDING_PERSISTENCE);
  useEffect(() => {
    let cancelled = false;
    api.get('/api/save/status')
      .then((r) => {
        if (cancelled) return;
        const d = r.data as {
          saveState?: SaveStateShape;
          offlineCalcs?: { label: string; value: string; iconName?: string; change?: string }[];
          worldPersistence?: { entries: { label: string; lastUpdated: string; iconName?: string }[] };
        };
        if (d.saveState) setSaveState(d.saveState);
        if (d.offlineCalcs) {
          setOfflineCalcs(d.offlineCalcs.map((c) => ({ label: c.label, value: c.value, icon: resolveIcon(c.iconName), change: c.change })));
        }
        if (d.worldPersistence) {
          setWorldPersistence({
            entries: d.worldPersistence.entries.map((e) => ({ label: e.label, lastUpdated: e.lastUpdated, icon: resolveIcon(e.iconName) })),
          });
        }
      })
      .catch(() => { if (!cancelled) setSaveState(ERROR_SAVE_STATE); });
    return () => { cancelled = true; };
  }, []);
  const handleManualSave = useCallback(async () => {
    setSaveState((prev) => ({ ...prev, autoSaving: true }));
    try {
      await api.post('/api/save/manual');
      const now = new Date().toISOString();
      setSaveState((prev) => ({
        autoSaving: false,
        lastSaveTime: now,
        subsystems: prev.subsystems.map((s) => ({ ...s, status: 'saved' as SubsystemStatus, lastSaved: now })),
      }));
    } catch {
      setSaveState((prev) => ({ ...prev, autoSaving: false }));
    }
  }, []);
  return (
    <SaveSystem
      saveState={saveState}
      offlineCalcs={offlineCalcs}
      worldPersistence={worldPersistence}
      onManualSave={handleManualSave}
    />
  );
}

/* ── SeasonalContent: the workbench schema says 'autumn'; the
   component's Season says 'fall'. ── */
const SEASON_MAP: Record<string, 'spring' | 'summer' | 'fall' | 'winter'> = {
  spring: 'spring', summer: 'summer', autumn: 'fall', fall: 'fall', winter: 'winter',
};
function SeasonalMount({ props }: { props: PropValues }) {
  const season = typeof props.season === 'string' ? SEASON_MAP[props.season] : undefined;
  return <SeasonalContent currentSeason={season} />;
}

/* ── AnalyticsDashboard: the workbench schema offers '24h', which the
   component's TimeRange does not have ('7d' | '30d' | '90d' | 'all').
   An unmapped range leaves the component default in place. ── */
const TIME_RANGES = ['7d', '30d', '90d', 'all'] as const;
type TimeRangeShape = (typeof TIME_RANGES)[number];
function AnalyticsMount({ props }: { props: PropValues }) {
  const initial = typeof props.range === 'string' && (TIME_RANGES as readonly string[]).includes(props.range)
    ? (props.range as TimeRangeShape)
    : undefined;
  const [range, setRange] = useState<TimeRangeShape | undefined>(initial);
  return <AnalyticsDashboard timeRange={range} onTimeRangeChange={setRange} />;
}

/* ── Provider probes: small labelled sandbox children that consume the
   provider's context read-only, so the provider is observably live.
   Nothing here writes live state. ── */
type DetailLevelShape = 'simplified' | 'standard' | 'detailed' | 'engineering';
function AdaptiveComplexityProbe() {
  const { expertiseLevel, detailLevel, setOverride } = useAdaptiveComplexity();
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-left">
      <p className="text-[11px] text-zinc-400">
        Sandbox probe — content wrapped by AdaptiveComplexity. The provider is live: its expertise inference applies to wrapped content.
      </p>
      <p className="mt-1 text-[11px] text-zinc-200">
        Expertise level: <span className="text-fuchsia-300">{expertiseLevel}</span>
        {' · '}Detail level: <span className="text-fuchsia-300">{detailLevel}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1">
        {(['simplified', 'standard', 'detailed', 'engineering'] as DetailLevelShape[]).map((lvl) => (
          <button
            key={lvl}
            onClick={() => setOverride(lvl)}
            className={`rounded border px-2 py-0.5 text-[10px] ${detailLevel === lvl ? 'border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-200' : 'border-zinc-800 text-zinc-400 hover:border-zinc-700'}`}
          >
            {lvl}
          </button>
        ))}
        <button
          onClick={() => setOverride(null)}
          className="rounded border border-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-700"
        >
          Clear override
        </button>
      </div>
    </div>
  );
}
function SecretsDiscoveryProbe() {
  const { getJournal } = useDiscovery();
  const journal = getJournal();
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-left">
      <p className="text-[11px] text-zinc-400">
        Sandbox probe — content wrapped by SecretsDiscovery. The provider is live.
      </p>
      <p className="mt-1 text-[11px] text-zinc-200">
        Discovery journal: {journal.length} {journal.length === 1 ? 'entry' : 'entries'}
      </p>
    </div>
  );
}
function HiddenAssistanceProbe() {
  const { getSuggestion } = useHiddenAssistance();
  const [suggestion, setSuggestion] = useState<string | null | undefined>(undefined);
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-left">
      <p className="text-[11px] text-zinc-400">
        Sandbox probe — content wrapped by HiddenAssistance. The provider is live.
      </p>
      <button
        onClick={() => { const s = getSuggestion('sandbox preview'); setSuggestion(s ? s.message : null); }}
        className="mt-2 rounded border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-zinc-500"
      >
        Ask for a suggestion
      </button>
      {suggestion !== undefined && (
        <p className="mt-1 text-[11px] text-zinc-200">{suggestion ?? 'No suggestion for this context.'}</p>
      )}
    </div>
  );
}

/* ── The registry. Adapters that take no workbench prop ignore it. ── */
const MOUNTS: Record<string, MountAdapter> = {
  AccessibilityPanel: AccessibilityMount,
  SettingsPanel: () => <SettingsPanel />,
  SaveSystem: SaveSystemMount,
  SoundSystem: () => <SoundSystem />,
  AdaptiveComplexity: () => (<AdaptiveComplexity><AdaptiveComplexityProbe /></AdaptiveComplexity>),
  AchievementSystem: () => <AchievementSystem />,
  ProgressionPanel: () => <ProgressionPanel />,
  DailyRituals: () => <DailyRituals />,
  SecretsDiscovery: () => (<SecretsDiscovery><SecretsDiscoveryProbe /></SecretsDiscovery>),
  SeasonalContent: SeasonalMount,
  EnvironmentalStorytelling: () => <EnvironmentalStorytelling />,
  WorldTravel: () => <WorldTravel />,
  AgentBuilder: () => <AgentBuilder />,
  AnalyticsDashboard: AnalyticsMount,
  HiddenAssistance: () => (<HiddenAssistance><HiddenAssistanceProbe /></HiddenAssistance>),
  MobileCompanion: () => <MobileCompanion />,
};

/* ── Entries that cannot mount in the sandbox, with the reason stated.
   No fake render stands in for them. ── */
const UNMOUNTABLE_REASON: Record<string, string> = {
  ARPreview: 'ARPreview renders a DTU artifact — no artifact is selected in this sandbox, so there is nothing to mount. Open it from a DTU’s AR view.',
  LensPluginSystem: 'LensPluginSystem needs the installed-plugin catalogue, and the workbench has no macro for it — open it at its live mount.',
  DistrictTimeline: 'DistrictTimeline needs a district — open it from the World lens.',
};

function InspectorFallback({ name, state, props, liveMount, sandboxNote, reason }: {
  name: string; state: string; props: PropValues; liveMount?: string; sandboxNote?: string; reason?: string;
}) {
  return (
    <div className="rounded-md border border-dashed border-zinc-800 bg-zinc-950/60 p-5 text-center">
      <p className="font-mono text-sm text-zinc-200">&lt;{name} /&gt;</p>
      <p className="mt-1 text-[11px] text-zinc-400">
        State: <span className="text-fuchsia-300">{state}</span>
      </p>
      {typeof liveMount === 'string' && (
        <p className="mb-2 text-[11px]">
          <a href={liveMount} className="text-fuchsia-300 underline">
            See {name} running at its live mount →
          </a>
        </p>
      )}
      {reason && (
        <p className="mx-auto mt-2 max-w-md text-[11px] text-amber-300/90">{reason}</p>
      )}
      <pre className="mt-3 overflow-x-auto rounded bg-black/40 p-2 text-left text-[10px] text-zinc-400">
        {JSON.stringify(props, null, 2)}
      </pre>
      {sandboxNote && (
        <p className="mt-2 text-[10px] text-zinc-400">{sandboxNote}</p>
      )}
    </div>
  );
}

export function PreviewMount({ name, state, props, liveMount, descriptorProps, sandboxNote }: {
  name: string;
  state: string;
  props: PropValues;
  liveMount?: string;
  descriptorProps?: Record<string, unknown> | null;
  sandboxNote?: string;
}) {
  const Adapter = MOUNTS[name];
  const mounted = Boolean(Adapter);
  return (
    <div className="rounded-lg border border-zinc-800 bg-[#0a0a0f] p-4">
      <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-wider text-zinc-400">
        <span className="h-2 w-2 rounded-full bg-rose-500/60" />
        <span className="h-2 w-2 rounded-full bg-amber-500/60" />
        <span className="h-2 w-2 rounded-full bg-emerald-500/60" />
        <span className="ml-1">
          {mounted
            ? `live preview · ${name} [${state}] — the component itself, mounted`
            : `component inspector · ${name} [${state}] — shell + props; the component itself runs at its live mount`}
        </span>
      </div>
      {mounted && Adapter ? (
        // Keyed on the workbench props so a Controls edit re-mounts the
        // component with the new values; the mount's own interactions
        // are local and do not re-mount it.
        <div key={`${name}:${JSON.stringify(props)}`}>
          <Adapter props={props} />
        </div>
      ) : (
        <InspectorFallback
          name={name}
          state={state}
          props={props}
          liveMount={liveMount}
          sandboxNote={sandboxNote}
          reason={UNMOUNTABLE_REASON[name]}
        />
      )}
      {/* Inspector detail stays below the mount: the workbench's prop
          model, the live-mount link, and the sandbox note. */}
      {mounted && (
        <div className="mt-3 border-t border-zinc-900 pt-3 text-left">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500">Inspector detail</p>
          {typeof liveMount === 'string' && (
            <p className="mt-1 text-[11px]">
              <a href={liveMount} className="text-fuchsia-300 underline">
                See {name} running at its live mount →
              </a>
            </p>
          )}
          {descriptorProps != null && (
            <pre className="mt-2 overflow-x-auto rounded bg-black/40 p-2 text-left text-[10px] text-zinc-400">
              {JSON.stringify(descriptorProps, null, 2)}
            </pre>
          )}
          {sandboxNote && (
            <p className="mt-2 text-[10px] text-zinc-400">{sandboxNote}</p>
          )}
        </div>
      )}
    </div>
  );
}

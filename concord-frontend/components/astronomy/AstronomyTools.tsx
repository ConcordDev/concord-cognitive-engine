'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const SkyChartWorkbench = dynamic(() => import('./SkyChartWorkbench').then((m) => m.SkyChartWorkbench), { ssr: false, loading: ToolLoading });
const NasaExplorer = dynamic(() => import('./NasaExplorer').then((m) => m.NasaExplorer), { ssr: false, loading: ToolLoading });
const AstroCalculators = dynamic(() => import('./AstroCalculators').then((m) => m.AstroCalculators), { ssr: false, loading: ToolLoading });
const AstronomyActionPanel = dynamic(() => import('./AstronomyActionPanel').then((m) => m.AstronomyActionPanel), { ssr: false, loading: ToolLoading });
const AstroSessionsPanel = dynamic(() => import('./AstroSessionsPanel').then((m) => m.AstroSessionsPanel), { ssr: false, loading: ToolLoading });
const AstroTargetsPanel = dynamic(() => import('./AstroTargetsPanel').then((m) => m.AstroTargetsPanel), { ssr: false, loading: ToolLoading });
const AstroPlanPanel = dynamic(() => import('./AstroPlanPanel').then((m) => m.AstroPlanPanel), { ssr: false, loading: ToolLoading });
const AstroGearPanel = dynamic(() => import('./AstroGearPanel').then((m) => m.AstroGearPanel), { ssr: false, loading: ToolLoading });
const SpaceflightNewsPanel = dynamic(() => import('@/components/space/SpaceflightNewsPanel').then((m) => m.SpaceflightNewsPanel), { ssr: false, loading: ToolLoading });

// The bench has nothing else on screen to refresh when one of these saves.
const noop = () => {};

const TOOLS: BenchTool[] = [
  {
    id: 'chart', name: "Sky chart", about: "See what is up tonight, find constellations and queue targets for a mount.",
    render: () => <SkyChartWorkbench />,
  },
  {
    id: 'nasa', name: "NASA today", about: "Picture of the day, asteroids passing close by and where the space station is.",
    render: () => <NasaExplorer />,
  },
  {
    id: 'calc', name: "Calculators", about: "Plan an observation, light travel time and orbits.",
    render: () => <AstroCalculators />,
  },
  {
    id: 'position', name: "Where is it now", about: "Find an object’s place in the sky from its coordinates.",
    render: () => <PipingProvider><AstronomyActionPanel /></PipingProvider>,
  },
  {
    id: 'sessions', name: "Observe together", about: "Share a session, follow the same target and keep one log.",
    render: () => <AstroSessionsPanel onChange={noop} />,
  },
  {
    id: 'targets', name: "Edit targets", about: "Change or remove saved targets and log what you saw.",
    render: () => <AstroTargetsPanel onChange={noop} />,
  },
  {
    id: 'plan', name: "Wish list and events", about: "Keep a list of things to see and dates to watch.",
    render: () => <AstroPlanPanel onChange={noop} />,
  },
  {
    id: 'gear', name: "Gear", about: "List your telescopes, cameras and eyepieces.",
    render: () => <AstroGearPanel />,
  },
  {
    id: 'news', name: "Spaceflight news", about: "Recent headlines from public spaceflight news.",
    render: () => <SpaceflightNewsPanel domain="astronomy" />,
  },
];

export function AstronomyTools() {
  return <ToolBench title="Instruments" intro="Star charts, calculators, NASA data and shared observing sessions." tools={TOOLS} />;
}

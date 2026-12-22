import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WikipediaSearchPanel } from '../components/wiki/WikipediaSearchPanel';
import { DesertWeatherWatch } from '../components/desert/DesertWeatherWatch';
import { ExpeditionPlanner } from '../components/desert/ExpeditionPlanner';
import { HeatUvAlerts } from '../components/desert/HeatUvAlerts';
import { ResourceNodeMap } from '../components/desert/ResourceNodeMap';
import { SolarCalculator } from '../components/desert/SolarCalculator';
import { SurvivalKit } from '../components/desert/SurvivalKit';
import { DesertFieldCalcPanel } from '../components/desert/DesertFieldCalcPanel';
import { WildlifeSightingLog } from '../components/desert/WildlifeSightingLog';
import { IncidentReportPanel } from '../components/desert/IncidentReportPanel';
import { TerrainOverlay } from '../components/desert/TerrainOverlay';
import { DTUExportButton } from '../components/lens/DTUExportButton';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(), api: { get: vi.fn(), post: vi.fn() } }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const renderWithQuery = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

// A control meets the 40px touch target when it carries the fleet's
// min-h-11 (44px) class. jsdom has no layout engine, so the class is
// the checkable form of the rendered height.
function assertTargets(container: HTMLElement, label: string) {
  const els = container.querySelectorAll('button, input, select, textarea, [role="button"]');
  // A read-only panel (DesertWeatherWatch shows conditions and one
  // attribution link, no controls) has nothing to measure — skip it.
  if (els.length === 0) return;
  const small: string[] = [];
  els.forEach((el) => {
    const cls = el.className || '';
    if (!/min-h-11|min-h-\[44px\]|h-11/.test(cls)) {
      small.push(`${el.tagName.toLowerCase()} "${(el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute('aria-label') || '').trim().slice(0, 40)}"`);
    }
  });
  expect(small, `${label} has sub-40px controls: ${small.join(', ')}`).toEqual([]);
}

describe('Desert lens a11y (FIX-desert-003)', () => {
  beforeEach(() => {
    mockedLensRun.mockReset();
    mockedLensRun.mockImplementation(async (_domain: string, action: string) => {
      const fixtures: Record<string, unknown> = {
        weather: { ok: true, data: { latitude: 36.5, longitude: -116.9, current: { temperature_2m: 41, relative_humidity_2m: 8, wind_speed_10m: 12, weather_code: 0, time: '2026-03-01T10:00' }, current_units: { temperature_2m: '°C', relative_humidity_2m: '%', wind_speed_10m: 'km/h' } } },
        routeList: { routes: [] },
        trackedAlerts: { tracked: [], counts: { nominal: 0, watch: 0, extreme: 0 } },
        heatUvAlert: { uvIndex: 11, uvLevel: 'extreme' },
        kitList: { kits: [] },
        sightingList: { sightings: [], count: 0, bySpecies: {} },
        sightingsNearby: { sightings: [], count: 0 },
        incidentList: { incidents: [], count: 0, byStatus: {}, bySeverity: {} },
        incidentsNearby: { incidents: [], count: 0, openCount: 0, criticalCount: 0 },
        nodeList: { nodes: [], byKind: {} },
        nodesNearby: { nodes: [], count: 0 },
        terrainOverlay: { samples: [] },
        terrain: { samples: [] },
        solarInstall: {},
      };
      return { data: { ok: true, result: fixtures[action] ?? {} } };
    });
  });

  it('the Wikipedia panel heading is an h2, not an h3 skipping the level', () => {
    renderWithQuery(<WikipediaSearchPanel domain="desert" title="Wikipedia · desert ecology" />);
    const heading = screen.getByRole('heading', { name: 'Wikipedia · desert ecology' });
    expect(heading.tagName).toBe('H2');
  });

  it('every desert panel control meets the 40px touch target', async () => {
    const panels: [string, React.ReactElement][] = [
      ['DesertWeatherWatch', <DesertWeatherWatch key="weather" />],
      ['ExpeditionPlanner', <ExpeditionPlanner key="expedition" />],
      ['HeatUvAlerts', <HeatUvAlerts key="heat" />],
      ['ResourceNodeMap', <ResourceNodeMap key="resources" />],
      ['SolarCalculator', <SolarCalculator key="solar" />],
      ['SurvivalKit', <SurvivalKit key="kit" />],
      ['DesertFieldCalcPanel', <DesertFieldCalcPanel key="calcs" />],
      ['WildlifeSightingLog', <WildlifeSightingLog key="wildlife" />],
      ['IncidentReportPanel', <IncidentReportPanel key="incidents" />],
      ['TerrainOverlay', <TerrainOverlay key="terrain" />],
    ];
    for (const [label, ui] of panels) {
      const { container, unmount } = renderWithQuery(ui);
      // The list-driven panels render their controls after the async
      // list load lands; flush it the same way the coverage test does.
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      assertTargets(container, label);
      unmount();
    }
  });

  it('the desert export button meets the 40px touch target', () => {
    // Live-measured 24px on the desert page (compact variant); the full
    // variant is ~36px. Both are shared-component buttons, fixed once
    // here for every lens that uses them.
    const { container, unmount } = renderWithQuery(
      <div>
        <DTUExportButton domain="desert" data={{}} compact prepare={async () => ({})} />
        <DTUExportButton domain="desert" data={{}} prepare={async () => ({})} />
      </div>,
    );
    assertTargets(container, 'DTUExportButton');
    unmount();
  });
});

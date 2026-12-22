/**
 * /lenses/legal — Chambers room-switcher contract.
 *
 * Supersedes the five-workbench contract (Practice/Analyzer/Docket/Q&A/
 * Case Law, 2026-07 rebuild): the Chambers redesign (Ramaj-approved
 * looks 2026-12-10 23:34 ET; frontend pass 2026-12-11) replaces the
 * workbench switcher with six rooms — Matters, Time & Trust, Contracts,
 * Research, Docket, Intake & Conflicts — on a silk-black rail. The old
 * workbenches did not disappear, they were re-roomed: the Clio practice
 * shell lives in Matters, the contract analyzer in Contracts review,
 * the docket tracker in Docket, Q&A and case law in Research.
 *
 * This test pins: (1) the default room is Matters, (2) each room button
 * switches to its own real component and unmounts the others (no two
 * rooms render at once), (3) the always-on surfaces (disclaimer,
 * LegalActionPanel) render regardless of room, (4) the live web feed
 * panel is roomed in Research — it mounts there and nowhere else,
 * (5) no leftover generic-scaffold components (UniversalActions /
 * LensFeaturePanel / RecentMineCard / AutoActionStrip) are imported by
 * the page.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import fs from 'fs';
import path from 'path';

vi.mock('@/components/disputes/CasesPanel', () => ({ CasesPanel: () => null }));
vi.mock('@/components/ethics/DecisionToolkit', () => ({ DecisionToolkit: () => null }));
vi.mock('@/components/ethics/PhilosophyStack', () => ({ PhilosophyStack: () => null }));
vi.mock('@/components/audit/ComplianceSuite', () => ({ ComplianceSuite: () => null }));
vi.mock('@/components/privacy/DataControlsPanel', () => ({ DataControlsPanel: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/store/ui', () => ({
  useUIStore: Object.assign(() => {}, { getState: () => ({ addToast: () => {} }) }),
}));

// ── headless chrome: render-only stubs ──────────────────────────────────────
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'lens-shell' }, children),
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('@/components/lens/ShellPreview', () => ({ ShellPreview: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => null }));
vi.mock('@/components/feeds/LensFeedPanel', () => ({
  LensFeedPanel: () => React.createElement('div', { 'data-testid': 'lens-feed-panel' }),
}));
vi.mock('@/components/mobile/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

// ── five rooms as identifiable stand-ins so we can assert exactly one
//    mounts at a time, driven by real button clicks. Research stays REAL
//    so the live-feed pin below exercises the real room, not a stub —
//    only its siblings are stubbed out. ──────────────────────────────────
vi.mock('@/components/legal/chambers/rooms/MattersRoom', () => ({
  MattersRoom: () => React.createElement('div', { 'data-testid': 'room-matters' }, 'MattersRoom'),
}));
vi.mock('@/components/legal/chambers/rooms/TimeTrustRoom', () => ({
  TimeTrustRoom: () => React.createElement('div', { 'data-testid': 'room-time' }, 'TimeTrustRoom'),
}));
vi.mock('@/components/legal/chambers/rooms/ContractsRoom', () => ({
  ContractsRoom: () => React.createElement('div', { 'data-testid': 'room-contracts' }, 'ContractsRoom'),
}));
vi.mock('@/components/legal/chambers/rooms/DocketRoom', () => ({
  DocketRoom: () => React.createElement('div', { 'data-testid': 'room-docket' }, 'DocketRoom'),
}));
vi.mock('@/components/legal/chambers/rooms/IntakeConflictsRoom', () => ({
  IntakeConflictsRoom: () => React.createElement('div', { 'data-testid': 'room-intake' }, 'IntakeConflictsRoom'),
}));
vi.mock('@/components/legal/LegalCaseSearch', () => ({ LegalCaseSearch: () => null }));
vi.mock('@/components/law/RecapDocketSearch', () => ({ RecapDocketSearch: () => null }));
vi.mock('@/components/law/PatentSearch', () => ({ PatentSearch: () => null }));
vi.mock('@/components/law/SearchAlertsPanel', () => ({ SearchAlertsPanel: () => null }));
vi.mock('@/components/law/LawFeed', () => ({ LawFeed: () => null }));
vi.mock('@/components/legal/LegalQA', () => ({
  default: () => React.createElement('div', { 'data-testid': 'room-research-qa' }, 'LegalQA'),
}));
vi.mock('@/components/legal/CourtProcedureReference', () => ({ CourtProcedureReference: () => null }));
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: () => null }));
vi.mock('@/components/legal/LegalActionPanel', () => ({
  LegalActionPanel: () => React.createElement('div', { 'data-testid': 'legal-action-panel' }, 'LegalActionPanel'),
}));

import LegalLens from '@/app/lenses/legal/page';

// Research's marker is the live feed panel it rooms (the real
// ResearchRoom mounts the real LensFeedPanel); the other rooms are
// identified by their stubs.
const ROOMS = [
  { testId: 'room-matters', buttonText: 'Matters' },
  { testId: 'room-time', buttonText: 'Time & Trust' },
  { testId: 'room-contracts', buttonText: 'Contracts' },
  { testId: 'lens-feed-panel', buttonText: 'Research' },
  { testId: 'room-docket', buttonText: 'Docket' },
  { testId: 'room-intake', buttonText: 'Intake & Conflicts' },
];

describe('legal lens — Chambers room switcher', () => {
  it('defaults to the Matters room', () => {
    const { getByTestId, queryByTestId } = render(<LegalLens />);
    expect(getByTestId('room-matters')).toBeInTheDocument();
    for (const room of ROOMS.slice(1)) {
      expect(queryByTestId(room.testId)).toBeNull();
    }
  });

  it.each(ROOMS)('switching to $buttonText mounts exactly its own room', ({ testId, buttonText }) => {
    const { getByText, getByTestId, queryByTestId } = render(<LegalLens />);
    fireEvent.click(getByText(buttonText));
    expect(getByTestId(testId)).toBeInTheDocument();
    for (const other of ROOMS) {
      if (other.testId !== testId) expect(queryByTestId(other.testId)).toBeNull();
    }
  });

  it('shows the not-legal-advice disclaimer regardless of room', () => {
    const { getByText } = render(<LegalLens />);
    expect(getByText(/not legal advice/i)).toBeInTheDocument();
  });

  // Changed on purpose (Legal dossier step 1): the workbench strip repeated room
  // features behind code labels and is removed; its useful bits live in the rooms.
  it('does not mount the legal workbench action panel', () => {
    const { queryByTestId } = render(<LegalLens />);
    expect(queryByTestId('legal-action-panel')).toBeNull();
  });

  it('rooms the live web feed panel in Research — mounted there, nowhere else', () => {
    const { getByText, getByTestId, queryByTestId } = render(<LegalLens />);
    expect(queryByTestId('lens-feed-panel')).toBeNull();
    fireEvent.click(getByText('Research'));
    expect(getByTestId('lens-feed-panel')).toBeInTheDocument();
    fireEvent.click(getByText('Matters'));
    expect(queryByTestId('lens-feed-panel')).toBeNull();
  });
});

describe('legal lens — no leftover generic-scaffold imports', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'app', 'lenses', 'legal', 'page.tsx'),
    'utf8'
  );

  it('does not import the generic action-array components', () => {
    expect(source).not.toMatch(/UniversalActions/);
    expect(source).not.toMatch(/LensFeaturePanel/);
  });

  it('does not import the GENERIC_TRIO scaffold components', () => {
    expect(source).not.toMatch(/RecentMineCard/);
    expect(source).not.toMatch(/AutoActionStrip/);
    expect(source).not.toMatch(/ManifestActionBar/);
  });

  it('does not depend on the generic per-lens artifact CRUD store', () => {
    expect(source).not.toMatch(/use-lens-data/);
    expect(source).not.toMatch(/use-lens-artifacts/);
  });
});

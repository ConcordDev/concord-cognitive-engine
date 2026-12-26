/**
 * Internal action ids (for example `welding.preheatCalculator`) are plumbing.
 * They used to show on screen as badges and in sentences ("Add via
 * healthcare.medications-add."). These screens now speak plain English.
 * This test reads each one and fails if a JSX text node is only an action id,
 * or a sentence names one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FILES = [
  'app/lenses/global/page.tsx',
  'app/lenses/mentorship/page.tsx',
  'components/admin/AccessPanel.tsx',
  'components/admin/AuditPanel.tsx',
  'components/atlas/DistanceMatrixPanel.tsx',
  'components/atlas/RegionStatsTool.tsx',
  'components/calendar/ScheduleAnalyzer.tsx',
  'components/carpentry/CarpentryShop.tsx',
  'components/chem/ReactionsPanel.tsx',
  'components/construction/ProcorePanel.tsx',
  'components/electrical/EstimateInvoiceFlow.tsx',
  'components/electrical/InspectionChecklists.tsx',
  'components/electrical/MaterialPriceList.tsx',
  'components/electrical/NecCalculators.tsx',
  'components/electrical/NecCodeCalc.tsx',
  'components/electrical/OneLineDiagram.tsx',
  'components/electrical/PanelScheduleBuilder.tsx',
  'components/frontier/panels/SafetyEnvelopePanel.tsx',
  'components/game/GameDesignLab.tsx',
  'components/geology/StratigraphicColumnPanel.tsx',
  'components/healthcare/HealthcareActionPanel.tsx',
  'components/history/HistoryDashboardStrip.tsx',
  'components/hvac/ManualJCalc.tsx',
  'components/landscaping/PermitReferencePanel.tsx',
  'components/landscaping/ProLandscape.tsx',
  'components/marketplace/StatsPanel.tsx',
  'components/masonry/MasonStuff.tsx',
  'components/materials/PeriodicTable.tsx',
  'components/ocean/NoaaStationExplorer.tsx',
  'components/plumbing/CodeReferencePanel.tsx',
  'components/plumbing/PlumbCalc.tsx',
  'components/security/ThreatVulnPanel.tsx',
  'components/services/RevenueRetentionPanel.tsx',
  'components/welding/WelderProcedures.tsx',
];

// A whole text node that is just "domain.action" (also "a.b + c").
const BARE_ID = />\s*[a-z][a-z-]+\.[a-zA-Z][a-zA-Z*-]+(\s*[+,]\s*[a-zA-Z*-]+)*\s*</;
// A sentence that hands the reader an action id.
const IN_SENTENCE = /(via|Call|matches|real macro call|·)\s+`?[a-z][a-z-]+\.[a-z][a-zA-Z-]+[A-Z-][a-zA-Z-]*`?/;

describe('screens do not show internal action ids', () => {
  for (const rel of FILES) {
    it(rel, () => {
      const src = readFileSync(join(__dirname, '..', rel), 'utf8');
      // Only look at JSX text, not comments or code.
      const jsx = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(jsx).not.toMatch(BARE_ID);
      expect(jsx).not.toMatch(IN_SENTENCE);
    });
  }
});

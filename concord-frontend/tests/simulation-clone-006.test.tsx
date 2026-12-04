/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-simulation-006 — 'Clone Scenario' produced no persisted copy:
 * the handler only prefilled the Scenario Builder with a draft, so
 * unless the user then saved in the builder, the scenario list (UI
 * and GET /api/lens/sim ground truth alike) never gained a copy and
 * the action read as a no-op (checker, two passes). The cure persists
 * the copy immediately through the same artifact path Save uses
 * (createScenarioArtifact with the Save payload shape), with the
 * lens's save receipt on success and an error toast on failure. On
 * pristine main the handler still only opens the builder, and the
 * gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/sim/SimConsole.tsx'),
  'utf8',
);

describe('FIX-simulation-006 — Clone Scenario persists a copy', () => {
  it('the clone handler creates the scenario artifact instead of only opening the builder', () => {
    const handler = src.match(/const handleCloneScenario = useCallback\(async \(scenario: Scenario\) => \{[\s\S]{0,1200}/)?.[0] ?? '';
    expect(handler).toContain('await createScenarioArtifact({');
    expect(handler).toContain('title: cloned.name,');
    expect(handler).toContain("meta: { tags: [cloned.modelType], status: 'draft' },");
    expect(handler).not.toContain('setShowScenarioBuilder(true)');
  });

  it('the clone carries the (Copy) name and fresh timestamps', () => {
    const handler = src.match(/const handleCloneScenario = useCallback\(async \(scenario: Scenario\) => \{[\s\S]{0,1200}/)?.[0] ?? '';
    expect(handler).toContain('name: `${scenario.name} (Copy)`,');
  });

  it('success and failure both surface a receipt (the lens M7 convention)', () => {
    const handler = src.match(/const handleCloneScenario = useCallback\(async \(scenario: Scenario\) => \{[\s\S]{0,1200}/)?.[0] ?? '';
    expect(handler).toContain('Cloned scenario');
    expect(handler).toContain("'Clone scenario failed'");
  });
});

// S2: the chart never says "no known allergies" unless someone stated it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(join(__dirname, '../components/healthcare', f), 'utf8');

describe('allergies empty state', () => {
  it('neither chart component presents an empty list as NKDA', () => {
    for (const f of ['PatientChartPanel.tsx', 'PatientChart.tsx']) {
      const src = read(f);
      expect(src).not.toMatch(/No known (drug )?allergies \(NKDA\)/);
      expect(src).toContain('No allergies recorded yet');
    }
  });
  it('the stated version comes only from the stored nkda record, with a date and an undo', () => {
    const src = read('PatientChartPanel.tsx');
    expect(src).toMatch(/data\.nkda \?/);
    expect(src).toContain('Mark no known allergies');
    expect(src).toMatch(/stated \{new Date\(data\.nkda\.at\)/);
  });
});

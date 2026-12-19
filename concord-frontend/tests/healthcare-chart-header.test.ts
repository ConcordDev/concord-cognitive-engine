// P7, P11: age shows next to the DOB, an unsaid sex reads Unknown, allergy type is chosen not assumed.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ageLabel, sexLabel } from '@/components/healthcare/age';

describe('age and sex labels', () => {
  const now = new Date('2026-12-18T12:00:00');
  it('whole years, birthday not yet reached', () => {
    expect(ageLabel('2018-05-14', now)).toBe('8 y');
    expect(ageLabel('2018-12-19', now)).toBe('7 y');
    expect(ageLabel('2018-12-18', now)).toBe('8 y');
  });
  it('months for babies, nothing for a bad or future date', () => {
    expect(ageLabel('2026-06-18', now)).toBe('6 mo');
    expect(ageLabel('2026-12-01', now)).toBe('0 mo');
    expect(ageLabel('nope', now)).toBe('');
    expect(ageLabel('2030-01-01', now)).toBe('');
    expect(ageLabel('', now)).toBe('');
  });
  it('sex words', () => {
    expect(sexLabel('U')).toBe('Unknown');
    expect(sexLabel('')).toBe('Unknown');
    expect(sexLabel('F')).toBe('Female');
    expect(sexLabel('M')).toBe('Male');
    expect(sexLabel('X')).toBe('Other');
    expect(sexLabel('O')).toBe('Other');
  });
});

describe('allergy form', () => {
  const src = readFileSync(join(__dirname, '../components/healthcare/PatientChartPanel.tsx'), 'utf8');
  it('starts with no type and will not save without one', () => {
    expect(src).toContain("kind: '', severity");
    expect(src).toContain('Pick a type: food, drug, environment or other.');
    expect(src).toMatch(/aria-label="Allergy type" required/);
  });
});

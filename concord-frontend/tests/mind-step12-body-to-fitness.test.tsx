// Mind step 12: body measurements live in Fitness, not Mind. Mood and sleep
// stay in Mind. Wellness redirects to Mind.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const walk = (d: string): string[] => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`);
const MIND_FILES = [...walk('components/mind'), ...walk('components/meditation'), ...walk('components/mental-health')];

describe('body measurements', () => {
  it('none of Mind mounts a body measurement', () => {
    const files = MIND_FILES.filter((f) => !f.includes('/MentalHealthSection') && !f.includes('MeditationPanels'));
    for (const f of files) expect(fs.readFileSync(path.join(root, f), 'utf8'), f).not.toMatch(/weight_kg|body_fat_pct|systolic|diastolic|recovery-score|workouts-log/);
  });
  it('wellness redirects to Mind', () => {
    expect(fs.readFileSync(path.join(root, 'app/lenses/wellness/page.tsx'), 'utf8')).toContain("redirect('/lenses/mind')");
  });
  it('Fitness has a Body room, and it is where body readings are saved', () => {
    expect(fs.readFileSync(path.join(root, 'components/fitness/ThePlatform.tsx'), 'utf8')).toContain('<BodyRoom');
    expect(fs.readFileSync(path.join(root, 'components/fitness/platform/BodyRoom.tsx'), 'utf8')).toContain("act('floor-body-save'");
  });
});

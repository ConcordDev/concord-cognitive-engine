// Mind step 5 (dossier issue 9): no connection badge that says Offline while
// saves work. The pages carry no live indicator or realtime panel.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('honest status', () => {
  it('mental-health page has no LiveIndicator, realtime panel or realtime hook', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'lenses', 'mental-health', 'page.tsx'), 'utf8');
    expect(src).not.toMatch(/LiveIndicator|RealtimeDataPanel|useRealtimeLens/);
  });
});

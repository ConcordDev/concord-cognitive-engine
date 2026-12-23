// The palette must read the person's real expertise level and role, so a page
// they have not unlocked, or may not see, never turns up in search. The gates
// themselves are tested in tests/lib/lens-registry-{sanctum,sovereign}-gate.test.ts,
// and the app drawer's use of them in tests/components/Sidebar.test.tsx.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const paletteSrc = readFileSync(
  path.resolve(__dirname, '..', '..', 'components/common/CommandPalette.tsx'),
  'utf8'
);

describe('CommandPalette.tsx reads the real expertise level and threads it into the gate', () => {
  it('imports useHUDContext', () => {
    expect(paletteSrc).toMatch(/import \{ useHUDContext \} from '@\/components\/world\/concordia-hud\/HUDContextProvider';/);
  });

  it('reads expertiseLevel via a selector', () => {
    expect(paletteSrc).toMatch(/const expertiseLevel = useHUDContext\(\(s\) => s\.expertiseLevel\);/);
  });

  it('passes it into getCommandPaletteLenses and depends on it in the memo', () => {
    expect(paletteSrc).toMatch(/getCommandPaletteLenses\(expertiseLevel, userRole\)/);
    expect(paletteSrc).toMatch(/buildAppDirectory\(getCommandPaletteLenses\(expertiseLevel, userRole\)\),\s*\[expertiseLevel, userRole\],/);
  });
});

describe('CommandPalette.tsx reads the real user role and threads it into the sovereign-lens gate', () => {
  it('reads userRole from useUIStore', () => {
    expect(paletteSrc).toMatch(/const userRole = useUIStore\(\(s\) => s\.userRole\);/);
  });
});

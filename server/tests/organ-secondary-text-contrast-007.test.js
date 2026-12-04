// FIX-organ-007 pin — the organ lens's secondary text must not sit
// at the faint steps B4's inspection walk convicted (gray-400/600,
// zinc-400, amber/yellow-400 on the dark panels). Pristine: 96
// gray-400 uses across the four organ panels.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PANELS = ['OrgDesigner.tsx', 'SelfModelPanel.tsx', 'OrgAnalysisPanel.tsx', 'AnatomyExplorer.tsx'];
const FAINT = ['text-gray-400', 'text-gray-500', 'text-gray-600', 'text-zinc-400', 'text-amber-400', 'text-yellow-400'];

test('organ panels carry no faint secondary-text steps', () => {
  for (const panel of PANELS) {
    const src = fs.readFileSync(
      path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'organ', panel),
      'utf8'
    );
    for (const cls of FAINT) {
      assert.ok(!src.includes(cls), `${panel} still carries ${cls}`);
    }
  }
});

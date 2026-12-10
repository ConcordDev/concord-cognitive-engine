// @vitest-environment node
/**
 * The Proof workbench's Dock and Workbench lint clean against the frontend's
 * own eslint.config.mjs. On main they carried three React-hooks findings:
 * setState from an effect body (Problems load; copying the project error into
 * the toast) and a ref written during render (the command list).
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { ESLint } from 'eslint';

const ROOT = path.resolve(__dirname, '..');

describe('Proof workbench hooks', () => {
  it('Dock.tsx and Workbench.tsx have no ESLint findings', async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const results = await eslint.lintFiles(['components/code/proof/Dock.tsx', 'components/code/proof/Workbench.tsx']);
    const found = results.flatMap((r) => r.messages.map((m) => `${path.basename(r.filePath)}:${m.line} ${m.ruleId}`));
    expect(found).toEqual([]);
  }, 120_000);
});

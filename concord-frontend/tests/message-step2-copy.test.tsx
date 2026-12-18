import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Messages dossier step 2: no builder words or internal routes in what a user reads.
const dir = join(__dirname, '..', 'components', 'message');
const files = readdirSync(dir).filter((f) => f.endsWith('.tsx'));
const visible = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

describe('Messages copy (step 2)', () => {
  it('the repo list and the flush button are gone', () => {
    expect(files).not.toContain('MessagingRepos.tsx');
    const all = files.map((f) => visible(readFileSync(join(dir, f), 'utf8'))).join('\n');
    expect(all).not.toMatch(/Flush due/);
    expect(all).not.toMatch(/MessagingRepos/);
  });
  it('no route paths, userId, substrate or corpus in text a person reads', () => {
    const wb = visible(readFileSync(join(dir, 'MessageWorkbench.tsx'), 'utf8'));
    expect(wb).not.toMatch(/api\/lens\/run domain=/);
    expect(wb).not.toMatch(/DM substrate/);
    expect(wb).not.toMatch(/search corpus/);
    const rs = visible(readFileSync(join(dir, 'RecipientSearchInput.tsx'), 'utf8'));
    expect(rs).toContain("placeholder = 'Name or @handle'");
    expect(rs).not.toMatch(/paste an exact userId/);
  });
  it('Gmail wording makes no encryption claim it cannot guarantee', () => {
    const g = readFileSync(join(dir, 'GmailSection.tsx'), 'utf8');
    expect(g).not.toMatch(/encrypted at rest/);
  });
});

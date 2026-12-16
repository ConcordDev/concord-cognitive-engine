// Pair 4 — kingdoms FE seam pin (kingdoms-001 F1/F2/F3/F6).
// Source-read pin: the cured behaviours are structural in the components.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const detail = read('components/kingdoms/KingdomDetailPanel.tsx');
const list = read('components/kingdoms/KingdomListPanel.tsx');
const realm = read('components/kingdoms/RealmActionPanel.tsx');
const dynasty = read('components/kingdoms/DynastyRealmManager.tsx');

describe('pair4 kingdoms seam (FE)', () => {
  it('Detail shows the kingdom ID and carries a decree publish path', () => {
    expect(detail).toContain('ID: {kingdom.id}');
    expect(detail).toContain('publishDecree');
    expect(detail).toContain('Publish decree');
  });
  it('List rows show the kingdom ID', () => {
    expect(list).toContain('<span className="font-mono text-[10px] text-slate-500">{k.id}</span>');
  });
  it('Realm panel persists the mint, explains publish, resolves DM names', () => {
    expect(realm).toContain("localStorage.getItem('kingdoms:realm:mintedDtuId')");
    expect(realm).toContain("localStorage.setItem('kingdoms:realm:mintedDtuId'");
    expect(realm).toContain('already saved as DTU');
    expect(realm).toContain('Issue a decree first');
    expect(realm).toContain('/api/social/mention-search');
  });
  it('Dynasty header names the realm and built kinds disable', () => {
    expect(dynasty).toContain('Realm: {realmName}');
    expect(dynasty).toContain("? 'Built' : 'Build'");
  });
});

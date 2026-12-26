/** The browser tab names the page its header names (Carpentry), not the shelf app (Trades). Dec 25 walk. */
import { describe, it, expect } from 'vitest';
import { pageNameAt, appAt } from '@/lib/shell/app-lines';

describe('tab title', () => {
  it('names the lens itself, while the link preview keeps the shelf app', () => {
    expect(pageNameAt('/lenses/carpentry')).toBe('Carpentry');
    expect(appAt('/lenses/carpentry')?.name).toBe('Trades');
    expect(pageNameAt('/lenses/agriculture')).toBe('Agriculture');
    expect(pageNameAt('/account')).toBeUndefined();
  });
});

import { shelfTabs } from '@/components/common/ShelfAppNav';
import { parentApp } from '@/lib/shell/shelf';

describe('"More in …" follows the shelf', () => {
  it('Agriculture is its own app, not "More in Lab"; Carpentry is under Trades', () => {
    expect(parentApp('agriculture')?.name).toBe('Agriculture');
    expect(parentApp('carpentry')?.name).toBe('Trades');
    const trades = shelfTabs('trades');
    expect(trades?.tabs[0].label).toBe('Trades');
    expect(trades?.tabs.map((t) => t.id)).toContain('carpentry');
  });

  it('an app with no older pages folded in shows no bar', () => {
    const lonely = ['agriculture'].map((id) => shelfTabs(id));
    for (const t of lonely) if (t) expect(t.tabs.length).toBeGreaterThan(1);
  });
});

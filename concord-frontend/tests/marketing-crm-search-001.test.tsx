// §6-flagged fixer-authored gate for FIX-marketing-001 (B6).
// The CRM search input must stay mounted while typing: a search refresh
// must not re-enter the loading branch (which unmounts the input and
// drops every keystroke after the first), and the refresh is debounced.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(
  join(process.cwd(), 'components/marketing/MarketingContactsPanel.tsx'),
  'utf8',
);

describe('FIX-marketing-001 CRM search typing', () => {
  it('refresh does not re-enter the loading branch', () => {
    expect(src).not.toContain('setLoading(true)');
    expect(src).toContain('useState(true)');
  });

  it('search refresh is debounced, not fired per keystroke', () => {
    expect(src).toContain('searchTimer');
    expect(src).toContain('clearTimeout(searchTimer.current)');
    expect(src).toContain('setTimeout(() => { void refresh(v); }, 250)');
    expect(src).not.toContain('void refresh(e.target.value)');
  });
});

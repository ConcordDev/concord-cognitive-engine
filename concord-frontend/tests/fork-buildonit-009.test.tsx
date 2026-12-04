// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6.
// FIX-fork-009 (re-review observation): "Build on it" fired no request
// on click or keyboard — remix() gated on window.prompt, which native-
// dialog suppression silently no-ops. The title now comes from an
// inline form that fires card-remix directly.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(process.cwd(), 'components/dtus/binder/CardStage.tsx'), 'utf8');

describe('FIX-fork-009 — Build on it fires without a native dialog', () => {
  it('remix path uses no window.prompt', () => {
    expect(src).not.toContain('window.prompt');
  });

  it('inline title form fires card-remix', () => {
    expect(src).toContain('bd-remix-title');
    expect(src).toContain("bd<{ card: Card }>('card-remix'");
    expect(src).toContain('Create the card');
  });
});

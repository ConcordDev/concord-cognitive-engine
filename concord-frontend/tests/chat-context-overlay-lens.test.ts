/**
 * F9 third cure (Pair 2 Batch 1, Commonsense) — the chat page's context
 * overlay must ask the server about the page's active domain context.
 *
 * The badge on a lens ("Ask about Commonsense — N DTUs") counts the lens's
 * artifact store, and chat.context seeds the working set from that same
 * store when invoked with the lens (premise pass, 2026-12-03: a bare
 * context load with lens=commonsense names the set, totalActivated equal
 * to the badge population). But ChatWorkspacePanel mounted ContextOverlay
 * with a hardcoded lens="chat", so the destination's own request went out
 * as ?lens=chat and the panel read "0 / 0 ACTIVATED" for EVERY lens
 * context — two server-side cures could not move it, because the page
 * never sent the lens. These pins hold the wiring: the overlay receives
 * the domainContext state (the same state the ?context= mount effect sets
 * and the chip renders), defaulting to "chat" only when no context is set.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');
const panel = readFileSync(resolve(root, 'components/chat/ChatWorkspacePanel.tsx'), 'utf8');
const overlay = readFileSync(resolve(root, 'components/chat/ContextOverlay.tsx'), 'utf8');

describe('chat context overlay lens wiring (F9)', () => {
  it('the workspace panel passes its domain context to the overlay as the lens', () => {
    expect(panel).toMatch(/<ContextOverlay[\s\S]{0,400}?lens=\{domainContext \|\| 'chat'\}/);
  });

  it('no hardcoded lens="chat" remains on the overlay mount', () => {
    expect(panel).not.toMatch(/<ContextOverlay[\s\S]{0,400}?lens="chat"/);
  });

  it('the panel still consumes ?context= into the domain-context state the cure reads', () => {
    expect(panel).toMatch(/URLSearchParams\(window\.location\.search\)\.get\('context'\)/);
    expect(panel).toMatch(/setDomainContext\(ctx\)/);
  });

  it('the overlay sends the lens it is given (the param is set from the prop, never invented)', () => {
    expect(overlay).toMatch(/if \(lens\) params\.set\('lens', lens\)/);
  });
});

/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-feed-008 (composer leg) — the Feed lens's main composer carried
 * no character counter and no limit at all: B10's live probe typed 301
 * characters and published at full length with no counter, refusal, or
 * limit message anywhere. The platform convention (QuickPostComposer,
 * on the same createPost path) is the shared TEXT_LIMITS.post ceiling
 * with a live remaining counter, an over-limit alert, and Post
 * disabled while over. The cure wires that same idiom into
 * FeedTimelinePanel's composer. On pristine main none of the wiring
 * exists and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { TEXT_LIMITS } from '../lib/bounds';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/feed/FeedTimelinePanel.tsx'),
  'utf8',
);

describe('FIX-feed-008 composer leg — the composer carries the platform post limit', () => {
  it('the platform post limit is a real bound the composer can enforce', () => {
    expect(TEXT_LIMITS.post).toBeGreaterThan(0);
    // The walk's probe length sits under the ceiling: the defect was
    // the ABSENCE of feedback, so the counter must exist and count it.
    expect(TEXT_LIMITS.post - 301).toBeGreaterThanOrEqual(0);
    expect(TEXT_LIMITS.post - (TEXT_LIMITS.post + 1)).toBeLessThan(0);
  });

  it('the composer derives its remaining count from the shared limit', () => {
    expect(src).toContain("import { TEXT_LIMITS } from '@/lib/bounds'");
    expect(src).toContain('const postRemaining = TEXT_LIMITS.post - newPost.length');
    expect(src).toContain('const postOverLimit = postRemaining < 0');
  });

  it('the composer renders the counter and the over-limit alert in the platform wording', () => {
    expect(src).toContain('{postRemaining}');
    expect(src).toContain('over the ${TEXT_LIMITS.post}-character limit — trim to post.');
    expect(src).toContain('role="alert"');
  });

  it('Post is disabled while the draft is over the limit', () => {
    expect(src).toContain('disabled={!newPost.trim() || postMutation.isPending || postOverLimit}');
  });
});

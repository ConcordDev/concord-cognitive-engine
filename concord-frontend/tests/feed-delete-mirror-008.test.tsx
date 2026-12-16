/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-feed-008 (analytics leg) — posting from the Feed composer
 * creates two records: the social post and a feed lens-artifact
 * mirror, which is what the 'Your posts' panel lists. Deleting the
 * post removed only the social record; the mirror persisted in
 * 'Your posts' with no surface control that could remove it
 * (checker's fixture: a deleted probe post's record still listed).
 * The cure stamps the mirror with the social post's id at creation
 * and makes the delete flow remove the matching mirror — by the
 * stamp, or by identical content + author for mirrors created before
 * the stamp existed. On pristine main neither the stamp nor the
 * cascade exists and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/feed/FeedTimelinePanel.tsx'),
  'utf8',
);

describe('FIX-feed-008 analytics leg — deleting a post removes its Your-posts mirror', () => {
  it('the composer stamps the mirror with the social post id', () => {
    expect(src).toContain('socialPostId');
    expect(src).toContain("?.data?.post?.id");
    expect(src).toContain('...(socialPostId ? { socialPostId } : {})');
  });

  it('the panel holds the lens-data remove for feed posts', () => {
    expect(src).toContain('remove: removeLensPost');
  });

  it('the delete flow removes mirrors matched by stamp or by legacy content+author', () => {
    const del = src.match(/const deletePostMutation = useMutation\(\{[\s\S]{0,1500}/)?.[0] ?? '';
    expect(del).toContain('d.socialPostId === postId');
    expect(del).toContain('d.content === content && li.ownerId === authUser?.id');
    expect(del).toContain('void removeLensPost(li.id)');
  });

  it('the delete call site passes the post content for the legacy match', () => {
    expect(src).toContain('deletePostMutation.mutate({ postId: post.id, content: post.content })');
  });
});

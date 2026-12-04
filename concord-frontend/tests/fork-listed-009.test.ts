/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-fork-009 — both fork entry points failed to produce a listed
 * fork (B10, hand-walked live, second draw):
 *  (1) The feed renders PullToSubstrate per POST with the post's id;
 *      its Fork / Remix (and Pull) buttons POST /api/lens/feed/<id>/pull,
 *      but the pull route only looked in the lens-artifact store —
 *      posts live in the social store — so every feed fork answered
 *      404 "Artifact not found".
 *  (2) The DTU Browser's 'Build on it' (POST /api/dtus/:id/fork)
 *      created a derivative DTU with correct lineage, yet the Fork
 *      lens still showed Total Forks 0: nothing anywhere wrote a
 *      fork-lens record.
 * The cure resolves feed posts in the pull route (visibility-checked
 * via the social layer's getPost) and records every fork produced by
 * either endpoint as a fork-lens artifact in the shape the Fork
 * lens's Lineage view maps. The handlers live in the server monolith,
 * so the gate pins the wiring at the source (the server suite's own
 * route-pin form); behaviour is proven on the post-deploy re-walk.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const srv = fs.readFileSync(path.join(process.cwd(), '../server/server.js'), 'utf8');

describe('FIX-fork-009 — fork entry points produce listed forks', () => {
  it('the pull route resolves feed posts from the social store before its 404', () => {
    const pull = srv.match(/app\.post\("\/api\/lens\/:domain\/:id\/pull"[\s\S]{0,2400}/)?.[0] ?? '';
    expect(pull).toContain('req.params.domain === "feed"');
    expect(pull).toContain('socialGetPost(STATE, req.params.id');
    expect(pull.indexOf('socialGetPost')).toBeLessThan(pull.indexOf('Artifact not found'));
  });

  it('a fork-lens recorder exists and writes the Fork lens record shape', () => {
    const helper = srv.match(/async function _recordForkLensEntry[\s\S]{0,1100}/)?.[0] ?? '';
    expect(helper).toContain('runMacro("lens", "create"');
    expect(helper).toContain('domain: "fork"');
    expect(helper).toContain('entityId: sourceId');
    expect(helper).toContain('entityName: sourceTitle || sourceId');
    expect(helper).toContain('status: "active"');
    expect(helper).toContain('lastActivity: nowISO()');
  });

  it('the DTU fork endpoint records the fork it creates', () => {
    const forkRoute = srv.match(/app\.post\("\/api\/dtus\/:id\/fork"[\s\S]{0,2200}/)?.[0] ?? '';
    expect(forkRoute).toContain('await _recordForkLensEntry(req, {');
    expect(forkRoute).toContain('workspace: forkedDtu.id');
  });

  it('the pull route records a fork when it pulls a feed post', () => {
    const pull = srv.match(/app\.post\("\/api\/lens\/:domain\/:id\/pull"[\s\S]{0,5200}/)?.[0] ?? '';
    expect(pull).toContain('if (feedPost) {');
    expect(pull).toContain('await _recordForkLensEntry(req, {');
    expect(pull).toContain('sourceId: feedPost.id');
  });
});

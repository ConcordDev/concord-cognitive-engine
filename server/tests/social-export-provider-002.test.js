// social-002 pin — the social lens export must carry the caller's
// own posts. Pristine behaviour: posts live in STATE._social.posts
// (Map keyed by postId); exportCallerLensState reads Map values
// only via value.get(userId), so the export reports nothing to
// export beside an account holding posts.
import { test } from 'node:test';
import assert from 'node:assert';

globalThis._concordSTATE = {
  _social: {
    posts: new Map([
      ['post_mine', { id: 'post_mine', userId: 'u1', content: 'my exportable post', visibility: 'public', createdAt: '2026-12-05T00:00:00Z' }],
      ['post_theirs', { id: 'post_theirs', userId: 'u2', content: 'not mine', visibility: 'public', createdAt: '2026-12-05T00:00:00Z' }],
    ]),
    profiles: new Map(),
    followers: new Map(),
    following: new Map(),
    notifications: new Map(),
  },
};

const { collectLensExport } = await import('../lib/lens-export.js');
const { default: registerSocialActions } = await import('../domains/social.js');
registerSocialActions(() => {});

const runMacro = async () => ({ ok: true, result: [] });

test('social export carries caller posts only', async () => {
  const out = await collectLensExport({ runMacro, domain: 'social', ctx: { actor: { userId: 'u1' } } });
  const ids = (out.artifacts || []).map((a) => a.id);
  assert.ok(ids.includes('post_mine'), 'caller post rides the export');
  assert.ok(!ids.includes('post_theirs'), "another user's post never rides");
});

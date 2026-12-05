// FIX-forum-002 pin — a topic created without a supplied author name
// must store the account's stable handle, never the viewer-relative
// word "Me". Pristine behaviour: author falls back to "Me" whenever
// the client sends no author.
import { test } from 'node:test';
import assert from 'node:assert';
import registerForumActions from '../domains/forum.js';

function harness() {
  const handlers = new Map();
  registerForumActions((domain, action, fn) => handlers.set(`${domain}.${action}`, fn));
  return handlers;
}

const stubDb = {
  prepare: (sql) => ({
    all: () => [{ name: 'id' }, { name: 'username' }],
    get: () => ({ username: 'builder10' }),
  }),
};

test('topic-create without author stores the stable handle, not "Me"', () => {
  globalThis._concordSTATE = { forumLens: {}, db: stubDb };
  const handlers = harness();
  const create = handlers.get('forum.topic-create');
  const out = create({ actor: { userId: 'u1' }, db: stubDb }, null, { title: 'Hello', body: 'First post' });
  assert.equal(out.ok, true);
  assert.equal(out.result.topic.author, 'builder10');
  assert.notEqual(out.result.topic.author, 'Me');
});

test('topic-create keeps a supplied stable author name', () => {
  globalThis._concordSTATE = { forumLens: {}, db: stubDb };
  const handlers = harness();
  const create = handlers.get('forum.topic-create');
  const out = create({ actor: { userId: 'u1' }, db: stubDb }, null, { title: 'Hi', body: 'Body', author: 'Ramaj' });
  assert.equal(out.ok, true);
  assert.equal(out.result.topic.author, 'Ramaj');
});

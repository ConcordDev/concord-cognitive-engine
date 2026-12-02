// FIX-physics-006 (RCA-ask-silent, answer leg) — the Ask from Physics
// answered about the Materials lens because the launch's domain had no
// facts provider: buildLensFactsBlock('physics') returned '' and the
// analyst answered from the context label alone. The provider now
// mirrors PhysicsLab's own reads (physics.scene-list +
// physics.curriculum-list). On the pre-fix tree every case below gets
// '' back, so all three tests fail before and pass after.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  runs: new Map<string, unknown>(),
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: async (domain: string, action: string) =>
    state.runs.get(`${domain}:${action}`) ?? { data: { ok: false, error: 'not mocked' } },
  api: {
    get: async () => {
      throw new Error('not mocked');
    },
  },
  apiHelpers: {},
}));

import { buildLensFactsBlock } from '@/components/chat/lensAccountFacts';

function run(domain: string, action: string, result: unknown, ok = true) {
  state.runs.set(`${domain}:${action}`, { data: { ok, result, error: ok ? undefined : 'boom' } });
}

function physicsReads() {
  run('physics', 'scene-list', {
    scenes: [
      { id: 's1', name: 'Pendulum sweep', bodyCount: 2, constraintCount: 1, fluidCount: 0, updatedAt: '2026-11-10T00:00:00Z', shareCode: null },
      { id: 's2', name: 'Orbital toy', bodyCount: 3, constraintCount: 0, fluidCount: 1, updatedAt: '2026-11-11T00:00:00Z', shareCode: null },
    ],
  });
  run('physics', 'curriculum-list', {
    modules: [
      { id: 'm1', title: 'Pendulum Lab', topic: 'oscillation', difficulty: 'intro', description: '', stepCount: 4 },
      { id: 'm2', title: 'Projectile Range', topic: 'kinematics', difficulty: 'intro', description: '', stepCount: 5 },
      { id: 'm3', title: 'Spring Energy', topic: 'energy', difficulty: 'core', description: '', stepCount: 6 },
    ],
  });
}

beforeEach(() => {
  state.runs.clear();
});

describe('physics facts (FIX-physics-006)', () => {
  it('composes the block from the lab\'s own scene and curriculum reads', async () => {
    physicsReads();
    const block = await buildLensFactsBlock('physics');
    expect(block).toContain('ACCOUNT FACTS — Physics');
    expect(block).toContain('Saved scenes: 2 saved — Pendulum sweep, Orbital toy');
    expect(block).toContain('(source: Physics lab — physics.scene-list)');
    expect(block).toContain('Curriculum modules: 3 guided labs — Pendulum Lab, Projectile Range, Spring Energy');
    expect(block).toContain('(source: Physics lab — physics.curriculum-list)');
    expect(block).toContain('never describe another lens\'s contents in its place');
  });

  it('names a failed read as unreadable instead of zero-filling it', async () => {
    physicsReads();
    run('physics', 'scene-list', undefined, false);
    const block = await buildLensFactsBlock('physics');
    expect(block).toContain('Not readable just now: the saved scenes');
    expect(block).not.toContain('Saved scenes:');
    expect(block).toContain('Curriculum modules: 3 guided labs');
  });

  it('declines when neither physics read answers', async () => {
    const block = await buildLensFactsBlock('physics');
    expect(block).toContain('ACCOUNT FACTS — Physics could not be read just now');
  });

  it('a successful empty scene list is a real 0 fact, not a decline', async () => {
    run('physics', 'scene-list', { scenes: [] });
    run('physics', 'curriculum-list', { modules: [] });
    const block = await buildLensFactsBlock('physics');
    expect(block).toContain('Saved scenes: 0 saved');
    expect(block).toContain('Curriculum modules: 0 guided labs');
    expect(block).not.toContain('could not be read');
  });
});

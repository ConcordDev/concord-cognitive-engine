// ConKay frontend lane pins: chat queue (rapid edits never swallowed),
// health badge derivation (no stuck "Starting" for non-operator viewers),
// camera fit from drawn bounds, and viewport titles (design name, not the
// stale study). Pure logic extracted from the controller / ribbon / mesh
// view so these run without a browser or a live brain.
import { describe, it, expect } from 'vitest';
import { cancelAsk, drainAsks, enqueueAsk, queueLabel, type QueuedAsk } from '@/lib/conkay/chat-queue';
import { deriveHealthBadge } from '@/lib/conkay/health-badge';
import { boundsSpan, fitCameraToBounds, modelIdentityKey } from '@/lib/conkay/camera-fit';
import { saveNameForTable, studyIsOnTable, tableKind, viewportTitle } from '@/lib/conkay/viewport-state';

const ask = (id: string, label = id): QueuedAsk => ({ id, label, kind: 'send', text: label });

describe('chat queue: rapid edits while busy', () => {
  it('a second queued ask never overwrites the first', () => {
    let q: QueuedAsk[] = [];
    q = enqueueAsk(q, ask('a', 't_w = 8 mm and re-run'));
    q = enqueueAsk(q, ask('b', 't_w = 10 mm and re-run'));
    q = enqueueAsk(q, ask('c', 'make it lighter'));
    expect(q.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(queueLabel(q)).toContain('Queued (3)');
    expect(queueLabel(q)).toContain('t_w = 8 mm');
  });

  it('drains FIFO, including asks enqueued during the drain', async () => {
    let q: QueuedAsk[] = [ask('a'), ask('b')];
    const ran: string[] = [];
    const take = () => { const [head, ...rest] = q; q = rest; return head ?? null; };
    const n = await drainAsks(take, async (a) => {
      ran.push(a.id);
      // A rapid edit typed while a queued ask runs joins the same drain.
      if (a.id === 'a') q = enqueueAsk(q, ask('c'));
    });
    expect(ran).toEqual(['a', 'b', 'c']);
    expect(n).toBe(3);
    expect(q).toEqual([]);
  });

  it('cancel removes one ask and hands it back for the announcement', async () => {
    const q0 = [ask('a', 'first'), ask('b', 'second'), ask('c', 'third')];
    const { queue, cancelled } = cancelAsk(q0, 'b');
    expect(cancelled?.label).toBe('second');
    expect(queue.map((x) => x.id)).toEqual(['a', 'c']);
    expect(cancelAsk(q0, 'missing').cancelled).toBeNull();
    let q = queue;
    const ran: string[] = [];
    await drainAsks(() => { const [h, ...r] = q; q = r; return h ?? null; }, async (a) => { ran.push(a.id); });
    expect(ran).toEqual(['a', 'c']); // the cancelled ask never runs
  });

  it('one failing ask does not strand the rest of the queue', async () => {
    let q: QueuedAsk[] = [ask('a'), ask('boom'), ask('c')];
    const ran: string[] = [];
    const errors: string[] = [];
    await drainAsks(
      () => { const [h, ...r] = q; q = r; return h ?? null; },
      async (a) => { if (a.id === 'boom') throw new Error('solver down'); ran.push(a.id); },
      (a) => errors.push(a.id),
    );
    expect(ran).toEqual(['a', 'c']);
    expect(errors).toEqual(['boom']);
  });
});

describe('health badge derivation', () => {
  it('non-operator payload (brains only) is live, never stuck Starting', () => {
    // Exactly what /api/system/health returns a member: no uptime/heartbeat.
    const b = deriveHealthBadge({ ok: true, health: { brains: { mode: 'five_brain', onlineCount: 5 } } }, false);
    expect(b.tone).toBe('live');
    expect(b.label).toBe('5 brains online');
    expect(b.label).not.toContain('Starting');
    expect(b.hbTitle).toContain('not reported');
  });

  it('shows heartbeat age truthfully when reported', () => {
    const b = deriveHealthBadge({
      health: {
        uptime: 7200,
        brains: { mode: 'five_brain', onlineCount: 5 },
        heartbeat: { tick: 480, lastTickAgoMs: 9_000, alive: true },
        substrate: { total: 1200, compacted: 30 },
      },
    }, false);
    expect(b.tone).toBe('live');
    expect(b.label).toBe('5 brains online · tick 9s ago');
    expect(b.hbTitle).toContain('tick 480');
  });

  it('a stale heartbeat degrades even if the alive flag disagrees', () => {
    const b = deriveHealthBadge({
      health: {
        uptime: 7200,
        brains: { mode: 'five_brain', onlineCount: 5 },
        heartbeat: { tick: 480, lastTickAgoMs: 300_000, alive: true },
      },
    }, false);
    expect(b.tone).toBe('warn');
    expect(b.label).toContain('Degraded');
    expect(b.label).toContain('tick 300s ago');
  });

  it('warming only with a real young uptime and no tick yet', () => {
    const young = deriveHealthBadge({
      health: { uptime: 20, brains: { mode: 'partial', onlineCount: 2 }, heartbeat: { tick: 0, lastTickAgoMs: null, alive: false } },
    }, false);
    expect(young.label).toContain('Starting');
    // Same heartbeat, old process: that is stalled/degraded, not warming.
    const old = deriveHealthBadge({
      health: { uptime: 7200, brains: { mode: 'five_brain', onlineCount: 5 }, heartbeat: { tick: 0, lastTickAgoMs: null, alive: false } },
    }, false);
    expect(old.label).not.toContain('Starting');
    expect(old.tone).toBe('warn');
  });

  it('partial brains and brains-offline say so; unreachable is unknown', () => {
    expect(deriveHealthBadge({ health: { brains: { mode: 'partial', onlineCount: 2 } } }, false).label)
      .toBe('2 brains online');
    expect(deriveHealthBadge({ health: { brains: { mode: 'partial', onlineCount: 2 } } }, false).tone).toBe('warn');
    const off = deriveHealthBadge({ health: { brains: { mode: 'fallback', onlineCount: 0 } } }, false);
    expect(off.label).toContain('Brains offline');
    expect(off.tone).toBe('dim');
    expect(deriveHealthBadge(undefined, true).label).toBe('Status unknown');
    expect(deriveHealthBadge(undefined, false).tone).toBe('dim');
  });
});

describe('camera fit from drawn bounds', () => {
  it('frames a small part and a huge assembly at proportional distances', () => {
    const small = fitCameraToBounds({ min: [0, 0, 0], max: [100, 50, 10] });
    const huge = fitCameraToBounds({ min: [0, 0, 0], max: [100_000, 50_000, 10_000] });
    expect(huge.distance / small.distance).toBeCloseTo(1000, 5);
    expect(small.target).toEqual([50, 25, 5]);
    expect(small.span).toBe(100);
    // Camera sits outside the bounding sphere, looking at the centre.
    const radius = 0.5 * Math.hypot(100, 50, 10);
    expect(small.distance).toBeGreaterThan(radius);
    expect(small.near).toBeGreaterThan(0);
    expect(small.far).toBeGreaterThan(small.distance);
  });

  it('centres on off-origin models and narrows for portrait aspect', () => {
    const bounds = { min: [1000, -500, 200] as [number, number, number], max: [1300, -200, 500] as [number, number, number] };
    const wide = fitCameraToBounds(bounds, { aspect: 16 / 9 });
    const portrait = fitCameraToBounds(bounds, { aspect: 0.5 });
    expect(wide.target).toEqual([1150, -350, 350]);
    expect(portrait.distance).toBeGreaterThan(wide.distance);
  });

  it('degenerate or missing bounds never produce NaN', () => {
    for (const b of [null, undefined, { min: [0, 0, 0] as [number, number, number], max: [0, 0, 0] as [number, number, number] }]) {
      const fit = fitCameraToBounds(b);
      expect(fit.position.every(Number.isFinite)).toBe(true);
      expect(fit.distance).toBeGreaterThan(0);
    }
    expect(boundsSpan(null)).toBe(0);
  });

  it('model identity distinguishes same-size different geometry', () => {
    const a = modelIdentityKey({ title: 'bracket', positions: [0, 0, 0, 10, 0, 0, 0, 10, 0], indices: [0, 1, 2], bbox_mm: { length: 10, width: 10, height: 0 } });
    const b = modelIdentityKey({ title: 'bracket', positions: [0, 0, 0, 10, 0, 0, 0, 10, 5], indices: [0, 1, 2], bbox_mm: { length: 10, width: 10, height: 0 } });
    expect(a).not.toBe(b);
    expect(modelIdentityKey({ title: 'x', positions: [0, 0, 0], indices: [] }))
      .not.toBe(modelIdentityKey({ title: 'y', positions: [0, 0, 0], indices: [] }));
  });
});

describe('viewport title / stale study', () => {
  it('an opened design is labelled by the design, not the stale study', () => {
    const t = { designLabel: 'Shelf bracket', studyName: 'I-beam' };
    expect(viewportTitle(t)).toBe('Shelf bracket');
    expect(saveNameForTable(t)).toBe('Shelf bracket');
    expect(studyIsOnTable(t)).toBe(false);
  });

  it('build beats mesh beats study; blank has no title or study', () => {
    expect(viewportTitle({ buildTitle: 'Bracket build', meshTitle: 'mesh', studyName: 'I-beam' })).toBe('Bracket build');
    expect(viewportTitle({ meshTitle: 'Gear', studyName: 'I-beam' })).toBe('Gear');
    expect(viewportTitle({ studyName: 'I-beam' })).toBe('I-beam');
    const blank = { blank: true, studyName: 'I-beam' };
    expect(tableKind(blank)).toBe('blank');
    expect(viewportTitle(blank)).toBeNull();
    expect(saveNameForTable(blank)).toBe('');
    expect(studyIsOnTable(blank)).toBe(false);
  });
});

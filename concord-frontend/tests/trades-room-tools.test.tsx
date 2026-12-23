// Every tool the Trades rooms offer opens a real panel, and each lives in one room.
import { describe, expect, it, vi } from 'vitest';

const loaders = vi.hoisted(() => [] as (() => Promise<{ default: unknown }>)[]);
vi.mock('next/dynamic', () => ({ default: (get: () => Promise<{ default: unknown }>) => { loaders.push(get); return () => null; } }));
vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(), api: { get: vi.fn(), post: vi.fn() } }));

import { isTool, toolList } from '@/components/trades/table/RoomTools';

describe('Trades room tools', () => {
  it('has a panel behind every tool', async () => {
    const panels = await Promise.all(loaders.map((get) => get()));
    expect(panels).toHaveLength(18);
    for (const p of panels) expect(p.default).toBeTypeOf('function');
  }, 60_000);
  it('opens a tool only in its own room', () => {
    expect(isTool('calendar', 'schedule')).toBe(true);
    expect(isTool('calendar', 'jobs')).toBe(false);
    expect(isTool('toString', 'jobs')).toBe(false);
    expect(isTool(null, 'jobs')).toBe(false);
    expect(new Set(toolList.map((t) => t.name)).size).toBe(toolList.length);
  });
});

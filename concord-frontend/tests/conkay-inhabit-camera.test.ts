import { describe, it, expect } from 'vitest';
import { spawnPose, wallsFor, stepPose, insideEnvelope, EYE_HEIGHT_M } from '@/lib/conkay/inhabit-camera';
import { dragIntentFromPixels, dragIntentFromSlider } from '@/lib/conkay/drag-part';

const HUT = { x: 4, y: 3, z: 2.6 };
const DOOR = [{ kind: 'door', widthM: 0.9, heightM: 2.1 }];

describe('inhabit camera', () => {
  it('spawns outside the door at eye height, steps in through the gap', () => {
    const pose = spawnPose(HUT);
    expect(pose.y).toBe(EYE_HEIGHT_M);
    expect(insideEnvelope(pose, HUT)).toBe(false);
    const walls = wallsFor(HUT, DOOR);
    let p = stepPose(pose, 1.5, 0, walls);
    expect(p.collided).toEqual([]);
    p = stepPose(p, 1.5, 0, walls);
    expect(insideEnvelope(p, HUT)).toBe(true);
  });

  it('wall blocks beside the door; no door stated means no gap', () => {
    const walls = wallsFor(HUT, DOOR);
    const beside = { ...spawnPose(HUT), x: 1.5 };
    const p = stepPose(beside, 2.5, 0, walls);
    expect(insideEnvelope(p, HUT)).toBe(false);
    expect(p.collided.join(' ')).toMatch(/south wall/);
    const sealed = wallsFor(HUT, []);
    const q = stepPose(spawnPose(HUT), 2.5, 0, sealed);
    expect(insideEnvelope(q, HUT)).toBe(false);
    expect(q.collided.join(' ')).toMatch(/no door stated/);
  });
});

describe('drag-part intent', () => {
  it('pixels/slider become typed mm deltas with bounds', () => {
    expect(dragIntentFromPixels('P:length', 10, 0.5)).toEqual(
      { parameterId: 'P:length', delta: '5 mm' });
    expect(dragIntentFromSlider('P:length', 6.35, 9, { snapMm: 0.5, minMm: 3, maxMm: 16 }))
      .toEqual({ parameterId: 'P:length', delta: '2.65 mm', snap: '0.5 mm', min: '3 mm', max: '16 mm' });
    expect(() => dragIntentFromPixels('P:length', 10, 0)).toThrow(/mm-per-pixel/);
  });
});

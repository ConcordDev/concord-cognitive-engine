// photography-007 pin — photo details show camera, date,
// and exposure metadata when present. Pristine behaviour:
// frames are created with null metadata and EXIF sent by
// the client is dropped, so details carry filename only.
import { test } from 'node:test';
import assert from 'node:assert';
import registerPhotography from '../domains/photography.js';

test('frame EXIF rides shoot-list details', async () => {
  globalThis._concordSTATE = {};
  const handlers = new Map();
  registerPhotography((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const ctx = { actor: { userId: 'u1' } };
  const created = await handlers.get('photography.shoot-create')(ctx, null, { name: 'Probe Roll', frames: ['seed.jpg'] });
  assert.equal(created.ok, true, JSON.stringify(created));
  const rollId = created.result.shoot.id;
  const added = await handlers.get('photography.shoot-add-frame')(ctx, null, {
    rollId, filename: 'probe.jpg',
    exif: { camera: 'ProbeCam X100', iso: 400, aperture: 2.8, shutter: '1/250', focalLength: 35, takenAt: '2026-11-01T10:00:00' },
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  const list = await handlers.get('photography.shoot-list')(ctx, null, {});
  const frame = list.result.shoots[0].frames.find((f) => f.filename === 'probe.jpg');
  assert.equal(frame.camera, 'ProbeCam X100');
  assert.equal(frame.captureDate, '2026-11-01T10:00:00');
  assert.equal(frame.iso, 400);
  assert.equal(frame.aperture, 2.8);
  assert.equal(frame.shutter, '1/250');
});

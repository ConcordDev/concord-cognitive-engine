// Reproducible live walk of the 3D model editor against a real backend +
// frontend (see app/lenses/model-editor-walk fixture page).
//
//   Backend:  DATA_DIR=$(mktemp -d) PORT=5051 CONCORD_RATE_LIMIT_BYPASS=1 \
//             node server/server.js
//   Frontend: BACKEND_URL=http://127.0.0.1:5051 npx next dev -p 3107
//   Walk:     WALK_BASE=http://127.0.0.1:3107 node tests/walk/model-editor.walk.mjs
//
// Seeds REAL owned records through the API (register → artifact uploads),
// then drives the editor UI: save/reload a version, merge an owned model,
// apply an owned texture, sculpt, undo, download — desktop and fresh
// 390px. Every step asserts; screenshots land in WALK_SHOTS (default
// ./walk-shots). TEST data only, on a throwaway account.
import { createRequire } from 'module';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const BASE = process.env.WALK_BASE || 'http://127.0.0.1:3107';
const SHOTS = process.env.WALK_SHOTS || path.join(path.dirname(fileURLToPath(import.meta.url)), 'walk-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const log = [];
let failures = 0;
const step = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  log.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
  console.log(log[log.length - 1]);
};

/** Minimal valid GLB: one textured tetrahedron-ish quad pair (2 triangles... 4). */
function makeGlb(offset = 0) {
  const positions = new Float32Array([
    offset, 0, 0, offset + 1, 0, 0, offset, 1, 0, offset, 0, 1,
  ]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const indices = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const bin = Buffer.concat([
    Buffer.from(positions.buffer), Buffer.from(normals.buffer),
    Buffer.from(uvs.buffer), Buffer.from(indices.buffer),
  ]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'tetra' }],
    meshes: [{ name: 'tetra', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: 'mat', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.2, 1], roughnessFactor: 0.4, metallicFactor: 0.1 }, doubleSided: true }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [offset, 0, 0], max: [offset + 1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 3, componentType: 5125, count: 12, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 32 },
      { buffer: 0, byteOffset: 128, byteLength: 48 },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  const raw = Buffer.from(JSON.stringify(json));
  const pad = (4 - (raw.length % 4)) % 4;
  const jsonChunk = Buffer.concat([raw, Buffer.alloc(pad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonChunk.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(binChunk.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jh, jsonChunk, bh, binChunk]);
}

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  args: ['--use-gl=swiftshader'],
});

async function seed(page) {
  await page.goto(`${BASE}/lenses/model-editor-walk`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForTimeout(2300); // registration fill-timing gate
  const username = `walk${Date.now().toString(36)}`;
  // Throwaway account, generated password: no credential literal in repo.
  const password = `Walk-${crypto.randomBytes(12).toString('base64url')}-1`;
  return page.evaluate(async ({ username, password, glbA, glbB, png }) => {
    const csrf = () => {
      const m = document.cookie.match(/csrf_token=([^;]+)/);
      return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {};
    };
    const reg = await fetch('/api/auth/register', {
      method: 'POST', credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username, email: `${username}@example.org`,
        password, dateOfBirth: '1990-01-01',
      }),
    });
    const regBody = await reg.json().catch(() => null);
    if (!reg.ok || !regBody?.user?.id) return { error: `register ${reg.status} ${JSON.stringify(regBody)}` };
    const upload = async (b64, filename, type) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const form = new FormData();
      form.append('file', new Blob([bytes], { type }), filename);
      const res = await fetch('/api/artifact/upload', {
        method: 'POST', credentials: 'include', headers: csrf(), body: form,
      });
      const body = await res.json().catch(() => null);
      return { status: res.status, body };
    };
    const a = await upload(glbA, 'walk-a.glb', 'model/gltf-binary');
    const b = await upload(glbB, 'walk-b.glb', 'model/gltf-binary');
    const t = await upload(png, 'walk-tex.png', 'image/png');
    const ownedModels = await (await fetch('/api/model-editor/owned?kind=model', { credentials: 'include' })).json();
    const ownedTextures = await (await fetch('/api/model-editor/owned?kind=texture', { credentials: 'include' })).json();
    return {
      username, password, a, b, t,
      ownedModels: ownedModels.items, ownedTextures: ownedTextures.items,
    };
  }, {
    username, password,
    glbA: makeGlb(0).toString('base64'),
    glbB: makeGlb(2).toString('base64'),
    png: PNG_1PX.toString('base64'),
  });
}

async function walk(viewport, tag, seeded) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (!seeded) {
    seeded = await seed(page);
    step('seed register+uploads', !seeded.error && seeded.a.body?.ok && seeded.b.body?.ok && seeded.t.body?.ok,
      JSON.stringify(seeded.error || [seeded.a.status, seeded.b.status, seeded.t.status]));
    step('owned pickers list uploads with artifact stream urls',
      seeded.ownedModels?.length >= 2
        && seeded.ownedModels.every((m) => m.url.startsWith('/api/artifact/'))
        && seeded.ownedTextures?.length >= 1,
      JSON.stringify({ models: seeded.ownedModels?.map((m) => m.url), textures: seeded.ownedTextures?.length }));
  } else {
    // Fresh context: sign back in as the seeded user.
    await page.goto(`${BASE}/lenses/model-editor-walk`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.evaluate(async ({ username, password }) => {
      await fetch('/api/auth/login', {
        method: 'POST', credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
    }, { username: seeded.username, password: seeded.password });
  }
  const parentId = seeded.a.body.dtuId;
  const url = `/lenses/model-editor-walk?parent=${encodeURIComponent(parentId)}`
    + `&url=${encodeURIComponent(`/api/artifact/${parentId}/stream`)}&title=Walk%20A`;
  await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.getByRole('dialog', { name: 'Edit model' }).waitFor({ timeout: 60000 });
  await page.waitForFunction(
    () => /[1-9]\d* triangles/.test(document.querySelector('[data-testid="triangle-count"]')?.textContent || ''),
    { timeout: 60000 },
  );
  const tri = await page.getByTestId('triangle-count').textContent();
  step(`${tag} loads real owned record`, /4 triangles/.test(tri || ''), tri || '');
  await page.waitForTimeout(1200);
  await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-01-look.png` });

  if (tag === 'desktop') {
    // Recolour + save version 2 against the real record.
    await page.locator('#me-color').evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '#22cc66');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByRole('button', { name: 'Save new version' }).click();
    await page.waitForFunction(
      () => document.body.textContent?.includes('Saved as version 2'),
      { timeout: 60000 },
    ).catch(() => {});
    const status1 = await page.getByRole('dialog', { name: 'Edit model' }).locator('[aria-live="polite"]').textContent();
    step('desktop save version 2', /Saved as version 2/.test(status1 || ''), status1 || '');

    const check = await page.evaluate(async () => {
      const owned = await (await fetch('/api/model-editor/owned?kind=model', { credentials: 'include' })).json();
      const v2 = owned.items.find((m) => m.version === 2);
      let magic = null;
      if (v2) {
        const buf = await (await fetch(v2.url, { credentials: 'include' })).arrayBuffer();
        magic = new DataView(buf).getUint32(0, true);
      }
      return { v2, magic };
    });
    step('saved version listed + streams GLB bytes',
      Boolean(check.v2) && check.magic === 0x46546c67,
      JSON.stringify(check.v2));
    seeded.v2 = check.v2;

    // Merge owned model B, apply owned texture, save version 3 (parent advanced).
    await page.getByRole('tab', { name: 'parts' }).click();
    const partsBefore = await page.locator('aside li').count();
    await page.getByRole('button', { name: /walk-b/ }).first().click();
    await page.waitForFunction(
      (n) => document.querySelectorAll('aside li').length > n, partsBefore, { timeout: 30000 },
    ).catch(() => {});
    const partsAfter = await page.locator('aside li').count();
    step('merge owned model adds parts', partsAfter > partsBefore, `${partsBefore} -> ${partsAfter}`);
    await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-02-merged.png` });

    await page.getByRole('tab', { name: 'look' }).click();
    await page.getByRole('button', { name: /walk-tex/ }).first().click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Save new version' }).click();
    await page.waitForFunction(
      () => document.body.textContent?.includes('Saved as version 3'),
      { timeout: 60000 },
    ).catch(() => {});
    const status2 = await page.getByRole('dialog', { name: 'Edit model' }).locator('[aria-live="polite"]').textContent();
    step('texture + save version 3 (parent advanced)', /Saved as version 3/.test(status2 || ''), status2 || '');
    await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-03-textured.png` });

    // Sculpt drag: assert the GEOMETRY changed (exported GLB bytes
    // differ) and the status line says so — Undo merely being enabled
    // proves nothing, earlier merge/texture commits enable it too.
    const downloadBytes = async () => {
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
        page.getByRole('button', { name: 'Download GLB' }).click(),
      ]);
      if (!dl) return null;
      const file = `${SHOTS}/${tag}-sculpt-check.glb`;
      await dl.saveAs(file);
      return fs.readFileSync(file);
    };
    const beforeSculpt = await downloadBytes();
    await page.getByRole('tab', { name: 'sculpt' }).click();
    const box = await page.getByTestId('editor-canvas-wrap').boundingBox();
    if (box) {
      const cx = box.x + box.width / 2; const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 30, cy + 10, { steps: 5 });
      await page.mouse.up();
    }
    await page.waitForTimeout(600);
    const sculptStatus = await page.getByRole('dialog', { name: 'Edit model' }).locator('[aria-live="polite"]').textContent();
    step('sculpt status reports the stroke', /Sculpt stroke applied/.test(sculptStatus || ''), sculptStatus || '');
    const afterSculpt = await downloadBytes();
    step('sculpt changed the geometry',
      Boolean(beforeSculpt && afterSculpt) && !beforeSculpt.equals(afterSculpt),
      `before=${beforeSculpt?.length} after=${afterSculpt?.length}`);
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.waitForTimeout(400);
    const afterUndo = await downloadBytes();
    step('one undo reverts the whole stroke',
      Boolean(beforeSculpt && afterUndo) && beforeSculpt.equals(afterUndo),
      `before=${beforeSculpt?.length} undo=${afterUndo?.length}`);
    await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-04-sculpt.png` });

    const aiVisible = await page.getByText('Assisted operations').count();
    step('AI hidden without server configuration', aiVisible === 0);

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
      page.getByRole('button', { name: 'Download GLB' }).click(),
    ]);
    step('download GLB', Boolean(download), download ? await download.suggestedFilename() : 'no download');
    if (download) await download.saveAs(`${SHOTS}/${tag}-export.glb`);
  } else {
    // 390: the whole flow, not just tab reachability — merge an owned
    // model, apply an owned texture, save a version, all at phone width.
    await page.getByRole('tab', { name: 'parts' }).click();
    await page.waitForTimeout(500);
    const partsBefore = await page.locator('aside li').count();
    step('390 parts tab', partsBefore >= 1, `parts=${partsBefore}`);
    await page.getByRole('button', { name: /walk-b/ }).first().click();
    await page.waitForFunction(
      (n) => document.querySelectorAll('aside li').length > n, partsBefore, { timeout: 30000 },
    ).catch(() => {});
    const partsAfter = await page.locator('aside li').count();
    step('390 merge owned model adds parts', partsAfter > partsBefore, `${partsBefore} -> ${partsAfter}`);
    await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-01-parts.png` });

    await page.getByRole('tab', { name: 'look' }).click();
    await page.getByRole('button', { name: /walk-tex/ }).first().click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Save new version' }).click();
    await page.waitForFunction(
      () => /Saved as version \d+/.test(document.body.textContent || ''),
      { timeout: 60000 },
    ).catch(() => {});
    const status390 = await page.getByRole('dialog', { name: 'Edit model' }).locator('[aria-live="polite"]').textContent();
    step('390 texture + save version', /Saved as version \d+/.test(status390 || ''), status390 || '');
    await page.screenshot({ timeout: 120000, path: `${SHOTS}/${tag}-02-saved.png` });
  }

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  step(`${tag} no horizontal overflow`, overflow <= 1, `overflow=${overflow}`);
  step(`${tag} no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
  return seeded;
}

const seeded = await walk({ width: 1440, height: 900 }, 'desktop', null);
await walk({ width: 390, height: 844 }, 'mobile390', seeded);
await browser.close();
fs.writeFileSync(path.join(SHOTS, 'walk.log'), log.join('\n') + '\n');
console.log(failures ? `WALK FAILED (${failures})` : 'WALK DONE');
process.exit(failures ? 1 : 0);

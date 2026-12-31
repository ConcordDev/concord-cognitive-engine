// Tests for scripts/ci/collect-lens-shots.mjs, which copies lens screenshots
// out of a Playwright HTML report for .github/workflows/lens-screenshots.yml.
// The report comes from a CI artifact, so the refusals matter as much as the
// copy: wrong names, paths outside data/, missing files and non-PNG bodies
// must all be left behind.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { collect, readZip, SHOT_NAME } from '../../scripts/ci/collect-lens-shots.mjs';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('rest-of-a-png'),
]);

// A minimal zip writer: one entry per file, deflated or stored.
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, body, deflate] of files) {
    const nameBuf = Buffer.from(name);
    const data = deflate ? zlib.deflateRawSync(body) : body;
    const crc = zlib.crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

const sha = (c) => c.repeat(40);

function writeReport(dir, attachments, dataFiles) {
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  for (const [rel, body] of Object.entries(dataFiles)) fs.writeFileSync(path.join(dir, rel), body);
  const fileJson = {
    fileId: 'abc',
    tests: [{ title: 'shots', results: [{ attachments }] }],
  };
  const zip = makeZip([
    ['report.json', Buffer.from(JSON.stringify({ files: [{ fileId: 'abc' }] })), false],
    ['abc.json', Buffer.from(JSON.stringify(fileJson)), true],
  ]);
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    `<html><body><div id="root"></div><template id="playwrightReportBase64">data:application/zip;base64,${zip.toString('base64')}</template></body></html>`,
  );
}

describe('collect-lens-shots', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-shots-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  it('reads stored and deflated zip entries', () => {
    const entries = readZip(makeZip([
      ['a.json', Buffer.from('{"x":1}'), false],
      ['b.json', Buffer.from('{"y":2}'), true],
    ]));
    assert.equal(entries.get('a.json').toString(), '{"x":1}');
    assert.equal(entries.get('b.json').toString(), '{"y":2}');
  });

  it('matches only <lens>-<desktop|phone>-<light|dark>.png names', () => {
    assert.ok(SHOT_NAME.test('linguistics-desktop-light.png'));
    assert.ok(SHOT_NAME.test('game-design-phone-dark.png'));
    assert.ok(!SHOT_NAME.test('test-failed-1.png'));
    assert.ok(!SHOT_NAME.test('../x-desktop-light.png'));
    assert.ok(!SHOT_NAME.test('Linguistics-desktop-light.png'));
  });

  it('copies each lens shot to <lens>/<size>-<theme>.png', () => {
    const report = path.join(tmp, 'report');
    const out = path.join(tmp, 'out');
    writeReport(report, [
      { name: 'linguistics-desktop-light.png', contentType: 'image/png', path: `data/${sha('a')}.png` },
      { name: 'linguistics-phone-dark.png', contentType: 'image/png', path: `data/${sha('b')}.png` },
      { name: 'trace', contentType: 'application/zip', path: `data/${sha('c')}.zip` },
    ], {
      [`data/${sha('a')}.png`]: PNG,
      [`data/${sha('b')}.png`]: PNG,
    });
    const result = collect(report, out);
    assert.deepEqual(result.copied, ['linguistics-desktop-light.png', 'linguistics-phone-dark.png']);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(fs.readdirSync(path.join(out, 'linguistics')).sort(), ['desktop-light.png', 'phone-dark.png']);
    assert.ok(fs.readFileSync(path.join(out, 'linguistics', 'desktop-light.png')).equals(PNG));
  });

  it('leaves behind odd paths, missing files and bodies that are not PNG', () => {
    const report = path.join(tmp, 'report');
    const out = path.join(tmp, 'out');
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'secret.png'), PNG);
    writeReport(report, [
      { name: 'evil-desktop-light.png', contentType: 'image/png', path: '../secret.png' },
      { name: 'gone-desktop-light.png', contentType: 'image/png', path: `data/${sha('d')}.png` },
      { name: 'fake-phone-light.png', contentType: 'image/png', path: `data/${sha('e')}.png` },
    ], {
      [`data/${sha('e')}.png`]: Buffer.from('<script>not a png</script>'),
    });
    const result = collect(report, out);
    assert.deepEqual(result.copied, []);
    assert.deepEqual(result.skipped.map((s) => s.reason).sort(), ['missing file', 'not a PNG', 'unexpected path']);
    assert.equal(fs.existsSync(out), false);
  });

  it('refuses a report without the embedded data', () => {
    const report = path.join(tmp, 'report');
    fs.mkdirSync(report, { recursive: true });
    fs.writeFileSync(path.join(report, 'index.html'), '<html></html>');
    assert.throws(() => collect(report, path.join(tmp, 'out')), /no embedded report data/);
  });
});

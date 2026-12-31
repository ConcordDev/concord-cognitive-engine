#!/usr/bin/env node
// scripts/ci/collect-lens-shots.mjs
//
// Copies the lens screenshots out of a Playwright HTML report so they can be
// committed to the lens-screenshots branch (see
// .github/workflows/lens-screenshots.yml).
//
// The lens-shots specs attach pictures named
// `<lens>-<desktop|phone>-<light|dark>.png`. The HTML reporter stores each
// attachment as data/<sha1>.png and records name -> path inside the zip that
// index.html carries in <template id="playwrightReportBase64">. This script
// reads that zip and copies each matching picture to
// <out>/<lens>/<size>-<theme>.png.
//
// The report comes from a CI artifact, so it is treated as untrusted data:
// nothing in it is executed, names and paths must match strict patterns,
// files must stay inside the report folder, start with the PNG signature and
// stay under MAX_BYTES.
//
// Usage: node scripts/ci/collect-lens-shots.mjs <report-dir> <out-dir>
// Prints one JSON line: { copied: [...], skipped: [...] }

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const SHOT_NAME = /^([a-z0-9][a-z0-9-]{0,60})-(desktop|phone)-(light|dark)\.png$/;
const DATA_PATH = /^data\/[0-9a-f]{40}\.png$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

/** Reads the entries of a zip held in memory. Stored and deflated entries only. */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('report zip: no end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('report zip: bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (size > MAX_ENTRY_BYTES) continue;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('report zip: bad local header');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    if (method === 0) entries.set(name, Buffer.from(raw));
    else if (method === 8) entries.set(name, zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }));
  }
  return entries;
}

/** Pulls the embedded report zip out of the HTML report's index.html. */
export function reportZipFromHtml(html) {
  const m = html.match(/<template id="playwrightReportBase64">data:application\/zip;base64,([A-Za-z0-9+/=\s]+)<\/template>/);
  if (!m) throw new Error('index.html: no embedded report data');
  return Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
}

/** Every { name, path } attachment found anywhere in the report's JSON files. */
export function listAttachments(entries) {
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.attachments)) {
      for (const a of node.attachments) {
        if (a && typeof a.name === 'string' && typeof a.path === 'string') found.push({ name: a.name, path: a.path });
      }
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
  };
  for (const [name, body] of entries) {
    if (!name.endsWith('.json')) continue;
    try { walk(JSON.parse(body.toString('utf8'))); } catch { /* not JSON we know */ }
  }
  return found;
}

export function collect(reportDir, outDir) {
  const root = fs.realpathSync(reportDir);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const attachments = listAttachments(readZip(reportZipFromHtml(html)));
  const copied = [];
  const skipped = [];
  const seen = new Set();
  for (const { name, path: rel } of attachments) {
    const m = SHOT_NAME.exec(name);
    if (!m) continue;
    if (!DATA_PATH.test(rel)) { skipped.push({ name, reason: 'unexpected path' }); continue; }
    const src = path.join(root, rel);
    let real;
    try { real = fs.realpathSync(src); } catch { skipped.push({ name, reason: 'missing file' }); continue; }
    if (!real.startsWith(root + path.sep)) { skipped.push({ name, reason: 'outside report' }); continue; }
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > MAX_BYTES) { skipped.push({ name, reason: 'size' }); continue; }
    const body = fs.readFileSync(real);
    if (!body.subarray(0, 8).equals(PNG_SIGNATURE)) { skipped.push({ name, reason: 'not a PNG' }); continue; }
    const [, lens, size, theme] = m;
    const dest = path.join(outDir, lens, `${size}-${theme}.png`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
    if (!seen.has(name)) { copied.push(name); seen.add(name); }
  }
  return { copied, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [reportDir, outDir] = process.argv.slice(2);
  if (!reportDir || !outDir) {
    console.error('usage: collect-lens-shots.mjs <report-dir> <out-dir>');
    process.exit(2);
  }
  console.log(JSON.stringify(collect(reportDir, outDir)));
}

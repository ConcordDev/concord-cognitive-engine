#!/usr/bin/env node
/**
 * Build the Studio's recorded sound library from public-domain collections.
 *
 *   node scripts/sounds/build.mjs --work <dir> [--only id,id] [--kind melodic|kits|index]
 *
 * For each instrument it fetches only the files it needs (pinned by commit),
 * trims, checks the tuning, makes held notes loop, evens the loudness, and
 * packs the notes into one file: public/sounds/banks/<id>.bank. A bank is
 * "CSB1", a header length, a JSON header, then the encoded notes back to back.
 *
 * Needs git, curl and ffmpeg. The collections are only fetched when a build
 * runs; the site serves the packed files and never contacts them.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES } from './sources.mjs';
import { MELODIC } from './melodic.mjs';
import { KITS } from './kits.mjs';
import * as dsp from './dsp.mjs';

const { SR } = dsp;
const sh = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'concord-frontend/public/sounds');
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const WORK = path.resolve(arg('work', path.join(ROOT, '.sound-build')));
const ONLY = arg('only', '') ? new Set(arg('only', '').split(',')) : null;
const KIND = arg('kind', '');
const JOBS = Number(arg('jobs', 4));

const lists = new Map();
/** Every file path in a pinned collection, read from git without downloading the audio. */
async function files(repo) {
  if (lists.has(repo)) return lists.get(repo);
  const src = SOURCES[repo];
  const dir = path.join(WORK, 'git', repo);
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(dir, { recursive: true });
    await sh('git', ['init', '-q', dir]);
    await sh('git', ['-C', dir, 'remote', 'add', 'origin', src.url]);
  }
  const has = await sh('git', ['-C', dir, 'cat-file', '-e', `${src.rev}^{commit}`]).then(() => true, () => false);
  if (!has) await sh('git', ['-C', dir, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', src.rev]);
  const { stdout } = await sh('git', ['-C', dir, '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', src.rev], { maxBuffer: 64e6 });
  const all = stdout.split('\n').filter((f) => /\.(wav|flac)$/i.test(f));
  lists.set(repo, all);
  return all;
}

/** Download one recording into the work folder (kept only while its instrument builds). */
async function fetchFile(repo, file, into) {
  const src = SOURCES[repo];
  const url = `${src.url.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${src.rev}/${file.split('/').map(encodeURIComponent).join('/')}`;
  const out = path.join(into, `${repo}-${Buffer.from(file).toString('base64url').slice(-90)}${path.extname(file)}`);
  if (!fs.existsSync(out)) await sh('curl', ['-sSfL', '--retry', '4', '--retry-all-errors', '-o', out, url]);
  return out;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/** Evenly spaced picks, always keeping the loudest. */
function spread(list, n) {
  if (list.length <= n) return list;
  if (n === 1) return [list[Math.floor(list.length * 0.7)]];
  return Array.from({ length: n }, (_, i) => list[Math.round(((i + (list.length > n + 1 ? 0.35 : 0)) * (list.length - 1)) / (n - 1 + (list.length > n + 1 ? 0.35 : 0)))]);
}

/** Keep notes no more than `every` semitones apart, always including both ends. */
function thin(notes, every) {
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i + 1];
    const last = out[out.length - 1];
    if (next === undefined ? sorted[i] - last > 1 || out.length === 1 : next - last > every) out.push(sorted[i]);
  }
  return out;
}

const REF_LOUDNESS = -20;

function writeBank(id, header, parts) {
  let at = 0;
  header.zones.forEach((z, i) => { z.o = at; z.b = parts[i].length; at += parts[i].length; });
  const json = Buffer.from(JSON.stringify(header));
  const head = Buffer.alloc(8);
  head.write('CSB1', 0, 'latin1');
  head.writeUInt32LE(json.length, 4);
  fs.mkdirSync(path.join(OUT, 'banks'), { recursive: true });
  const file = path.join(OUT, 'banks', `${id}.bank`);
  fs.writeFileSync(file, Buffer.concat([head, json, ...parts]));
  return fs.statSync(file).size;
}

/** Level so every note of an instrument sits at one loudness; the player adds the dynamics. */
function level(channels, extraDb, winSec, ceiling = -2.5) {
  const peak = dsp.peakOf(channels) || 1;
  const k = 0.89 / peak;
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
  const want = REF_LOUDNESS + extraDb - dsp.loudness(channels, winSec);
  return Math.round(Math.min(want, ceiling + extraDb - dsp.gainToDb(0.89)) * 10) / 10;
}

async function buildMelodic(def) {
  const tmp = fs.mkdtempSync(path.join(WORK, 'take-'));
  const found = [];
  for (const f of await files(def.repo)) {
    if (!f.startsWith(`${def.dir}/`) || f.slice(def.dir.length + 1).includes('/')) continue;
    const m = def.re.exec(f.slice(def.dir.length + 1));
    if (!m) continue;
    const layer = def.layers ? def.layers.findIndex((l) => l.split('|').includes(m.groups.v)) : 0;
    if (layer < 0) continue;
    found.push({ f, note: dsp.noteNumber(m.groups.n), layer, rr: m.groups.rr || 'a' });
  }
  if (!found.length) throw new Error(`${def.id}: no files matched`);
  const nLayers = def.layers ? def.layers.length : 1;
  const picks = [];
  for (let layer = 0; layer < nLayers; layer++) {
    const here = found.filter((x) => x.layer === layer);
    for (const note of thin(here.map((x) => x.note), def.every)) {
      here.filter((x) => x.note === note).sort((a, b) => (a.rr < b.rr ? -1 : 1)).slice(0, def.takes || 1).forEach((x, i) => picks.push({ ...x, take: i }));
    }
  }
  const made = await pool(picks, JOBS, async (p) => {
    const file = await fetchFile(def.repo, p.f, tmp);
    const raw = dsp.collapse(await dsp.decode(file));
    fs.unlinkSync(file);
    return { ...p, raw };
  });
  // The collections count octaves differently, so let the recordings say which one a name means.
  const votes = { '-12': 0, 0: 0, 12: 0, 24: 0 };
  for (const p of made) {
    if (p.note < 40 || p.note > 78) continue;
    const mono = dsp.monoOf(p.raw);
    const at = dsp.onset(mono, 30) + Math.round(0.25 * SR);
    const scored = [-12, 0, 12, 24].map((o) => [o, dsp.pitchNear(mono, at, dsp.noteHz(p.note + o))]).filter(([, hz]) => hz > 0).map(([o, hz]) => [o, dsp.periodicity(mono, at, hz)]);
    if (!scored.length) continue;
    const top = Math.max(...scored.map((s) => s[1]));
    // The highest octave that repeats nearly as well as the best is the real fundamental.
    const pick = scored.filter((s) => s[1] > top - 0.06).sort((a, b) => b[0] - a[0])[0];
    votes[pick[0]] += 1;
  }
  const octave = def.octave ?? Number(Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0]);
  const zones = [];
  const parts = [];
  const notes = [];
  for (const p of made) {
    const m = dsp.monoOf(p.raw);
    const live = m.subarray(Math.max(0, dsp.onset(m, def.kind === 'hold' ? 32 : 36) - 88));
    p.read = def.tuned === false ? { cents: 0, sure: true } : def.bar ? dsp.readBarTuning(live, p.note + octave) : dsp.readTuning(live, p.note + octave, { early: def.bends, short: def.kind === 'short' });
  }
  // One string or bar has one tuning: a take that can't be read, or disagrees with its siblings, follows them.
  const settled = new Map();
  for (const n of new Set(made.map((p) => p.note))) {
    const sure = made.filter((p) => p.note === n && p.read.sure).map((p) => p.read.cents).sort((a, b) => a - b);
    if (sure.length) settled.set(n, sure[(sure.length - 1) >> 1]);
  }
  for (const p of made) {
    let ch = p.raw;
    const root = p.note + octave;
    const mono0 = dsp.monoOf(ch);
    // Bowed and blown notes start where the ear hears them start, so they land on the beat.
    const start = Math.max(0, dsp.onset(mono0, def.kind === 'ring' ? 36 : 23) - (def.kind === 'ring' ? 88 : 330));
    ch = dsp.cut(ch, start, ch[0].length);
    const mono = dsp.monoOf(ch);
    const known = settled.get(p.note);
    if (def.clear && known === undefined) { notes.push(`${root}: no clear pitch, left out`); continue; }
    const cents = p.read.sure && Math.abs(p.read.cents - known) <= 20 ? p.read.cents : known ?? 0;
    const tune = Math.abs(cents) >= 3 ? -Math.round(cents) : 0;
    let loop = null;
    if (def.kind === 'hold') {
      loop = dsp.bakeLoop(ch);
      // A held instrument can't use a note it can't hold; the next one over covers it.
      if (!loop) { notes.push(`${root}: too short to hold, left out`); continue; }
      ch = loop.channels;
    }
    if (!loop) {
      const env = dsp.envelope(dsp.monoOf(ch));
      const top = Math.max(...env);
      let last = env.length - 1;
      while (last > 4 && env[last] < top * 0.0011) last--;
      // Low strings ring longer than high ones.
      const cap = def.maxSec ? def.maxSec * Math.max(0.3, Math.min(1, 1 - (root - 48) / 72)) : 6;
      const len = Math.min(ch[0].length, last * 441 + 882, Math.round(cap * SR));
      ch = dsp.cut(ch, 0, len);
      dsp.fadeOut(ch, Math.min(Math.round(0.7 * SR), Math.round(len * 0.35)));
    }
    dsp.fadeIn(ch, def.kind === 'ring' ? 44 : 330);
    const g = level(ch, 0, def.kind === 'short' ? 0.12 : 0.3);
    parts.push(await dsp.encode(ch, def.q));
    zones.push({ n: root, ...(nLayers > 1 ? { v: p.layer } : {}), ...(p.take ? { t: p.take } : {}), ...(tune ? { c: tune } : {}), g, f: ch[0].length, ...(loop ? { ls: loop.start, le: loop.end } : {}) });
    if (loop && loop.match < 0.75) notes.push(`${root}: loop match ${loop.match.toFixed(2)}`);
    if (Math.abs(cents) > 35) notes.push(`${root}: retuned by ${Math.round(-cents)} cents`);
    if (known === undefined) notes.push(`${root}: pitch unclear, played as named`);
  }
  fs.rmdirSync(tmp);
  const roots = zones.map((z) => z.n);
  const header = { v: 1, id: def.id, kind: def.kind, sr: SR, layers: nLayers, zones };
  const bytes = writeBank(def.id, header, parts);
  const sec = zones.reduce((s, z) => s + z.f / SR, 0);
  console.log(`${def.id.padEnd(18)} ${String(zones.length).padStart(3)} notes  ${Math.min(...roots)}-${Math.max(...roots)}  octave ${octave >= 0 ? '+' : ''}${octave} ${JSON.stringify(votes)}  ${sec.toFixed(0)}s  ${(bytes / 1e6).toFixed(2)} MB  tune ${zones.map((z) => z.c || 0).reduce((a, b) => Math.max(a, Math.abs(b)), 0)}c${notes.length ? `\n    ${notes.join('; ')}` : ''}`);
  return { id: def.id, kind: def.kind, player: def.player, source: def.repo, from: def.dir, notes: zones.length, lo: Math.min(...roots), hi: Math.max(...roots), layers: nLayers, bytes };
}

async function buildKit(def) {
  const tmp = fs.mkdtempSync(path.join(WORK, 'take-'));
  const jobs = [];
  for (const [pi, piece] of def.pieces.entries()) {
    const repo = piece.repo || def.repo;
    const all = await files(repo);
    const hits = all.map((f) => ({ f, m: piece.re.exec(f) })).filter((x) => x.m).map((x) => ({ f: x.f, v: x.m.groups?.v ?? '1', rr: Number(x.m.groups?.rr || 1) }));
    if (!hits.length) throw new Error(`${def.id}/${piece.name}: no files matched`);
    const order = piece.order || [...new Set(hits.map((h) => h.v))].sort((a, b) => Number(a) - Number(b));
    const layers = spread(order.filter((v) => hits.some((h) => h.v === v)), piece.layers);
    layers.forEach((v, li) => {
      const takes = hits.filter((h) => h.v === v).sort((a, b) => a.rr - b.rr).slice(0, piece.takes);
      takes.forEach((h, t) => jobs.push({ pi, piece, repo, f: h.f, li, t, n: layers.length, all }));
    });
  }
  const made = await pool(jobs, JOBS, async (j) => {
    const mics = (j.piece.mics || [['', '', 1]]).map(([from, to, gain, pan]) => ({ f: from ? j.f.split(from).join(to) : j.f, gain, pan })).filter((m) => j.all.includes(m.f));
    const takes = [];
    for (const m of mics) {
      const file = await fetchFile(j.repo, m.f, tmp);
      takes.push({ channels: await dsp.decode(file), gain: m.gain, pan: m.pan || 0 });
      fs.unlinkSync(file);
    }
    let ch = dsp.collapse(takes.length === 1 && !takes[0].pan ? takes[0].channels : dsp.mixMics(takes));
    const mono = dsp.monoOf(ch);
    ch = dsp.cut(ch, Math.max(0, dsp.onset(mono, 34) - 40), ch[0].length);
    const env = dsp.envelope(dsp.monoOf(ch));
    const top = Math.max(...env);
    let last = env.length - 1;
    while (last > 3 && env[last] < top * 0.0018) last--;
    const len = Math.min(ch[0].length, last * 441 + 882, Math.round((j.piece.maxSec || 1.6) * SR));
    ch = dsp.cut(ch, 0, len);
    dsp.fadeIn(ch, 12);
    dsp.fadeOut(ch, Math.min(Math.round(0.5 * SR), Math.round(len * 0.4)));
    const g = level(ch, j.piece.level, 0.1, 1);
    const data = await dsp.encode(ch, len > 1.3 * SR ? 'v1' : 'flac');
    return { ...j, g, data, frames: ch[0].length };
  });
  fs.rmdirSync(tmp);
  const zones = made.map((m) => ({ p: m.pi, ...(m.li ? { v: m.li } : {}), ...(m.t ? { t: m.t } : {}), g: m.g, f: m.frames }));
  const pieces = def.pieces.map((p) => ({ name: p.name, gm: p.gm, ...(p.cuts ? { cuts: p.cuts } : {}) }));
  const bytes = writeBank(def.id, { v: 1, id: def.id, kind: 'kit', sr: SR, pieces, zones }, made.map((m) => m.data));
  console.log(`${def.id.padEnd(18)} ${zones.length} hits, ${pieces.length} pieces, ${(bytes / 1e6).toFixed(2)} MB  gains ${def.pieces.map((p, i) => `${p.name}:${Math.round(zones.filter((z) => z.p === i).reduce((s, z) => s + z.g, 0) / zones.filter((z) => z.p === i).length)}`).join(' ')}`);
  return { id: def.id, kind: 'kit', player: def.player, source: [...new Set([def.repo, ...def.pieces.map((p) => p.repo).filter(Boolean)])].join('+'), notes: zones.length, pieces: pieces.map((p) => ({ name: p.name, gm: p.gm })), bytes };
}

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  const indexFile = path.join(ROOT, 'concord-frontend/lib/daw/sounds/banks.json');
  const index = {};
  const want = (id) => !ONLY || ONLY.has(id);
  const failed = [];
  if (!KIND || KIND === 'melodic') for (const def of MELODIC) if (want(def.id)) { try { index[def.id] = await buildMelodic(def); } catch (e) { failed.push(def.id); console.error(`${def.id} FAILED: ${e.message}`); } }
  if (!KIND || KIND === 'kits') for (const def of KITS) if (want(def.id)) { try { index[def.id] = await buildKit(def); } catch (e) { failed.push(def.id); console.error(`${def.id} FAILED: ${e.message}`); } }
  fs.mkdirSync(path.dirname(indexFile), { recursive: true });
  const order = [...MELODIC, ...KITS].map((d) => d.id);
  // Read the index last, so two builds running side by side keep each other's entries.
  const before = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
  for (const id of Object.keys(before)) index[id] ??= before[id];
  // The page asks for a bank by its content hash, so browsers can keep it for good.
  for (const id of Object.keys(index)) {
    const file = path.join(OUT, 'banks', `${id}.bank`);
    if (!fs.existsSync(file)) { delete index[id]; continue; }
    const data = fs.readFileSync(file);
    index[id] = { ...index[id], bytes: data.length, rev: crypto.createHash('sha256').update(data).digest('hex').slice(0, 10) };
  }
  fs.writeFileSync(indexFile, `${JSON.stringify(Object.fromEntries(order.filter((id) => index[id]).map((id) => [id, index[id]])), null, 1)}\n`);
  if (failed.length) { console.error(`Failed: ${failed.join(', ')}`); process.exitCode = 1; }
}

await main();

#!/usr/bin/env node
/**
 * Build the Studio's sound effects.
 *
 *   node scripts/sounds/effects-build.mjs --work <dir> [--only id,id] [--jobs N]
 *
 * One-shots are trimmed to the sound itself and set to a matched loudness.
 * Backgrounds are cut to their steadiest stretch and blended end into start so
 * they repeat without a seam. Writes public/sounds/effects/<id>.mp3 and
 * public/sounds/effects.json (names, lengths, waveforms, who recorded each).
 *
 * Needs curl and ffmpeg. Downloads stay in the work folder.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES } from './sources.mjs';
import { EFFECTS, EFFECTS_SOURCE } from './effects.mjs';
import { TRANSITIONS } from './transitions.mjs';
import * as dsp from './dsp.mjs';

const { SR } = dsp;
const sh = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'concord-frontend/public/sounds');
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const WORK = path.resolve(arg('work', path.join(ROOT, '.sound-build')));
const ONLY = arg('only', '') ? new Set(arg('only', '').split(',')) : null;
const JOBS = Number(arg('jobs', 4));

const TARGET = { hit: -14, bed: -25 };
const PEAK = -1.5;

async function get(url, out) {
  if (!fs.existsSync(out)) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await sh('curl', ['-sSfL', '--retry', '4', '--retry-all-errors', '-o', `${out}.part`, url]);
    fs.renameSync(`${out}.part`, out);
  }
  return out;
}
const clipFile = (clip) => get(`${EFFECTS_SOURCE.mirror}/resolve/${EFFECTS_SOURCE.rev}/clips/dev/${clip}.wav`, path.join(WORK, 'clips', `${clip}.wav`));
const libFile = (repo, file) => get(`${SOURCES[repo].url.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${SOURCES[repo].rev}/${file.split('/').map(encodeURIComponent).join('/')}`, path.join(WORK, 'lib', `${repo}-${path.basename(file).replace(/[^\w.-]/g, '_')}`));

/** One channel, taking the louder side when the two would cancel. */
function toMono(channels) {
  if (channels.length === 1) return channels;
  const e = (c) => { let s = 0; for (const v of c) s += v * v; return s; };
  const mono = dsp.monoOf(channels);
  const [l, r] = [e(channels[0]), e(channels[1])];
  return [e(mono) < Math.max(l, r) * 0.35 ? (l >= r ? channels[0] : channels[1]).slice() : mono];
}

/** Take out any constant offset and rumble below hearing. */
function highpass(channels, hz = 24) {
  const k = Math.exp((-2 * Math.PI * hz) / SR);
  for (const c of channels) { let x1 = c[0]; let y = 0; for (let i = 0; i < c.length; i++) { const x = c[i]; y = k * (y + x - x1); x1 = x; c[i] = y; } }
  return channels;
}

const scale = (channels, db) => { const g = dsp.dbToGain(db); for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= g; };

function trimHit(channels, max) {
  const env = dsp.envelope(dsp.monoOf(channels), 441, 220);
  let top = 0;
  for (const v of env) if (v > top) top = v;
  const quiet = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.08)];
  const floor = Math.max(top * dsp.dbToGain(-46), Math.min(quiet * 2.2, top * dsp.dbToGain(-26)));
  let a = 0; while (a < env.length && env[a] < floor) a++;
  let b = env.length - 1; while (b > a && env[b] < floor) b--;
  const start = Math.max(0, a * 220 - 420);
  const natural = Math.min(channels[0].length, b * 220 + 2600);
  const end = Math.min(natural, start + Math.round(max * SR));
  const out = dsp.cut(channels, start, end);
  const len = end - start;
  dsp.fadeIn(out, Math.min(180, len >> 3));
  dsp.fadeOut(out, natural > end ? Math.min(Math.round(len * 0.25), SR) : Math.min(2400, len >> 2));
  return out;
}

/** The steadiest stretch, with its end blended into its start. */
function seamless(channels, max) {
  const mono = dsp.monoOf(channels);
  const hop = 4410;
  const env = Array.from(dsp.envelope(mono, 17640, hop), (v) => dsp.gainToDb(v));
  const total = mono.length;
  const blend = Math.round(Math.min(1.6 * SR, total * 0.16));
  const want = Math.min(Math.round(Math.min(max, 18) * SR), total - blend - 2 * hop);
  let best = { s: 0, c: Infinity };
  for (let s = 0; s + want + blend < total; s += hop) {
    const part = env.slice(s / hop, Math.floor((s + want + blend) / hop));
    const mean = part.reduce((x, y) => x + y, 0) / part.length;
    const dev = Math.sqrt(part.reduce((x, y) => x + (y - mean) ** 2, 0) / part.length);
    const c = dev + Math.abs(part[0] - part[part.length - 1]) * 0.4;
    if (c < best.c) best = { s, c };
  }
  const out = channels.map((c) => {
    const y = c.slice(best.s + blend, best.s + blend + want);
    // Fade the run-in (just before the start) under the last stretch.
    for (let i = 0; i < blend; i++) {
      const t = (i + 0.5) / blend;
      const k = want - blend + i;
      y[k] = y[k] * Math.cos((t * Math.PI) / 2) + c[best.s + i] * Math.sin((t * Math.PI) / 2);
    }
    return y;
  });
  return { out, sway: best.c };
}

function level(channels, loop) {
  const lufs = dsp.loudness(channels, loop ? 3 : 0.3);
  const peak = dsp.gainToDb(dsp.peakOf(channels));
  scale(channels, Math.min((loop ? TARGET.bed : TARGET.hit) - lufs, (loop ? -4 : PEAK) - peak));
}

async function make(e) {
  let channels;
  if (e.clip) channels = toMono(await dsp.decode(await clipFile(e.clip)));
  else {
    channels = await dsp.decode(await libFile(e.repo, e.file));
    if (e.reverse) {
      // Backwards from the hit: the tail swells up and stops dead on the beat.
      const hit = Math.max(0, dsp.onset(dsp.monoOf(channels), -20) - 200);
      channels = dsp.cut(channels, hit, hit + Math.round(e.max * SR)).map((c) => c.reverse());
    }
    channels = dsp.collapse(channels);
  }
  highpass(channels);
  let sway = 0;
  if (e.loop) ({ out: channels, sway } = seamless(channels, e.max));
  else if (e.reverse) { dsp.fadeIn(channels, Math.round(channels[0].length * 0.35)); dsp.fadeOut(channels, 260); } else channels = trimHit(channels, e.max);
  level(channels, e.loop);
  const data = await dsp.encode(channels, e.loop ? 'v5' : 'v4');
  fs.writeFileSync(path.join(OUT, 'effects', `${e.id}.mp3`), data);
  const from = e.clip ? { clip: e.clip, by: e.by } : { from: e.repo };
  return { id: e.id, name: e.name, group: e.group, ...(e.loop ? { loop: 1 } : {}), n: channels[0].length, ...(channels.length > 1 ? { ch: 2 } : {}), tags: e.tags, peaks: dsp.peakString(channels, 48), rev: crypto.createHash('sha1').update(data).digest('hex').slice(0, 8), bytes: data.length, ...from, _: { lufs: dsp.loudness(channels, e.loop ? 3 : 0.3), peak: dsp.gainToDb(dsp.peakOf(channels)), sway } };
}

const all = [
  ...EFFECTS.map(([id, name, group, loop, max, tags, clip, by]) => ({ id, name, group, loop: !!loop, max, tags, clip, by })),
  ...TRANSITIONS.map(([id, name, max, tags, repo, file, reverse]) => ({ id, name, group: 'transitions', loop: false, max, tags, repo, file, reverse: !!reverse })),
];
fs.mkdirSync(path.join(OUT, 'effects'), { recursive: true });
const index = path.join(OUT, 'effects.json');
const old = fs.existsSync(index) ? JSON.parse(fs.readFileSync(index, 'utf8')).effects : [];
const made = new Map(old.map((x) => [x.id, x]));
const todo = all.filter((e) => !ONLY || ONLY.has(e.id));
const bad = [];
let i = 0;
await Promise.all(Array.from({ length: JOBS }, async () => {
  while (i < todo.length) {
    const e = todo[i++];
    try {
      const { _, ...row } = await make(e);
      made.set(e.id, row);
      console.log(`${e.id}\t${(row.n / SR).toFixed(2)}s\t${_.lufs.toFixed(1)} LUFS\t${_.peak.toFixed(1)} dB\t${_.sway ? `sway ${_.sway.toFixed(1)}` : ''}`);
    } catch (err) { bad.push(e.id); console.error(`FAILED ${e.id}: ${err.message}`); }
  }
}));
const rows = all.map((e) => made.get(e.id)).filter(Boolean);
fs.writeFileSync(index, `{"source":${JSON.stringify(EFFECTS_SOURCE)},"effects":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
console.log(`${rows.length} effects, ${(rows.reduce((s, r) => s + r.bytes, 0) / 1e6).toFixed(1)} MB`);
if (bad.length) { console.error(`Could not build: ${bad.join(', ')}`); process.exitCode = 1; }

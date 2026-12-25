// server/lib/studio-render.js
//
// Turn a Studio song into a WAV file on the server: the notes on its MIDI
// tracks, its track levels and pans, a little room, and an even loudness.
//
// It plays the Studio's own recordings (concord-frontend/public/sounds/banks)
// for the instruments in RECORDED below, the drum kits, and the song's own
// synth presets. It is not the browser's mixer: insert effects, automation and
// audio clips are left out, and `skipped` names any track it can't play.

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import ffmpegStatic from "ffmpeg-static";

const SR = 44100;
const BANKS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../concord-frontend/public/sounds/banks");
const MP3_LEAD = 1105;        // samples our decoder leaves in front of an MP3 without an encoder tag
const MAX_SECONDS = 360;
const NOTE_DB = -3, HIT_DB = 6;   // as in the Studio (lib/daw/sounds/voice.ts)
const SPLITS = { 2: [84], 3: [56, 104], 4: [44, 78, 108] };

/** One-bank instruments, played as the Studio plays them (lib/daw/sounds/recorded.ts). */
export const RECORDED = {
  "rec:grand-piano": { bank: "steinway", release: 0.28 },
  "rec:felt-piano": { bank: "steinway", strength: 0, attack: 0.006, release: 0.45, tone: 2100, gain: 3 },
  "rec:upright-piano": { bank: "upright", release: 0.25 },
  "rec:fm-piano": { bank: "fm-piano", release: 0.3 },
  "rec:chapel-organ": { bank: "organ-soft", attack: 0.03, release: 0.4 },
  "rec:vibraphone": { bank: "vibraphone", release: 0.6 },
  "rec:marimba": { bank: "marimba", ringsOut: true },
  "rec:harp": { bank: "harp", ringsOut: true },
  "rec:kalimba": { bank: "kalimba", ringsOut: true, tone: 12000 },
  "rec:archtop": { bank: "archtop-mic", release: 0.16 },
  "rec:jazz-guitar": { bank: "archtop-pickup", release: 0.16, tone: 2600, gain: 1 },
  "rec:cellos": { bank: "cellos", attack: 0.03, release: 0.35 },
  "rec:violas": { bank: "violas", attack: 0.03, release: 0.32 },
  "rec:solo-violin": { bank: "solo-violin", attack: 0.02, release: 0.22 },
  "rec:flute": { bank: "flute", attack: 0.015, release: 0.18, tone: 14000 },
  "rec:clarinet": { bank: "clarinet", attack: 0.012, release: 0.16 },
  "rec:muted-trumpet": { bank: "trumpet-muted", attack: 0.01, release: 0.16 },
  "rec:tenor-sax": { bank: "tenor-sax", attack: 0.01, release: 0.16 },
  "rec:upright-bass": { bank: "upright-bass", release: 0.12, gain: 4 },
  "rec:finger-bass": { bank: "jazz-bass", release: 0.09, gain: 5 },
  "rec:flat-bass": { bank: "black-bass", release: 0.08, tone: 1500, gain: 4 },
};

const db = (x) => 10 ** (x / 20);
const breathe = () => new Promise((r) => { setImmediate(r); }); // this is the server's one thread

async function openBank(id) {
  const data = await fs.readFile(path.join(BANKS, `${id}.bank`));
  if (data.toString("latin1", 0, 4) !== "CSB1") throw new Error(`not a sound bank: ${id}`);
  const len = data.readUInt32LE(4);
  return { ...JSON.parse(data.toString("utf8", 8, 8 + len)), data, base: 8 + len, sounds: new Map() };
}

function decode(bytes) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegStatic, ["-v", "error", "-protocol_whitelist", "pipe", "-i", "pipe:0", "-ac", "2", "-ar", String(SR), "-f", "f32le", "pipe:1"]);
    const out = [], stop = setTimeout(() => p.kill("SIGKILL"), 20_000);
    p.stdout.on("data", (c) => out.push(c));
    p.stderr.resume();
    p.stdin.on("error", () => { /* reported by close */ });
    p.on("error", (e) => { clearTimeout(stop); reject(e); });
    p.on("close", (code) => {
      clearTimeout(stop);
      const all = Buffer.concat(out);
      if (code !== 0 || all.length < 8) return reject(new Error("a recording could not be decoded"));
      return resolve(new Float32Array(new Uint8Array(all).buffer, 0, all.length >> 2));
    });
    p.stdin.end(bytes);
  });
}

async function sound(bank, zone) {
  if (!bank.sounds.has(zone)) {
    const bytes = bank.data.subarray(bank.base + zone.o, bank.base + zone.o + zone.b);
    const pcm = await decode(bytes);
    bank.sounds.set(zone, bytes.toString("latin1", 0, 4) === "fLaC" ? pcm : pcm.subarray(MP3_LEAD * 2));
  }
  return bank.sounds.get(zone);
}

/** The recording that answers a note: right strength, nearest pitch, takes in turn (lib/daw/sounds/pick.ts). */
function pick(zones, { velocity, turn, strength }) {
  const layers = 1 + Math.max(...zones.map((z) => z.v || 0));
  const want = Math.min(layers - 1, strength ?? (SPLITS[layers] || []).filter((s) => velocity > s).length);
  const here = zones.filter((z) => (z.v || 0) === want), list = here.length ? here : zones;
  return { list, take: (l) => l.find((z) => (z.t || 0) === turn % l.length) || l[0] };
}

/** Add a recording to the mix. `from` is where on the timeline, in samples. */
function play(out, pcm, { from, rate, gain, panL, panR, attack, holdFor, release, tone, loop }) {
  const frames = pcm.length >> 1, len = out.L.length;
  const a = Math.max(1, attack * SR), fall = Math.exp(-4 / (release * SR)), soft = tone ? 1 - Math.exp((-2 * Math.PI * tone) / SR) : 1;
  let pos = 0, env = 1, l1 = 0, r1 = 0;
  for (let i = 0; from + i < len; i++) {
    if (loop && pos >= loop.end) pos -= loop.end - loop.start;
    const k = Math.floor(pos), f = pos - k;
    if (k + 1 >= frames) break;
    if (i > holdFor) { env *= fall; if (env < 0.0005) break; }
    const g = gain * env * (i < a ? i / a : 1), at = k * 2;
    l1 += soft * (pcm[at] * (1 - f) + pcm[at + 2] * f - l1);
    r1 += soft * (pcm[at + 1] * (1 - f) + pcm[at + 3] * f - r1);
    out.L[from + i] += l1 * g * panL; out.R[from + i] += r1 * g * panR;
    pos += rate;
  }
}

function wave(shape, p) {
  if (shape === "sine") return Math.sin(2 * Math.PI * p);
  if (shape === "square") return p < 0.5 ? 0.7 : -0.7;
  if (shape === "triangle") return 1 - 4 * Math.abs(p - 0.5);
  return 2 * p - 1;
}

/** One note of a subtractive preset: oscillators, a two-pole low-pass, an envelope. */
function synth(out, preset, { from, pitch, gain, panL, panR, holdFor }) {
  const e = preset.ampEnvelope || {}, hz = 440 * 2 ** ((pitch - 69) / 12);
  const a = Math.max(0.002, e.attack ?? 0.01) * SR, d = Math.exp(-3 / (Math.max(0.01, e.decay ?? 0.2) * SR));
  const sus = e.sustain ?? 0.7, fall = Math.exp(-4 / (Math.max(0.02, e.release ?? 0.2) * SR));
  const soft = 1 - Math.exp((-2 * Math.PI * Math.min(16000, preset.filter?.frequency || 8000)) / SR);
  const oscs = (preset.oscillators || [{ shape: "sawtooth", level: 1 }]).map((o) => ({ shape: o.shape, level: o.level ?? 1, p: 0, step: (hz * 2 ** ((o.octave || 0) + (o.detune || 0) / 1200)) / SR }));
  let env = 1, rel = 1, x1 = 0, x2 = 0;
  for (let i = 0; from + i < out.L.length; i++) {
    if (i > a) env = sus + (env - sus) * d;
    if (i > holdFor) { rel *= fall; if (rel < 0.0005) break; }
    let x = 0;
    for (const o of oscs) { x += wave(o.shape, o.p) * o.level; o.p += o.step; if (o.p >= 1) o.p -= 1; }
    x1 += soft * (x - x1); x2 += soft * (x1 - x2);
    const y = x2 * gain * rel * (i < a ? i / a : env);
    out.L[from + i] += y * panL; out.R[from + i] += y * panR;
  }
}

/** A small room: parallel echoes into two smearing stages, different on each side. */
async function room(send, mix, amount) {
  for (const [ch, off] of [["L", 0], ["R", 23]]) {
    const x = send[ch], wet = new Float32Array(x.length);
    for (const n of [1557, 1617, 1491, 1422]) {
      const buf = new Float32Array(n + off); let k = 0, low = 0;
      for (let i = 0; i < x.length; i++) {
        const y = buf[k]; low += 0.6 * (y - low);
        buf[k] = x[i] + low * 0.82; if (++k === buf.length) k = 0;
        wet[i] += y * 0.25;
      }
      await breathe();
    }
    for (const n of [225, 556]) {
      const buf = new Float32Array(n + off); let k = 0;
      for (let i = 0; i < x.length; i++) { const y = buf[k], v = wet[i]; buf[k] = v + y * 0.5; wet[i] = y - v * 0.5; if (++k === buf.length) k = 0; }
    }
    for (let i = 0; i < x.length; i++) mix[ch][i] += wet[i] * amount;
    await breathe();
  }
}

/** Bring the loud parts to one level, then round off what is still too tall. */
function finish({ L, R }) {
  const win = SR >> 1, loud = [];
  for (let s = 0; s + win <= L.length; s += win) {
    let e = 0; for (let i = s; i < s + win; i++) e += L[i] * L[i] + R[i] * R[i];
    loud.push(e / (2 * win));
  }
  loud.sort((x, y) => y - x);
  const top = loud.slice(0, Math.max(1, loud.length >> 1)), rms = Math.sqrt(top.reduce((x, y) => x + y, 0) / top.length);
  if (!(rms > 1e-6)) return false;
  const g = db(-17) / rms, knee = 0.7, room_ = 0.94 - knee;
  for (const ch of [L, R]) {for (let i = 0; i < ch.length; i++) {
    const v = ch[i] * g, m = Math.abs(v);
    ch[i] = m <= knee ? v : Math.sign(v) * (knee + room_ * Math.tanh((m - knee) / room_));
  }}
  return true;
}

function toWav({ L, R }) {
  const b = Buffer.alloc(44 + L.length * 4);
  b.write("RIFF", 0); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(L.length * 4, 40);
  for (let i = 0; i < L.length; i++) { b.writeInt16LE(Math.round(L[i] * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * 32767), 46 + i * 4); }
  return b;
}

/**
 * @param {object} daw a Studio song as saved on a project
 * @returns {Promise<{ ok: true, wav: Buffer, durationSec: number, played: string[], skipped: string[] } | { ok: false, reason: string }>}
 */
export async function renderSong(daw) {
  const beat = 60 / (daw?.bpm > 0 ? daw.bpm : 120);
  const parts = (daw?.tracks || []).filter((t) => t.type === "midi" && !t.mute).map((t) => ({
    t, notes: (t.clips || []).filter((c) => c.type === "midi" && !c.muted).flatMap((c) => (c.midiNotes || []).map((n) => ({ ...n, at: (c.startBeat || 0) + n.startBeat }))),
  })).filter((p) => p.notes.length);
  const seconds = Math.max(0, ...parts.flatMap((p) => p.notes.map((n) => (n.at + n.lengthBeats) * beat)));
  if (!(seconds > 0)) return { ok: false, reason: "no_notes" };
  if (seconds > MAX_SECONDS) return { ok: false, reason: "too_long" };

  const size = Math.ceil((seconds + 3) * SR), stereo = () => ({ L: new Float32Array(size), R: new Float32Array(size) });
  const mix = stereo(), send = stereo(), played = [], skipped = [];
  for (const { t, notes } of parts) {
    const drums = String(t.instrumentId).startsWith("drums:kit-"), inst = RECORDED[t.instrumentId], preset = daw.synthPresets?.[t.instrumentId];
    if (!drums && !inst && !preset) { skipped.push(t.name); continue; }
    const bank = drums ? await openBank(t.instrumentId.slice(6)) : inst ? await openBank(inst.bank) : null;
    const out = stereo(), level = db(t.volume || 0), angle = ((Math.max(-1, Math.min(1, t.pan || 0)) + 1) * Math.PI) / 4;
    const panL = Math.SQRT2 * Math.cos(angle), panR = Math.SQRT2 * Math.sin(angle);
    for (const n of notes) {
      const at = { from: Math.max(0, Math.round(n.at * beat * SR)), holdFor: Math.max(0.02, n.lengthBeats * beat) * SR, panL, panR };
      const dyn = level * Math.min(1, (n.velocity ?? 100) / 127) ** 1.8, turn = Math.abs(Math.round(n.at * 4) + n.pitch);
      if (preset && !inst) { synth(out, preset, { ...at, pitch: n.pitch, gain: dyn * 0.22 }); }
      else {
        const piece = drums ? bank.pieces.findIndex((p) => p.gm.includes(n.pitch)) : -1;
        if (drums && piece < 0) continue;
        const { list, take } = pick(drums ? bank.zones.filter((z) => z.p === piece) : bank.zones, { velocity: n.velocity ?? 100, turn, strength: inst?.strength });
        const near = drums ? null : list.reduce((x, z) => (Math.abs(z.n - n.pitch) < Math.abs(x.n - n.pitch) ? z : x)).n;
        const zone = take(drums ? list : list.filter((z) => z.n === near)), pcm = await sound(bank, zone);
        play(out, pcm, {
          ...at, rate: drums ? 1 : 2 ** ((n.pitch - zone.n + (zone.c || 0) / 100) / 12), gain: dyn * db(zone.g + (inst?.gain || 0) + (drums ? HIT_DB : NOTE_DB)),
          attack: Math.max(0.0015, inst?.attack || 0), release: inst?.release || 0.2, tone: inst?.tone,
          ...(drums || inst.ringsOut ? { holdFor: Infinity } : {}),
          loop: zone.ls !== undefined && zone.le !== undefined ? { start: (zone.ls * SR) / bank.sr, end: (zone.le * SR) / bank.sr } : null,
        });
      }
      await breathe();
    }
    const wet = drums ? 0.25 : t.role === "bass" ? 0.05 : 1;
    for (const ch of ["L", "R"]) for (let i = 0; i < size; i++) { mix[ch][i] += out[ch][i]; send[ch][i] += out[ch][i] * wet; }
    played.push(t.name);
    await breathe();
  }
  if (!played.length) return { ok: false, reason: "nothing_it_can_play" };
  await room(send, mix, 0.16);
  if (!finish(mix)) return { ok: false, reason: "silent" };
  return { ok: true, wav: toWav(mix), durationSec: size / SR, played, skipped };
}

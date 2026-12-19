// server/tests/studio-stems.test.js
//
// Bring a finished song into the studio and split it into stems.
// The job manager is exercised with a stand-in splitter that writes real WAV
// files, so every path the studio relies on is checked: ownership, the honest
// no-splitter refusal, a missing source, the queue, the stems landing as new
// audio files in the same project folder, and failure reporting.
// Set CONCORD_STEMS_PYTHON to a Python with spleeter to also run the real
// splitter on a short synthetic clip.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStemService, resolveSeparator, spawnSeparator } from "../lib/studio-stems.js";
import { createAudioStore, readWavInfo } from "../lib/studio-audio-store.js";

function wav({ seconds = 1, rate = 48000, channels = 2, float = true } = {}) {
  const frames = Math.round(seconds * rate);
  const bps = float ? 4 : 2;
  const data = Buffer.alloc(frames * channels * bps);
  for (let i = 0; i < frames; i++) {
    const v = 0.25 * Math.sin((2 * Math.PI * 220 * i) / rate);
    for (let c = 0; c < channels; c++) {
      const o = (i * channels + c) * bps;
      if (float) data.writeFloatLE(v, o); else data.writeInt16LE(Math.round(v * 32767), o);
    }
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * bps, 28); h.writeUInt16LE(channels * bps, 32); h.writeUInt16LE(bps * 8, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const fakeSep = () => ({ python: "/fake/python", script: "/fake/separate.py", model: "spleeter:4stems-16kHz" });
function fakeRun(calls) {
  return async (_sep, { input, outDir }) => {
    calls.push(input);
    const info = readWavInfo(input);
    const stems = {};
    for (const s of ["vocals", "drums", "bass", "other"]) {
      const f = path.join(outDir, `${s}.wav`);
      fs.writeFileSync(f, wav({ seconds: info.duration, rate: info.sampleRate, channels: info.channels }));
      stems[s] = f;
    }
    return { ok: true, stems, seconds: 0.1 };
  };
}
async function settle(svc, userId, jobId) {
  for (let i = 0; i < 200; i++) {
    const r = svc.status({ userId, jobId });
    if (r.ok && (r.job.state === "done" || r.job.state === "failed")) return r.job;
    await new Promise((res) => setTimeout(res, 5));
  }
  throw new Error("job never finished");
}

let root;
let state;
let store;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "stems-"));
  store = createAudioStore(root);
  state = { projects: new Map([["u_dutch", new Map([["proj_song", { id: "proj_song" }]])]]), collab: new Map() };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function putSong(owner = "u_dutch", projectId = "proj_song", assetId = "aud_song", buf = wav({ seconds: 2 })) {
  const f = store.assetPath(owner, projectId, assetId);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, buf);
  return f;
}

describe("studio stem split", () => {
  it("refuses honestly when no splitter is installed", async () => {
    putSong();
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: () => null });
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "no_separator");
    assert.match(r.detail, /install\.sh|CONCORD_STEMS_PYTHON/);
    assert.equal((await svc.available()).ok, false);
  });

  it("splits the song into four new audio files in the same project", async () => {
    putSong(undefined, undefined, undefined, wav({ seconds: 2, rate: 44100, channels: 2 }));
    const calls = [];
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun(calls) });
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(r.ok, true);
    assert.ok(["queued", "running"].includes(r.job.state));
    const job = await settle(svc, "u_dutch", r.job.jobId);
    assert.equal(job.state, "done", job.detail);
    assert.deepEqual(job.stems.map((s) => s.stem), ["vocals", "drums", "bass", "other"]);
    assert.deepEqual(job.stems.map((s) => s.role), ["vocal", "drums", "bass", "other"]);
    for (const s of job.stems) {
      assert.match(s.assetId, /^[A-Za-z0-9_-]{1,96}$/);
      const f = store.assetPath("u_dutch", "proj_song", s.assetId);
      assert.ok(fs.existsSync(f), `${s.stem} stored where GET /audio serves it`);
      assert.equal(s.sampleRate, 44100);
      assert.equal(s.channels, 2);
      assert.ok(Math.abs(s.duration - 2) < 0.001);
    }
    assert.equal(calls[0], store.assetPath("u_dutch", "proj_song", "aud_song"), "splits the stored source");
    const left = fs.readdirSync(store.projectDir("u_dutch", "proj_song")).filter((n) => n.startsWith(".stems-"));
    assert.deepEqual(left, [], "temp folder cleaned up");
    // Asking again hands back the same finished job rather than splitting twice.
    const again = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(again.job.jobId, r.job.jobId);
    assert.equal(calls.length, 1);
  });

  it("counts the new stems against the storage quota once", async () => {
    const song = putSong(); // 2 s stereo float: four stems the same size
    const songBytes = fs.statSync(song).size;
    const fits = songBytes * 5 + 1000; // song + 4 stems, with a little room
    const ok = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]), quota: fits });
    const done = await settle(ok, "u_dutch", (await ok.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" })).job.jobId);
    assert.equal(done.state, "done", done.detail);
  });

  it("refuses a split that would go over the storage quota and leaves nothing behind", async () => {
    const song = putSong();
    const tight = fs.statSync(song).size * 3; // room for the song and two stems, not four
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]), quota: tight });
    const job = await settle(svc, "u_dutch", (await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" })).job.jobId);
    assert.equal(job.state, "failed");
    assert.equal(job.reason, "quota");
    assert.deepEqual(fs.readdirSync(store.projectDir("u_dutch", "proj_song")), ["aud_song.wav"]);
  });

  it("keeps other people out of the project and the job", async () => {
    putSong();
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]) });
    const stranger = await svc.start({ userId: "u_stranger", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(stranger.ok, false);
    assert.equal(stranger.reason, "not_found");
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(svc.status({ userId: "u_stranger", jobId: r.job.jobId }).ok, false);
    await settle(svc, "u_dutch", r.job.jobId);
  });

  it("lets a collaborator split into the host's project folder", async () => {
    putSong();
    state.collab.set("proj_song", { hostUserId: "u_dutch", collaborators: [{ userId: "u_joel" }] });
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]) });
    const r = await svc.start({ userId: "u_joel", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(r.ok, true);
    const job = await settle(svc, "u_joel", r.job.jobId);
    assert.equal(job.state, "done");
    assert.ok(fs.existsSync(store.assetPath("u_dutch", "proj_song", job.stems[0].assetId)));
  });

  it("says the song isn't on the server yet when the upload hasn't finished", async () => {
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]) });
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "source_missing");
  });

  it("rejects ids that could reach outside the audio folder", async () => {
    const svc = createStemService({ audioRoot: root, getState: () => state, separator: fakeSep, run: fakeRun([]) });
    assert.equal((await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "../../etc/passwd" })).reason, "bad_id");
  });

  it("reports a splitter failure instead of pretending", async () => {
    putSong();
    const svc = createStemService({
      audioRoot: root, getState: () => state, separator: fakeSep,
      run: async () => ({ ok: false, reason: "separation_error", detail: "out of memory" }),
    });
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    const job = await settle(svc, "u_dutch", r.job.jobId);
    assert.equal(job.state, "failed");
    assert.equal(job.reason, "separation_error");
    assert.equal(job.stems, undefined);
  });

  it("refuses output files the splitter wrote anywhere else", async () => {
    putSong();
    const elsewhere = path.join(root, "elsewhere.wav");
    fs.writeFileSync(elsewhere, wav());
    const svc = createStemService({
      audioRoot: root, getState: () => state, separator: fakeSep,
      run: async () => ({ ok: true, stems: { vocals: elsewhere, drums: elsewhere } }),
    });
    const r = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    const job = await settle(svc, "u_dutch", r.job.jobId);
    assert.equal(job.state, "failed");
    assert.ok(fs.existsSync(elsewhere));
  });

  it("runs one split at a time, in order", async () => {
    state.projects.get("u_dutch").set("proj_two", { id: "proj_two" });
    putSong(); putSong("u_dutch", "proj_two", "aud_two");
    const order = [];
    let release;
    const gate = new Promise((res) => { release = res; });
    const inner = fakeRun(order);
    const svc = createStemService({
      audioRoot: root, getState: () => state, separator: fakeSep,
      run: async (sep, a) => { if (!order.length) await gate; return inner(sep, a); },
    });
    const a = await svc.start({ userId: "u_dutch", projectId: "proj_song", assetId: "aud_song" });
    const b = await svc.start({ userId: "u_dutch", projectId: "proj_two", assetId: "aud_two" });
    await new Promise((res) => setTimeout(res, 10));
    assert.equal(svc.status({ userId: "u_dutch", jobId: a.job.jobId }).job.state, "running");
    const queued = svc.status({ userId: "u_dutch", jobId: b.job.jobId }).job;
    assert.equal(queued.state, "queued");
    assert.equal(queued.queuePosition, 1);
    release();
    assert.equal((await settle(svc, "u_dutch", b.job.jobId)).state, "done");
    assert.match(order[0], /proj_song/);
    assert.match(order[1], /proj_two/);
  });
});

describe("studio stem split with the real splitter", { skip: !process.env.CONCORD_STEMS_PYTHON && "set CONCORD_STEMS_PYTHON to run Spleeter" }, () => {
  it("returns four stems with the source's rate, channels and exact length", async () => {
    const sep = await resolveSeparator();
    assert.ok(sep, "CONCORD_STEMS_PYTHON is set but the splitter wasn't found");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stems-real-"));
    try {
      const input = path.join(dir, "in.wav");
      fs.writeFileSync(input, wav({ seconds: 3, rate: 48000, channels: 1, float: false }));
      const r = await spawnSeparator(sep, { input, outDir: path.join(dir, "out"), timeoutMs: 300_000 });
      assert.equal(r.ok, true, JSON.stringify(r));
      for (const s of ["vocals", "drums", "bass", "other"]) {
        const info = readWavInfo(r.stems[s]);
        assert.equal(info.sampleRate, 48000);
        assert.equal(info.channels, 1);
        assert.equal(info.frames, 3 * 48000);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

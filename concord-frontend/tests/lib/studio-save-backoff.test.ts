/**
 * Studio "Server busy" / "Concord did not respond" fix. Autosaves go out as
 * background requests; a busy or unreachable server makes the saver keep the
 * work on this device, show "Server busy", and back off instead of retrying
 * on every edit. Stock sounds are rebuilt from their id, so they never upload.
 */
import { describe, it, expect, vi } from 'vitest';
import { createProject, createTrack, createAudioClip, assetMeta, snapshotHash } from '@/lib/daw/project';
import {
  Autosaver, isTransientSaveError, saveBackoffMs, isRebuildableStock, loadProject, resolveAudio,
  SAVE_BACKOFF_BASE_MS, SAVE_BACKOFF_MAX_MS, type StudioTransport, type LocalStore, type ProjectRecord, type SaveStatus,
} from '@/lib/daw/persistence';
import { putChunkWithRetry, StudioCallError } from '@/lib/daw/studio-api';
import { renderStockSound, STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import type { DAWProject } from '@/lib/daw/types';

const busy = () => new StudioCallError('service_overloaded', 503);

function memLocal(): LocalStore & { journal: Map<string, unknown>; audio: Map<string, { sampleRate: number; channelData: Float32Array[] }> } {
  const audio = new Map<string, { sampleRate: number; channelData: Float32Array[] }>();
  const journal = new Map<string, unknown>();
  return {
    audio, journal,
    async putAudio(a) { audio.set(a.id, { sampleRate: a.sampleRate, channelData: a.channelData }); },
    async getAudio(id) { return audio.get(id); },
    async putJournal(e) { journal.set(e.key, JSON.parse(JSON.stringify(e))); },
    async getJournal(k) { return journal.get(k) as never; },
    async deleteJournal(k) { journal.delete(k); },
  };
}

function transport(over: Partial<StudioTransport> = {}): StudioTransport & { saves: Array<{ background?: boolean } | undefined>; uploads: string[] } {
  const saves: Array<{ background?: boolean } | undefined> = [];
  const uploads: string[] = [];
  let rev = 1;
  const rec = (p: DAWProject): ProjectRecord => ({ id: p.id.startsWith('local_') ? 'proj_1' : p.id, name: p.title, updatedAt: new Date().toISOString(), rev: ++rev });
  return {
    saves, uploads,
    async create(p, o) { saves.push(o); return rec(p); },
    async save(p, _b, o) { saves.push(o); return rec(p); },
    async get() { return null; },
    async list() { return []; },
    async delete() {},
    async versions() { return []; },
    async snapshot() { return null; },
    async restore() { return null; },
    async uploadAudio(_pid, aid) { uploads.push(aid); },
    async downloadAudio() { return null; },
    ...over,
  };
}

function savedProject(): DAWProject {
  return { ...createProject('Busy'), id: 'proj_1' };
}

describe('which failures mean "try later"', () => {
  it('busy, timed out, rate limited and dropped requests are transient', () => {
    for (const s of [0, 408, 429, 502, 503, 504]) expect(isTransientSaveError(new StudioCallError('x', s))).toBe(true);
    expect(isTransientSaveError(new Error('Network Error'))).toBe(true);
    expect(isTransientSaveError(new Error('Request timed out'))).toBe(true);
    expect(isTransientSaveError(new Error('service_overloaded'))).toBe(true);
  });
  it('a refusal is not', () => {
    expect(isTransientSaveError(new StudioCallError('Tempo must be a number from 30 to 300.', 400))).toBe(false);
    expect(isTransientSaveError(new Error('not found'))).toBe(false);
  });
  it('the wait doubles up to a minute and honours a longer Retry-After', () => {
    expect(saveBackoffMs(1)).toBe(SAVE_BACKOFF_BASE_MS);
    expect(saveBackoffMs(2)).toBe(SAVE_BACKOFF_BASE_MS * 2);
    expect(saveBackoffMs(3)).toBe(SAVE_BACKOFF_BASE_MS * 4);
    expect(saveBackoffMs(20)).toBe(SAVE_BACKOFF_MAX_MS);
    expect(saveBackoffMs(1, 30)).toBe(30000);
    expect(saveBackoffMs(1, 600)).toBe(SAVE_BACKOFF_MAX_MS);
  });
});

describe('Autosaver against a busy server', () => {
  it('automatic saves go out as background requests; a save the person asks for does not', async () => {
    const t = transport();
    const saver = new Autosaver({ transport: t, local: memLocal(), debounceMs: 100000, intervalMs: 100000 });
    const p = savedProject();
    saver.prime(p, 1);
    saver.update({ ...p, bpm: 99 });
    await saver.flush();
    saver.update({ ...p, bpm: 100 });
    await saver.flush({ user: true });
    expect(t.saves).toEqual([{ background: true }, undefined]);
    saver.dispose();
  });

  it('keeps the work on this device, says the server is busy, and waits before the next try', async () => {
    let clock = 1_000_000;
    let fail = true;
    const save = vi.fn(async (p: DAWProject) => { if (fail) throw busy(); return { id: p.id, name: p.title, updatedAt: '', rev: 5 }; });
    const local = memLocal();
    const statuses: SaveStatus[] = [];
    const saver = new Autosaver({ transport: transport({ save }), local, debounceMs: 100000, intervalMs: 100000, now: () => clock, onStatus: (s) => statuses.push(s) });
    const p = savedProject();
    saver.prime(p, 1);
    const edited = { ...p, bpm: 140 };
    saver.update(edited);
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.currentStatus).toBe('waiting');
    expect(saver.nextRetryAt).toBe(clock + SAVE_BACKOFF_BASE_MS);
    // The edit is in the crash journal, so nothing is lost while we wait.
    const j = local.journal.get('project:proj_1') as { hash: string };
    expect(j.hash).toBe(snapshotHash(edited));

    // More edits and timer ticks inside the wait do not hit the server again.
    saver.update({ ...edited, bpm: 141 });
    expect(saver.currentStatus).toBe('waiting');
    await saver.flush();
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);

    // A second failure doubles the wait.
    clock += SAVE_BACKOFF_BASE_MS;
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(saver.nextRetryAt).toBe(clock + SAVE_BACKOFF_BASE_MS * 2);

    // The server recovers: the next try saves the newest state and the backoff clears.
    fail = false;
    clock += SAVE_BACKOFF_BASE_MS * 2;
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(3);
    expect(save.mock.calls[2][0].bpm).toBe(141);
    expect(saver.currentStatus).toBe('saved');
    expect(saver.nextRetryAt).toBe(0);
    expect(statuses).toContain('waiting');
    saver.dispose();
  });

  it('Save now goes out at once, even while waiting', async () => {
    let fail = true;
    const save = vi.fn(async (p: DAWProject) => { if (fail) throw busy(); return { id: p.id, name: p.title, updatedAt: '', rev: 2 }; });
    const saver = new Autosaver({ transport: transport({ save }), local: memLocal(), debounceMs: 100000, intervalMs: 100000, now: () => 0 });
    const p = savedProject();
    saver.prime(p, 1);
    saver.update({ ...p, bpm: 90 });
    await saver.flush();
    expect(saver.currentStatus).toBe('waiting');
    fail = false;
    await saver.flush({ user: true });
    expect(save).toHaveBeenCalledTimes(2);
    expect(saver.currentStatus).toBe('saved');
    saver.dispose();
  });

  it('a refused save is an error, not a wait', async () => {
    const save = vi.fn(async () => { throw new StudioCallError('Tempo must be a number from 30 to 300.', 400); });
    const saver = new Autosaver({ transport: transport({ save }), local: memLocal(), debounceMs: 100000, intervalMs: 100000 });
    const p = savedProject();
    saver.prime(p, 1);
    saver.update({ ...p, bpm: 91 });
    await saver.flush();
    expect(saver.currentStatus).toBe('error');
    expect(saver.nextRetryAt).toBe(0);
    saver.dispose();
  });

  it('a busy server stops the upload pass instead of pushing the next file into it', async () => {
    const tried: string[] = [];
    const uploadAudio = vi.fn(async (_pid: string, aid: string) => { tried.push(aid); throw busy(); });
    const local = memLocal();
    const ch = [new Float32Array(480).fill(0.1)];
    await local.putAudio({ id: 'a1', projectId: 'proj_1', name: 'A', sampleRate: 48000, channelData: ch, createdAt: 0 });
    await local.putAudio({ id: 'a2', projectId: 'proj_1', name: 'B', sampleRate: 48000, channelData: ch, createdAt: 0 });
    const saver = new Autosaver({ transport: transport({ uploadAudio }), local, debounceMs: 100000, intervalMs: 100000, now: () => 0 });
    const p = { ...savedProject(), audioAssets: { a1: assetMeta('a1', 'A', ch, 48000), a2: assetMeta('a2', 'B', ch, 48000) } };
    saver.prime(savedProject(), 1);
    saver.update(p);
    await saver.flush();
    await saver.idle();
    expect(tried).toEqual(['a1']);
    expect(saver.nextRetryAt).toBeGreaterThan(0);
    // Uploads are background requests too.
    expect(uploadAudio.mock.calls[0][4]).toEqual({ background: true });
    saver.dispose();
  });
});

describe('stock sounds never upload', () => {
  it('skips stock assets and rebuilds them on another device', async () => {
    const id = STOCK_SOUNDS[0].id;
    const r = renderStockSound(id, 48000)!;
    const local = memLocal();
    await local.putAudio({ id: 'stk', projectId: 'proj_1', name: 'Kick', sampleRate: 48000, channelData: r.channels, createdAt: 0 });
    const meta = { ...assetMeta('stk', 'Kick', r.channels, 48000), stockId: id };
    expect(isRebuildableStock(meta)).toBe(true);
    expect(isRebuildableStock({ ...meta, stockId: 'no_such_sound' })).toBe(false);

    const t = transport();
    const saver = new Autosaver({ transport: t, local, debounceMs: 100000, intervalMs: 100000 });
    const track = createTrack('audio', 0, { name: 'Drums' });
    const p: DAWProject = { ...savedProject(), tracks: [{ ...track, clips: [createAudioClip(track, 0, 1, 'stk', 'Kick')] }], audioAssets: { stk: meta } };
    saver.prime(savedProject(), 1);
    saver.update(p);
    await saver.flush();
    await saver.idle();
    expect(t.uploads).toEqual([]);

    // A fresh device with nothing cached and nothing on the server still gets the sound.
    const other = memLocal();
    const { audio, missing } = await resolveAudio(p, t, other);
    expect(missing).toEqual([]);
    const got = audio.get('stk')!;
    expect(got.sampleRate).toBe(48000);
    expect(Array.from(got.channels[0].subarray(0, 64))).toEqual(Array.from(r.channels[0].subarray(0, 64)));
    // A copy, so a later edit can't change the shared render cache.
    expect(got.channels[0]).not.toBe(r.channels[0]);
    expect(other.audio.has('stk')).toBe(true);
    saver.dispose();
  });
});

describe('upload chunk retry', () => {
  it('retries a busy or dropped chunk with a growing pause', async () => {
    const waits: number[] = [];
    let n = 0;
    await putChunkWithRetry(async () => { n++; if (n < 3) throw Object.assign(new Error('busy'), { statusCode: n === 1 ? 503 : 0 }); }, { wait: async (ms) => { waits.push(ms); } });
    expect(n).toBe(3);
    expect(waits).toEqual([2000, 4000]);
  });
  it('gives up after its tries, as a busy error the saver backs off on', async () => {
    const err = await putChunkWithRetry(async () => { throw Object.assign(new Error('busy'), { statusCode: 503 }); }, { wait: async () => {} }).catch((e) => e);
    expect(err).toBeInstanceOf(StudioCallError);
    expect(err.status).toBe(503);
    expect(isTransientSaveError(err)).toBe(true);
  });
  it('does not retry a refusal', async () => {
    let n = 0;
    const err = await putChunkWithRetry(async () => { n++; throw Object.assign(new Error('expected a WAV file'), { statusCode: 415 }); }, { wait: async () => {} }).catch((e) => e);
    expect(n).toBe(1);
    expect(isTransientSaveError(err)).toBe(false);
  });
});

describe('a visitor without an account', () => {
  it('keeps the work on this device, sends nothing, and opens again after signing up', async () => {
    const local = memLocal();
    const t = transport();
    let signedOut = true;
    const said: SaveStatus[] = [];
    const saver = new Autosaver({ transport: t, local, signedOut: () => signedOut, onStatus: (s) => said.push(s) });
    const p = { ...createProject('First song'), id: 'local_1' };
    saver.prime(p, 0);
    saver.update({ ...p, bpm: 101 });
    await saver.flush({ user: true });
    expect(t.saves).toHaveLength(0);
    expect(said.at(-1)).toBe('device');

    const get = vi.spyOn(t, 'get');
    const back = await loadProject('local_1', t, local);
    expect(back!.project.bpm).toBe(101);
    expect(get).not.toHaveBeenCalled(); // the server never had it

    signedOut = false;
    await saver.flush();
    expect(t.saves).toHaveLength(1);
    expect(said.at(-1)).toBe('saved');
    saver.dispose();
  });
});

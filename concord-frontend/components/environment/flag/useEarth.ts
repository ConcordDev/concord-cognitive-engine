'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { kitOf, nameOf, pointOf, type Now, type Place, type PlaceData, type Point, type Units, type Visit, type VisitData } from './data';

export interface Stake extends Point { id: string; name: string; band: string; tied: boolean }

export async function ask<T>(domain: string, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun<T>({ domain, name, input, inlineError: true });
  const data = r.data as { ok?: boolean; error?: string | null; result?: T } | undefined;
  const inner = data?.result as { ok?: boolean; error?: string } | undefined;
  if (!data?.ok || inner?.ok === false) throw new Error(plain(data?.error || inner?.error));
  return data.result as T;
}
/** Server messages about hosts and sockets mean one thing to a person: the source did not answer. */
export const plain = (e?: string | null) => (!e || /unreachable|upstream|private IP|hostname|fetch failed|ECONN|ENOTFOUND|timed? ?out|HTTP \d/i.test(e) ? 'That source did not answer. Try again in a minute.' : e);

/** Shows what has answered, and asks again while a slow source is still being read on the server: five times at most. */
export async function readNow(at: { latitude: number; longitude: number }, live: () => boolean, show: (r: Now) => void) {
  for (let i = 0; i < 5; i++) {
    const r = await ask<Now>('environment', 'place-now', at);
    if (!live()) return;
    show(r);
    if (!Object.values(r.cards).some((c) => !c.ok && c.reason === 'still_reading')) return;
    await new Promise((done) => { setTimeout(done, 2000); });
    if (!live()) return;
  }
}

/** A visit written where there was no signal. It stays on this device until the server has it. */
export interface Waiting { key: string; title: string; data: VisitData }
const OUTBOX = 'earth-waiting-visits', CHOSEN = 'earth-flagline-place', UNITS = 'earth-units';
const read = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback; } catch { return fallback; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
// The data layer parks a save made offline without a word, so ask first and keep the visit ourselves.
const offline = () => navigator.onLine === false;
const noSignal = (e: unknown) => !(e as { response?: unknown })?.response;

export function useEarth() {
  const placesQ = useLensData<PlaceData>('environment', 'Site', { noSeed: true });
  const visitsQ = useLensData<VisitData>('environment', 'EnvironmentalSample', { noSeed: true });
  const places = placesQ.items as Place[];
  const visits = useMemo(() => (visitsQ.items as Visit[]).filter((v) => v.data?.kind === 'field-visit').sort((a, b) => `${b.data.date}${b.createdAt}`.localeCompare(`${a.data.date}${a.createdAt}`)), [visitsQ.items]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [units, setUnitsState] = useState<Units>('metric');
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [now, setNow] = useState<{ id: string; at: string; r: Now | null; error?: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [tied, setTied] = useState<string | null>(null); // the place whose tape was just knotted
  const sending = useRef(false);

  useEffect(() => {
    try { setChosenId(localStorage.getItem(CHOSEN)); } catch { /* private window */ }
    setUnitsState(read<Units | null>(UNITS, null) ?? (navigator.language === 'en-US' ? 'us' : 'metric'));
    setWaiting(read<Waiting[]>(OUTBOX, []));
  }, []);
  const chosen = places.find((p) => p.id === chosenId) ?? null;
  const choose = useCallback((id: string | null) => { setChosenId(id); try { if (id) localStorage.setItem(CHOSEN, id); else localStorage.removeItem(CHOSEN); } catch { /* private window */ } }, []);
  const setUnits = (u: Units) => { setUnitsState(u); write(UNITS, u); };

  // Readings belong to a spot. Move or change the place and the old ones go.
  const point = pointOf(chosen), spot = chosen && point ? `${chosen.id}@${point.lat},${point.lon}` : null;
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    if (!spot) { setAsking(false); return; }
    const [id, at] = spot.split('@'), [latitude, longitude] = at.split(',').map(Number);
    setAsking(true);
    try { await readNow({ latitude, longitude }, () => turn === asked.current, (r) => setNow({ id, at: spot, r })); }
    catch (e) { if (turn === asked.current) setNow({ id, at: spot, r: null, error: plain((e as Error).message) }); }
    finally { if (turn === asked.current) setAsking(false); }
  }, [spot]);
  useEffect(() => { const turns = asked; void refresh(); return () => { turns.current++; }; }, [refresh]);

  const keep = useCallback((next: Waiting[]) => { setWaiting(next); return write(OUTBOX, next); }, []);
  const { create: createVisit, refetch } = visitsQ;
  const ids = places.map((p) => p.id).join(' ');
  /** Sends what is waiting. The key says whether an earlier try did arrive, so nothing is saved twice. */
  const send = useCallback(async () => {
    const mine = new Set(ids.split(' ')); // on a shared device, someone else's visits wait for them
    const queue = read<Waiting[]>(OUTBOX, []).filter((w) => mine.has(w.data.placeId));
    if (!queue.length || sending.current || offline()) return;
    sending.current = true;
    try {
      const have = new Set(((await refetch({ throwOnError: true })).data?.artifacts ?? []).map((v) => (v.data as VisitData)?.clientKey));
      let left = read<Waiting[]>(OUTBOX, []);
      for (const w of queue) {
        if (!have.has(w.key)) await createVisit({ title: w.title, data: { ...w.data, clientKey: w.key } });
        left = left.filter((x) => x.key !== w.key); keep(left); setTied(w.data.placeId);
      }
    } catch { /* still waiting; the strip stays untied */ } finally { sending.current = false; }
  }, [createVisit, ids, keep, refetch]);
  useEffect(() => { void send(); window.addEventListener('online', send); return () => window.removeEventListener('online', send); }, [send]);

  const saveVisit = async (place: Place, v: Omit<VisitData, 'placeId' | 'placeName' | 'kind'>): Promise<'saved' | 'waiting'> => {
    const key = crypto.randomUUID(), title = `${nameOf(place)}, ${v.date}`;
    const data: VisitData = { ...v, kind: 'field-visit', placeId: place.id, placeName: nameOf(place), clientKey: key };
    try { if (offline()) throw new Error('offline'); await createVisit({ title, data }); setTied(place.id); return 'saved'; } catch (e) {
      if (!noSignal(e)) throw new Error('The server would not take that visit. Nothing was saved; your words are still here.');
      if (!keep([...read<Waiting[]>(OUTBOX, []), { key, title, data }])) throw new Error('No connection, and this browser will not hold a copy. Keep this page open and try again.');
      return 'waiting';
    }
  };
  const savePlace = async (d: PlaceData, id?: string) => {
    if (offline()) throw new Error('No connection, so nothing was saved. Keep this page open and try again.');
    if (id) { const old = places.find((p) => p.id === id); await placesQ.update(id, { title: d.name, data: { ...old?.data, ...d } }); return id; }
    const r = await placesQ.create({ title: d.name, data: d }) as { artifact?: { id?: string }; id?: string };
    const made = r?.artifact?.id ?? r?.id;
    if (!made) throw new Error('The server did not confirm that place.');
    choose(made);
    return made;
  };
  const stakes = useMemo<Stake[]>(() => places.flatMap((p) => { const at = pointOf(p); return at ? [{ ...at, id: p.id, name: nameOf(p), band: kitOf(p.data.kit).band, tied: visits.some((v) => v.data.placeId === p.id) }] : []; }), [places, visits]);
  return {
    stakes, places, visits, chosen, choose, units, setUnits, send,
    waiting: waiting.filter((w) => places.some((p) => p.id === w.data.placeId)), tied, asking, refresh,
    now: now && now.at === spot ? now : null,
    loading: placesQ.isLoading || visitsQ.isLoading, failed: placesQ.isError || visitsQ.isError, reload: () => { void placesQ.refetch(); void visitsQ.refetch(); },
    savePlace, removePlace: placesQ.remove, saveVisit, updateVisit: (v: Visit, d: Partial<VisitData>) => visitsQ.update(v.id, { data: { ...v.data, ...d } }), removeVisit: visitsQ.remove,
    dropWaiting: (key: string) => { keep(waiting.filter((w) => w.key !== key)); },
  };
}
export type Earth = ReturnType<typeof useEarth>;

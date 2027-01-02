'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { BLANK, EXAMPLE_SI, convertFields, fieldFor, toRequest, type Fields, type Result, type Sheet } from './sheet';
import type { System } from './units';

export interface Shape { id: string; height: number; flangeWidth: number; flangeThickness: number; webThickness: number; lbPerFt: number }
export interface Material { id: string; label: string; category: string; yield: number }
export interface Lightest { pick: { id: string; eta: number; kgPerM: number; governing: string } | null; lighter?: { id: string; eta: number; governing: string }[]; reason?: string }
type Saved = { sheets: Sheet[]; system: System };

const KEY = 'calcpad.sheets';
const MAX = 20;
const newId = () => `s${Date.now().toString(36)}${Math.floor(performance.now() % 1000)}`;

/** One place for every call the pad makes. A refusal keeps the server's words and the field it is about. */
export async function ask<T>(domain: string, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun<T>({ domain, name, input, inlineError: true });
  const data = r.data as { ok?: boolean; error?: string | null; message?: string; result?: T; field?: string } | undefined;
  const inner = data?.result as { ok?: boolean; error?: string; message?: string; field?: string } | undefined;
  if (!data?.ok || inner?.ok === false) throw Object.assign(new Error(data?.message || inner?.message || data?.error || inner?.error || 'The server did not answer. Try again.'), { field: data?.field ?? inner?.field });
  return data.result as T;
}

export function usePad() {
  const [sheets, setSheets] = useState<Sheet[]>(() => [{ id: 'first', f: BLANK }]);
  const [active, setActive] = useState('first');
  const [system, setSystem] = useState<System>('si');
  const [results, setResults] = useState<Record<string, { key: string; at: string; r: Result }>>({});
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [shapes, setShapes] = useState<Shape[] | null>(null);
  const [busy, setBusy] = useState<'check' | 'find' | null>(null);
  const [problem, setProblem] = useState<{ sheet: string; field: keyof Fields | null; text: string } | null>(null);
  const [found, setFound] = useState<{ sheet: string; r: Lightest } | null>(null);
  const [saveState, setSaveState] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'off'>('loading');
  const touched = useRef(false);
  /** The saved sheet that opened on this pad, named once so its values never surprise anyone. */
  const [opened, setOpened] = useState<{ name: string; count: number } | null>(null);

  const sheet = sheets.find((s) => s.id === active) ?? sheets[0];
  const f = sheet.f;
  const request = useMemo(() => toRequest(f, system), [f, system]);
  const key = useMemo(() => { const { name: _name, ...rest } = request; return JSON.stringify(rest, (_k, v) => (typeof v === 'number' ? Number(v.toPrecision(4)) : v)); }, [request]);
  const last = results[sheet.id];

  const loadTables = useCallback(async () => {
    const [m, s] = await Promise.allSettled([ask<{ materials: Material[] }>('engineering', 'materialLibrary'), ask<{ shapes: Shape[] }>('engineering', 'padShapes')]);
    setMaterials(m.status === 'fulfilled' ? (m.value?.materials ?? []) : []);
    setShapes(s.status === 'fulfilled' ? (s.value?.shapes ?? []) : []);
  }, []);
  useEffect(() => {
    void loadTables();
    ask<{ state: Saved | null }>('engineering', 'workspace-get', { key: KEY }).then((r) => {
      const kept = r?.state?.sheets?.filter((s) => s?.id && s.f).map((s) => ({ id: s.id, f: { ...BLANK, ...s.f } }));
      if (kept?.length && !touched.current) {
        setSheets(kept); setActive(kept[0].id); setSystem(r.state?.system === 'us' ? 'us' : 'si');
        setOpened({ name: kept[0].f.name || 'Untitled sheet', count: kept.length });
      }
      setSaveState('idle');
    }).catch(() => setSaveState('off'));
  }, [loadTables]);

  const save = useCallback(async () => {
    setSaveState('saving');
    try { await ask('engineering', 'workspace-save', { key: KEY, state: { sheets, system } }); touched.current = false; setSaveState('saved'); } catch { setSaveState('off'); }
  }, [sheets, system]);
  useEffect(() => {
    if (!touched.current || saveState === 'loading') return;
    const t = setTimeout(() => void save(), 900);
    return () => clearTimeout(t);
    // saveState is read only to hold off until the first load is in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save]);

  const edit = (patch: Partial<Fields>) => {
    touched.current = true;
    setSheets((all) => all.map((s) => (s.id === sheet.id ? { ...s, f: { ...s.f, ...patch } } : s)));
    setProblem(null);
    if (!('name' in patch || 'project' in patch || 'by' in patch)) setFound(null);
  };
  const changeSystem = (next: System) => {
    if (next === system) return;
    touched.current = true;
    setSheets((all) => all.map((s) => ({ ...s, f: convertFields(s.f, system, next) })));
    setSystem(next);
  };
  const add = (from?: Fields) => {
    if (sheets.length >= MAX) { setProblem({ sheet: sheet.id, field: null, text: `This pad holds ${MAX} sheets. Remove one first.` }); return; }
    touched.current = true;
    const id = newId();
    setSheets((all) => [...all, { id, f: from ? { ...from, name: from.name ? `${from.name} (copy)` : '' } : BLANK }]);
    setActive(id);
  };
  const remove = (id: string) => {
    touched.current = true;
    const left = sheets.filter((s) => s.id !== id);
    const next = left.length ? left : [{ id: newId(), f: BLANK }];
    setSheets(next);
    if (id === active) setActive(next[0].id);
  };
  const example = () => edit(convertFields(EXAMPLE_SI, 'si', system));
  const fail = (e: unknown) => { const err = e as Error & { field?: string }; setProblem({ sheet: sheet.id, field: fieldFor(err.field), text: err.message.replace(/^(Give the .*) \([^)]*\)\.$/, '$1.') }); /* the box shows its own unit */ };

  const check = async () => {
    setBusy('check'); setProblem(null);
    try {
      const r = await ask<Result>('engineering', 'padCheck', request);
      setResults((all) => ({ ...all, [sheet.id]: { key, at: new Date().toISOString(), r } }));
      return true;
    } catch (e) { fail(e); return false; } finally { setBusy(null); }
  };
  const find = async () => {
    setBusy('find'); setProblem(null); setFound(null);
    try { setFound({ sheet: sheet.id, r: await ask<Lightest>('engineering', 'padLightest', request) }); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  return {
    sheets, sheet, f, system, materials, shapes, busy, saveState, opened, dismissOpened: () => setOpened(null),
    /** Inputs wait until the saved pad has opened, so typing never mixes with it. */
    loading: saveState === 'loading', last, stale: !!last && last.key !== key,
    problem: problem?.sheet === sheet.id ? problem : null, found: found?.sheet === sheet.id ? found.r : null,
    setActive, edit, changeSystem, add, remove, example, check, find, save, loadTables,
  };
}
export type Pad = ReturnType<typeof usePad>;

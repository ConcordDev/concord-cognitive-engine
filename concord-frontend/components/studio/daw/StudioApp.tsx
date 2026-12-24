'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { DAWProject } from '@/lib/daw/types';
import { buildTemplate } from '@/lib/daw/templates';
import { loadProject, resolveAudio } from '@/lib/daw/persistence';
import { studioTransport, browserLocalStore } from '@/lib/daw/studio-api';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { showToast } from '@/components/common/Toasts';
import { Opener } from './Opener';
import { StudioEditor, LAST_PROJECT_KEY } from './Editor';

type Open = { project: DAWProject; rev: number; key: number; breakdown?: File; showBreakdown?: string } | null;

export function StudioApp() {
  const [open, setOpen] = useState<Open>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  const openProject = useCallback(async (id: string): Promise<boolean> => {
    setOpening(id);
    try {
      const loaded = await loadProject(id, studioTransport, browserLocalStore);
      if (!loaded) { showToast('error', 'That project could not be found.'); return false; }
      const { audio, missing } = await resolveAudio(loaded.project, studioTransport, browserLocalStore);
      const engine = getStudioEngine();
      audio.forEach((a, aid) => engine.setAudio(aid, a));
      if (loaded.recovered) showToast('info', 'Recovered unsaved changes from this device.');
      if (missing.length) showToast('warning', `${missing.length} recording${missing.length > 1 ? 's' : ''} could not be loaded yet (still uploading from another device?).`);
      setOpen({ project: loaded.project, rev: loaded.rev, key: Date.now() });
      return true;
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Could not open the project');
      return false;
    } finally {
      setOpening(null);
    }
  }, []);

  // Reload / crash recovery: reopen the project named in the URL (or the last one this session).
  // Runs once per page load, even under a dev double-mount: a second run would reopen the project and repeat its toasts.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const id = new URLSearchParams(window.location.search).get('project');
    if (!id) { setBooting(false); return; }
    void openProject(id).finally(() => setBooting(false));
  }, [openProject]);

  const back = useCallback(() => {
    setOpen(null);
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('project');
      window.history.replaceState(window.history.state, '', u.toString());
      localStorage.removeItem(LAST_PROJECT_KEY);
    } catch { /* noop */ }
  }, []);

  if (booting) return <div className="flex h-full items-center justify-center text-zinc-500" role="status" aria-label="Opening your session"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  if (open) return <StudioEditor key={open.key} initial={open.project} initialRev={open.rev} onBack={back} breakdown={open.breakdown ?? null} showBreakdown={open.showBreakdown} />;
  return (
    <Opener
      opening={opening}
      onOpenProject={(id) => void openProject(id)}
      onNew={(p, audio, showBreakdown) => {
        const engine = getStudioEngine();
        void engine.resume();
        audio.forEach((a, id) => engine.setAudio(id, a));
        setOpen({ project: p, rev: 0, key: Date.now(), showBreakdown });
      }}
      onBreakdown={(file) => {
        void getStudioEngine().resume();
        const p = buildTemplate('empty');
        setOpen({ project: { ...p, title: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || p.title }, rev: 0, key: Date.now(), breakdown: file });
      }}
    />
  );
}

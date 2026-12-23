'use client';

/**
 * MyWork — everything kept, in one place: the things Kay built for you first,
 * then your models, notes, simulations, projects and the showcase designs.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { DEMO_SIGNUP_HREF } from '@/lib/conkay/demo-api';
import { ConKayLocalSection } from '@/components/concord-local/LensLocalSections';
import { DesignsIndex } from '../designs/DesignsIndex';
import { ModelsPanel, VaultPanel, WorkspaceNav } from '../workspace/WorkspaceNav';
import type { WorkshopController } from './useWorkshopController';

interface SavedBuild { id: string; name?: string | null; brief: string; headline?: string | null; status: string; updatedAt: number }
const VERDICT: Record<string, { text: string; tone: string }> = {
  passes_checked: { text: 'PASS', tone: 'text-[color:var(--ws-go)]' },
  fails: { text: 'FAIL', tone: 'text-[color:var(--ws-red)]' },
  needs_answers: { text: 'NEEDS ANSWERS', tone: 'text-[color:var(--ws-amber)]' },
  failed: { text: 'DID NOT BUILD', tone: 'text-[color:var(--ws-amber)]' },
};

function Builds({ refreshKey, onOpen }: { refreshKey: number; onOpen: (id: string) => void }) {
  const [builds, setBuilds] = useState<SavedBuild[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.get('/api/conkay/builds', { params: { limit: 50 } })
      .then((r) => { if (live) { setBuilds(Array.isArray(r.data?.builds) ? r.data.builds : []); setError(''); } })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'network error'); });
    return () => { live = false; };
  }, [refreshKey]);
  if (error) return <p role="alert" className="text-[13px] text-[color:var(--ws-amber)]">Your builds could not be loaded: {error}</p>;
  if (!builds) return <p role="status" className="text-[13px] text-[color:var(--ws-muted)]">Loading your builds…</p>;
  if (!builds.length) return <p className="text-[13px] text-[color:var(--ws-muted)]">Nothing built yet. Tell Kay what you want to make and it is kept here.</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
      {builds.map((b) => {
        const v = VERDICT[b.status] ?? { text: 'NOT CHECKED', tone: 'text-[color:var(--ws-amber)]' };
        return (
          <li key={b.id}>
            <button type="button" onClick={() => onOpen(b.id)} data-testid="saved-build"
              className="flex h-full w-full flex-col rounded-lg border border-[color:var(--ws-line)] px-3 py-2.5 text-left transition-colors hover:border-[color:var(--ws-arc)]">
              <span className="flex w-full items-baseline justify-between gap-2"><span className="min-w-0 truncate text-[14px] font-medium text-[color:var(--ws-text)] first-letter:uppercase">{b.name || b.brief}</span><b className={cn('shrink-0 text-[11px]', v.tone)}>{v.text}</b></span>
              <span className="mt-0.5 line-clamp-2 text-[12.5px] text-[color:var(--ws-muted)]">{b.headline || b.brief}</span>
              <time className="mt-1 text-[11.5px] text-[color:var(--ws-faint)]" dateTime={new Date(b.updatedAt * 1000).toISOString()}>{new Date(b.updatedAt * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</time>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const H = ({ children }: { children: React.ReactNode }) => <h2 className="mb-2 text-[15px] font-semibold text-[color:var(--ws-text)]">{children}</h2>;

export function MyWork({ c, designId, onOpenBuild, onOpenDesign, onTable }: {
  c: WorkshopController; designId: string | null;
  onOpenBuild: (id: string) => void; onOpenDesign: (id: string) => void;
  /** Whatever was just opened is on the table: show it. */
  onTable: () => void;
}) {
  return (
    <section aria-label="My work" className="ws-table min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <h1 className="sr-only">My work</h1>
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,1fr)_240px]">
        <div className="min-w-0 space-y-8">
          {c.guest ? (
            <p className="text-[14px] text-[color:var(--ws-muted)]">Your builds, models and notes are kept here once you&rsquo;re signed in. <Link href={DEMO_SIGNUP_HREF} className="text-[color:var(--ws-arc)] underline underline-offset-2">Sign up free</Link>.</p>
          ) : (
            <>
              <div><H>Your builds</H><Builds refreshKey={c.refreshKey} onOpen={onOpenBuild} /></div>
              <div className="grid gap-8 md:grid-cols-2">
                <div className="min-w-0"><H>Your models</H><ModelsPanel refreshKey={c.refreshKey} onOpenModel={(name, dims, materialId, partId) => { c.openSavedModel(name, dims, materialId, partId); onTable(); }} /></div>
                <div className="min-w-0"><H>Your notes and kept results</H><VaultPanel refreshKey={c.refreshKey} onAsk={(d) => { onTable(); void c.openDtu(d.id, d.title); }} /></div>
              </div>
            </>
          )}
          <DesignsIndex embedded onOpen={onOpenDesign} />
        </div>
        {!c.guest && (
          <aside className="min-w-0 space-y-6">
            <WorkspaceNav
              hide={['models', 'vault']}
              section={c.section} onSection={c.setSection}
              workspaces={c.workspaces} workspacesError={c.workspacesError} workspaceId={c.workspaceId} onWorkspace={c.goWorkspace} onCreateWorkspace={c.createWorkspace}
              materials={c.materials} materialId={c.inputs.materialId}
              onMaterial={(id) => { c.setInputs({ ...c.inputs, materialId: id }); c.setDesign(null); c.setBuild(null); c.setViewMesh(null); c.setSelectedPart(null); c.setBlank(false); c.ws.startBeam(); onTable(); }}
              onOpenModel={(name, dims, materialId, partId) => { c.openSavedModel(name, dims, materialId, partId); onTable(); }}
              onNewStudy={() => { c.newDesign(); onTable(); }}
              onOpenShowcase={(id, label) => { c.openShowcase(id, label); onTable(); }}
              onAskAboutDtu={(d) => { onTable(); void c.openDtu(d.id, d.title); }}
              refreshKey={c.refreshKey}
            />
            {/* Concord Local: bind a project folder, export the design into it. */}
            <ConKayLocalSection designId={designId} />
          </aside>
        )}
      </div>
    </section>
  );
}

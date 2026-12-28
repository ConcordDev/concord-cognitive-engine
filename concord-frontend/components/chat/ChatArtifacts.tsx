'use client';

/**
 * ChatArtifacts — playable / viewable results attached to a regular Chat reply
 * (INC-128). Same artifact shapes and players as Agent mode: a studio.compose
 * song renders with SongArtifactPlayer, an iTunes preview or stored audio file
 * plays inline (and in the global mini-player via useMediaStore), and a GPU
 * image shows inline. Unknown kinds render nothing.
 */

import dynamic from 'next/dynamic';
import { Play } from 'lucide-react';
import { useMediaStore } from '@/store/media';
import type { ComposedSong } from '@/lib/daw/render-song';
import { isBuildReport, type BuildReport, type BuildSizing } from '@/lib/conkay/build-report';
import { SongArtifactPlayer } from './SongArtifactPlayer';
import { ApprovalCard } from './ApprovalCard';

// three.js only loads when a reply actually carries a 3D model.
const MeshArtifactView = dynamic(() => import('./MeshArtifactView'), {
  ssr: false,
  loading: () => <div className="h-56 w-full animate-pulse rounded-lg bg-[var(--nb-wash,rgba(255,255,255,0.05))]" />,
});

export interface ChatArtifact {
  kind?: string;
  type?: string;
  id?: string;
  title?: string;
  url?: string;
  dataUrl?: string;
  image_b64?: string;
  prompt?: string;
  source?: string;
  /** art_draw: in-app link that opens the saved drawing (e.g. /lenses/art?artwork=…). */
  href?: string;
  mimeType?: string;
  artist?: string;
  projectId?: string;
  bpm?: number;
  key?: string;
  durationSec?: number;
  song?: Record<string, unknown>;
  /** kind 'mesh' (ConKay conkay_design): triangle mesh of the solved part. */
  positions?: number[];
  indices?: number[];
  color?: string | null;
  pass?: boolean | null;
  vertexCount?: number;
  triangleCount?: number;
  mediaId?: string;
  /** Robot / assembly parts with sizes (mm), for the workspace parts panel. */
  partList?: Array<{ name: string; size_mm?: number[] | { x?: number; y?: number; z?: number } }>;
  bbox_mm?: { length?: number; height?: number; width?: number };
  units?: string;
  geometryUnits?: string;
  scale?: number;
  scaleNote?: string;
  extents_mm?: { x?: number; y?: number; z?: number };
  partRanges?: Array<{ id?: string; name?: string; nodeName?: string; i0?: number; i1?: number; size_mm?: { x?: number; y?: number; z?: number } | number[] }>;
  engineering?: { massKg?: number | null; massNote?: string };
  /** kind 'build' or a build's mesh (conkay_build): what the solvers checked, in the person's units. */
  report?: BuildReport;
  sizing?: BuildSizing;
  summary?: string;
  buildId?: string | null;
  /** kind 'approval': an action Kay prepared that only the person may take. */
  domain?: string;
  action?: string;
  input?: Record<string, unknown>;
  about?: string;
}

function meshSizeCaption(a: ChatArtifact): string {
  const b = a.bbox_mm;
  if (b && [b.length, b.height, b.width].every((n) => typeof n === 'number' && Number.isFinite(n) && (n as number) > 0)) {
    return `${b.length} × ${b.height} × ${b.width} mm · `;
  }
  if (a.units === 'unitless' || a.scaleNote === 'unitless (not to scale)') return 'unitless (not to scale) · ';
  return '';
}


const VERDICT_LABEL: Record<string, string> = {
  fails: 'Fails a check', passes_checked: 'Passes the checks that ran',
  unchecked: 'Not checked', mismatch: 'Mismatch with the brief',
};

/** Build report card: verdict, checks, gaps — honest, nothing invented. */
export function BuildReportCard({ a }: { a: ChatArtifact }) {
  const r = a.report as BuildReport;
  return (
    <div data-testid="build-report-card" className="max-w-md space-y-2 rounded-lg bg-white/[0.04] p-3 ring-1 ring-white/10 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{a.title || 'Build report'}</strong>
        <span>{VERDICT_LABEL[r.verdict] || r.verdict}</span>
      </div>
      {r.headline && <p>{r.headline}</p>}
      {a.summary && <p className="text-xs opacity-80">{a.summary}</p>}
      {r.checked.length > 0 ? (
        <ul className="space-y-1">
          {r.checked.map((c, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2">
              <span>{c.pass ? '✓' : '✗'} {c.targetName || c.target} — {c.check}</span>
              <span className="text-xs opacity-80">
                {c.demand} / {c.capacity}
                {typeof c.utilization === 'number' ? ` · ${Math.round(c.utilization * 100)}%` : ''}
                {c.basis ? ` · ${c.basis}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs opacity-80">No solver checks ran for this build.</p>}
      {r.gaps.length > 0 && (
        <div>
          <p className="font-medium">Not checked / gaps</p>
          <ul className="list-disc pl-5 text-xs opacity-90">
            {r.gaps.map((g, i) => <li key={i}>{g.targetName || g.target}: {g.reason}{g.needs ? ` (needs ${g.needs})` : ''}</li>)}
          </ul>
        </div>
      )}
      {r.computed?.length > 0 && (
        <ul className="space-y-1 text-xs opacity-90">
          {r.computed.map((c, i) => (
            <li key={i}>{c.targetName || c.target}: {(c.outputs || []).map((o) => `${o.name} ${o.value}`).join(', ')}{c.note ? ` — ${c.note}` : ''}</li>
          ))}
        </ul>
      )}
      {r.questions?.length > 0 && (
        <ul className="list-disc pl-5 text-xs opacity-90">
          {r.questions.map((q, i) => <li key={i}>{q.ask}{q.blocking ? ' (blocking)' : ''}</li>)}
        </ul>
      )}
      {r.assumptions?.length > 0 && (
        <p className="text-xs opacity-80">Assumptions: {r.assumptions.join('; ')}</p>
      )}
      {r.sources?.length > 0 && (
        <p className="text-xs opacity-80">Sources: {r.sources.map((x) => `${x.book} ${x.section}`).join('; ')}</p>
      )}
      {r.deepCheck?.status === 'not_run' && (
        <p className="text-xs opacity-80">Deep solid check not run{r.deepCheck.reason ? `: ${r.deepCheck.reason}` : ''}.</p>
      )}
      {a.sizing && (
        <p className="text-xs opacity-80">
          Sizing: {a.sizing.feasible ? 'feasible' : 'not feasible'} after {a.sizing.evaluations} evaluations
          {a.sizing.message ? ` — ${a.sizing.message}` : ''}
        </p>
      )}
    </div>
  );
}

const SAFE_SRC = /^(?:https?:\/\/|\/|data:(?:image|audio)\/)/i;

export function ChatArtifacts({ artifacts, onShowMesh }: {
  artifacts?: ChatArtifact[];
  /** A host with its own 3D table (the ConKay Workshop) shows the model there: the reply carries a
   *  compact card that puts it back on the table instead of a second, smaller viewer. */
  onShowMesh?: (a: ChatArtifact) => void;
}) {
  const list = Array.isArray(artifacts) ? artifacts.filter(Boolean).slice(0, 6) : [];
  if (list.length === 0) return null;
  return (
    <div className="mt-2 space-y-2" data-testid="chat-artifacts">
      {list.map((a, i) => {
        const kind = a.kind || a.type;
        const src = a.url || a.dataUrl || '';
        if (kind === 'approval' && a.domain && a.action) {
          return <ApprovalCard key={a.id ?? i} id={a.id} title={a.title || 'Do this'} about={a.about} domain={a.domain} action={a.action} input={a.input ?? {}} />;
        }
        if (kind === 'song' && a.song) {
          return (
            <SongArtifactPlayer
              key={i}
              artifact={{
                kind: 'song',
                projectId: a.projectId || '',
                title: a.title || 'Concord Studio Song',
                bpm: a.bpm || 120,
                key: a.key || 'C',
                durationSec: a.durationSec || 0,
                song: a.song as unknown as ComposedSong,
              }}
            />
          );
        }
        if (kind === 'audio' && SAFE_SRC.test(src)) {
          return (
            <div key={i} className="rounded-lg ring-1 ring-[color:var(--nb-rule,#27272a)] bg-[var(--nb-sheet,rgba(24,24,27,0.5))] p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[color:var(--nb-ink,#f4f4f5)] truncate">{a.title || 'Audio'}</div>
                  {a.artist && <div className="text-[11px] text-[color:var(--nb-muted,#a1a1aa)]">{a.artist}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => useMediaStore.getState().play({
                    id: `audio-${src}`,
                    src,
                    title: a.title || 'Audio',
                    artist: a.artist || 'Concord',
                    lens: 'chat',
                  })}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[var(--nb-hl,rgba(245,158,11,0.2))] hover:bg-[var(--nb-hl,rgba(245,158,11,0.3))] text-[color:var(--nb-ochre,#fbbf24)] text-xs"
                  title="Play in mini-player"
                >
                  <Play className="w-3 h-3" />
                  Mini-player
                </button>
              </div>
              <audio controls preload="none" src={src} className="w-full h-8" />
            </div>
          );
        }
        if (kind === 'image' && (SAFE_SRC.test(src) || a.image_b64)) {
          return (
            <div key={i} className="rounded-lg overflow-hidden ring-1 ring-[color:var(--nb-rule,#27272a)] max-w-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src || `data:image/png;base64,${a.image_b64}`} alt={a.prompt || a.title || 'Generated image'} className="w-full h-auto" />
              {a.prompt && <div className="px-3 py-1.5 text-[11px] text-[color:var(--nb-muted,#a1a1aa)] bg-[var(--nb-sheet,#18181b)]">{a.prompt}</div>}
              {typeof a.href === 'string' && /^\/lenses\/[\w-]+(?:[/?][\w\-=&%./?]*)?$/.test(a.href) && (
                <a href={a.href} className="block px-3 py-1.5 text-[11px] font-medium text-[color:var(--nb-blue,#7dd3fc)] hover:text-[color:var(--nb-blue,#bae6fd)] bg-[var(--nb-sheet,#18181b)] border-t border-[color:var(--nb-rule,#27272a)]">
                  Open in Art lens →
                </a>
              )}
            </div>
          );
        }
        const meshUrl = typeof a.url === 'string' && /^\/api\/media\/[^/]+\/stream$/.test(a.url) ? a.url : '';
        const meshPositions = Array.isArray(a.positions) && Array.isArray(a.indices) && a.positions.length >= 9;
        if (kind === 'mesh' && (meshPositions || meshUrl) && onShowMesh) {
          return (
            <div key={i} data-testid="mesh-table-card" className="flex max-w-md items-center gap-3 rounded-lg bg-white/[0.04] px-3 py-2 ring-1 ring-white/10">
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-sky-400/10 text-sky-300">◇</span>
              <div className="min-w-0 flex-1 text-[11px] leading-snug">
                <div className="truncate font-medium text-[color:var(--nb-ink,#f4f4f5)]">{a.title || '3D model'}</div>
                <div className="truncate text-[color:var(--nb-muted,#a1a1aa)]">
                  {meshSizeCaption(a).replace(/ · $/, '')}
                  {a.pass === true ? ' · passes' : a.pass === false ? ' · fails the check' : ''}
                </div>
              </div>
              <button type="button" data-testid="mesh-show-on-table" onClick={() => onShowMesh(a)}
                className="shrink-0 rounded-md px-2 py-1 text-[11px] text-sky-300 ring-1 ring-sky-400/30 hover:bg-sky-400/10">Show on the table</button>
            </div>
          );
        }
        if (kind === 'mesh' && (meshPositions || meshUrl)) {
          return (
            <div key={i} className="max-w-md space-y-1">
              <MeshArtifactView
                positions={a.positions}
                indices={a.indices}
                url={meshUrl || undefined}
                color={a.color}
                title={a.title}
                units={a.units}
                geometryUnits={a.geometryUnits}
                bbox_mm={a.bbox_mm}
                scaleNote={a.scaleNote}
                extents_mm={a.extents_mm}
                partList={a.partList}
                partRanges={a.partRanges}
                engineering={a.engineering}
              />
              <div className="text-[11px] text-[color:var(--nb-muted,#a1a1aa)]">
                {a.title || '3D model'}
                {typeof a.triangleCount === 'number' ? ` · ${a.triangleCount} triangles` : ''}
                {a.pass === true ? ' · passes' : a.pass === false ? ' · fails the check' : ''}
                {` · ${meshSizeCaption(a)}drag to orbit`}
              </div>
            </div>
          );
        }
        if ((kind === 'build' || kind === 'report' || a.report) && isBuildReport(a.report)) {
          return <BuildReportCard key={i} a={a} />;
        }
        return null;
      })}
    </div>
  );
}

export default ChatArtifacts;

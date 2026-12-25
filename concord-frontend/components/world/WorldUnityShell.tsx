'use client';

/**
 * World lens retail shell — Unity WebGL viewport first.
 *
 * Default: full-bleed Concordia WebGL (env UNITY_WEBGL_URL /
 * NEXT_PUBLIC_UNITY_BUILD_BASE_URL CDN build / /unity-client — the ordered
 * candidates live in lib/unity-build-url) with id=concordia-unity-webgl for the ConKay postMessage
 * bridge + /unity-ws config injection. Escape (or the floating Menu chip)
 * opens a minimal overlay: leave lens, settings, advanced OS tools.
 *
 * Advanced tools lazy-load WorldOsSurface (the former page.tsx monolith) so
 * auctions / breeding / workshops / ConKay design HUD stay reachable
 * without permanently layering on the viewport. ConcordiaScene is not
 * the world — missing WebGL export is an honest unbuilt state.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { LensShell } from '@/components/lens/LensShell';
import { getInjectedJwt } from '@/lib/auth-bridge';
import { UNITY_IFRAME_ID } from '@/lib/conkay/unity-bridge';
import { buildUnityIframeSearch, showUnityGatewayDevBadge } from '@/lib/unity-iframe-config';
import { unityPlayerCandidates } from '@/lib/unity-build-url';
import { UnityFrame, useReleaseWhenHidden } from '@/components/world/UnityFrame';
import { useWorldAutoload, setWorldAutoload } from '@/components/world/world-launch-pref';

/** Unity's web player needs WebGL. Checked on the gate, before the big download starts. */
export function canRunWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Posted by the player page (app/unity-client/index.html helpers) when Unity fails to start. */
export const UNITY_ERROR_MESSAGE = 'concordia-unity-error';

const WorldOsSurface = dynamic(() => import('@/components/world/WorldOsSurface'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[50vh] items-center justify-center bg-black text-sm text-zinc-400">
      Loading OS world surface…
    </div>
  ),
});

const WorldAccessibilityMenu = dynamic(
  () => import('@/components/accessibility/WorldAccessibilityMenu'),
  { ssr: false },
);

type UnityStatus = 'checking' | 'ready' | 'missing';

type ShellPanel = null | 'menu' | 'settings' | 'advanced';

/**
 * Player candidates from the shared resolver (lib/unity-build-url):
 * explicit env override, then the configured CDN build (PF-10), then the
 * committed same-origin player. Each is probed before it is mounted, so an
 * override still only wins if it is a real HTML player.
 */
const CANDIDATE_SRCS = unityPlayerCandidates();

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

/** Directory of a player index (`…/index.html` → `…/`). */
function playerDir(indexSrc: string): string {
  const pathOnly = indexSrc.split('?')[0];
  return pathOnly.endsWith('/') ? pathOnly : pathOnly.replace(/[^/]*$/, '');
}

/**
 * Framework URL the player index actually loads. Unity's template writes
 * `var buildUrl = "Build"` and `frameworkUrl: buildUrl + "/<name>.framework.js…"`;
 * builds name that file differently (`concordia.framework.js.unityweb`,
 * `<export>.framework.js.gz`), so read it from the index instead of guessing.
 * Falls back to the committed player's name when the index does not say.
 */
export function unityFrameworkUrl(indexSrc: string, indexHtml = ''): string {
  const dir = playerDir(indexSrc);
  const build = /buildUrl\s*=\s*["']([^"']*)["']/.exec(indexHtml)?.[1];
  const fw = /frameworkUrl\s*:\s*buildUrl\s*\+\s*["']([^"']+)["']/.exec(indexHtml)?.[1];
  if (build !== undefined && fw) {
    const base = build.startsWith('/') || /^https?:/.test(build) ? build : `${dir}${build}`;
    return `${base}${fw.startsWith('/') ? fw : `/${fw}`}`;
  }
  return `${dir}Build/concordia.framework.js.unityweb`;
}

async function probeUnitySrc(src: string): Promise<boolean> {
  try {
    const pathOnly = src.split('?')[0];
    const index = await fetch(pathOnly, { credentials: 'include' });
    const ct = index.headers.get('content-type') || '';
    if (!index.ok) return false;
    // Next JSON 404 / missing-export payloads are not a Unity index.
    if (ct.includes('application/json')) return false;
    // The index HTML is real even when the Build/*.unityweb blobs are Git LFS
    // pointers. Loading that player runs concordia.loader.js, which then
    // throws `unityFramework is not defined`. A real export is gzip (1f 8b)
    // or JS that defines unityFramework. A pointer, a failed gunzip, or a
    // JSON 404 is an unbuilt player — leave the iframe unmounted.
    const indexHtml = await index.text().catch(() => '');
    const framework = await fetch(unityFrameworkUrl(src, indexHtml), { credentials: 'include' });
    if (!framework.ok) return false;
    const fwCt = framework.headers.get('content-type') || '';
    if (fwCt.includes('application/json')) return false;
    const reader = framework.body?.getReader();
    if (!reader) return false;
    const { value } = await reader.read();
    await reader.cancel().catch(() => undefined);
    const bytes = value ?? new Uint8Array();
    if (bytes.length < 64) return false;
    const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 80));
    if (head.startsWith(LFS_POINTER_PREFIX)) return false;
    // Raw gzip export, or a large decoded JS blob. An LFS pointer is ~130 bytes.
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return true;
    if (bytes.length >= 512) return true;
    return head.includes('unityFramework');
  } catch {
    return false;
  }
}

export default function WorldUnityShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const wantAdvanced =
    searchParams?.get('surface') === 'os' ||
    searchParams?.get('advanced') === '1';

  const [panel, setPanel] = useState<ShellPanel>(wantAdvanced ? 'advanced' : null);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const prevPanelRef = useRef<ShellPanel>(null);
  const [status, setStatus] = useState<UnityStatus>('checking');
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const worldId = 'concordia-hub';
  // A background tab doesn't keep the player (and its gigabytes) alive: after 5 min
  // hidden it is torn down; Resume reloads it (components/world/UnityFrame.tsx).
  const [released, resume] = useReleaseWhenHidden();
  // The player is a large download, so it starts only when the visitor asks
  // (or chose "load automatically next time"). Nothing is fetched before.
  const autoload = useWorldAutoload();
  const [entered, setEntered] = useState(false);
  const [rememberChoice, setRememberChoice] = useState(false);
  // null until checked after mount; false means this browser can't run the 3D world.
  const [webgl, setWebgl] = useState<boolean | null>(null);
  // Set when the player page reports that Unity failed to start.
  const [startFailed, setStartFailed] = useState(false);
  useEffect(() => { setWebgl(canRunWebGL()); }, []);
  const noThreeD = webgl === false || startFailed;
  const launched = (entered || autoload) && webgl === true && !startFailed;
  const enterWorld = useCallback(() => {
    if (rememberChoice) setWorldAutoload(true);
    setEntered(true);
  }, [rememberChoice]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const candidate of CANDIDATE_SRCS) {
        const ok = await probeUnitySrc(candidate);
        if (cancelled) return;
        if (ok) {
          const params = buildUnityIframeSearch({
            worldId,
            token: getInjectedJwt(),
          });
          const join = candidate.includes('?') ? '&' : '?';
          setIframeSrc(`${candidate}${join}${params.toString()}`);
          setStatus('ready');
          return;
        }
      }
      if (!cancelled) {
        setStatus('missing');
        setIframeSrc(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Escape: close nested panel first, else toggle menu. Does not fight
  // pointer-lock inside the iframe (that Esc is consumed by the browser /
  // Unity); parent focus / Menu chip still opens chrome.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (panel === 'advanced' || panel === 'settings') {
        e.preventDefault();
        setPanel(null);
        return;
      }
      if (panel === 'menu') {
        e.preventDefault();
        setPanel(null);
        return;
      }
      // Only steal Esc when focus is outside the Unity iframe.
      const active = document.activeElement;
      const iframe = document.getElementById(UNITY_IFRAME_ID);
      if (iframe && (active === iframe || iframe.contains(active))) return;
      e.preventDefault();
      setPanel('menu');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  // FIX-sub-worlds-006: Escape closes the settings panel back to the
  // menu, but focus stayed on the unmounted panel — return it to the
  // "Settings & accessibility" button that opened it. Only the
  // settings→menu transition refocuses; opening the menu fresh from
  // the Menu chip leaves focus where the player put it.
  useEffect(() => {
    if (panel === 'menu' && prevPanelRef.current === 'settings') {
      settingsBtnRef.current?.focus();
    }
    prevPanelRef.current = panel;
  }, [panel]);

  const leaveLens = useCallback(() => {
    // Front door is /hub (lens grid + destinations). There is no bare lens
    // index route — only the dynamic per-lens segment — so navigating to
    // that bare path would 404.
    router.push('/hub');
  }, [router]);

  const openAdvanced = useCallback(() => {
    setPanel('advanced');
  }, []);

  // The player page posts here instead of a browser alert when Unity can't
  // start. Only our own origin counts. The lighter tools open by themselves.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: unknown } | null;
      if (!data || data.type !== UNITY_ERROR_MESSAGE) return;
      setStartFailed(true);
      setPanel('advanced');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const devGatewayBadge = showUnityGatewayDevBadge();
  const chromeHint = useMemo(() => {
    if (status === 'checking') return 'Locating Unity WebGL…';
    if (status === 'missing') {
      return devGatewayBadge
        ? 'Unity WebGL export is not built — play the Editor client against ws://127.0.0.1:5050/unity-ws'
        : 'Unity WebGL export is not built';
    }
    // Ready: the gateway path is dev chrome. Players get the viewport, not a badge.
    return devGatewayBadge ? 'Unity WebGL · /unity-ws' : '';
  }, [status, devGatewayBadge]);

  if (panel === 'advanced') {
    return (
      <div className="relative flex h-full min-h-0 w-full flex-col" data-testid="world-advanced-os">
        {/* Own row, not an absolute overlay: floating at top-right it sat on
            top of the OS header's view toggle and swallowed clicks on
            "District" (the DSL Editor / Snap Build tools live there). */}
        <div className="pointer-events-auto flex shrink-0 justify-end gap-2 border-b border-white/10 bg-black/60 px-3 py-1.5">
          {noThreeD ? (
            <p data-testid="world-no-3d-note" role="status" className="mr-auto self-center text-xs text-amber-200">
              {startFailed
                ? "Your browser couldn't start the 3D world, so the lighter world tools are open."
                : "This browser can't run the 3D world, so the lighter world tools are open."}
            </p>
          ) : (
            <button
              type="button"
              data-testid="world-back-to-unity"
              onClick={() => setPanel(null)}
              className="rounded-lg border border-amber-500/40 bg-black/80 px-3 py-1.5 text-xs uppercase tracking-wide text-amber-200 hover:bg-amber-500/20"
            >
              ← Back to the 3D world
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1">
          <WorldOsSurface />
        </div>
      </div>
    );
  }

  return (
    <LensShell lensId="world" asMain={false}>
      <div
        data-testid="world-unity-shell"
        data-unity-status={status}
        className="relative h-full min-h-0 w-full overflow-hidden bg-black"
      >
        {status === 'ready' && iframeSrc && released ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center" data-testid="world-unity-released">
            <p className="text-sm text-zinc-300">The world was paused while this tab was in the background, to free memory.</p>
            <button
              type="button"
              onClick={resume}
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs uppercase tracking-wide text-cyan-200 hover:bg-cyan-500/20"
            >
              Resume
            </button>
          </div>
        ) : status === 'ready' && iframeSrc && launched ? (
          <UnityFrame id={UNITY_IFRAME_ID} src={iframeSrc} />
        ) : status === 'ready' && iframeSrc ? (
          <div className="absolute inset-0 flex items-center justify-center px-6" data-testid="world-launch-gate">
            <div className="w-full max-w-md rounded-2xl border border-white/15 bg-zinc-950/90 p-6 text-center shadow-2xl backdrop-blur">
              <h2 className="text-lg font-semibold text-white">Concordia, the 3D world</h2>
              <p className="mt-2 text-sm text-zinc-300">
                This is a large download — hundreds of megabytes the first time you open it on this
                device. Wi‑Fi recommended.
              </p>
              {noThreeD ? (
                <>
                  <p data-testid="world-no-webgl" className="mt-4 text-sm text-amber-200">
                    This browser can&apos;t run the 3D world (WebGL is off or not supported). The lighter world tools work here.
                  </p>
                  <button
                    type="button"
                    data-testid="world-open-lighter"
                    onClick={openAdvanced}
                    className="mt-5 w-full rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-4 py-2.5 text-sm font-medium text-cyan-100 hover:bg-cyan-500/25"
                  >
                    Open the lighter world tools
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="world-enter"
                    onClick={enterWorld}
                    disabled={webgl === null}
                    className="mt-5 w-full rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-4 py-2.5 text-sm font-medium text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
                  >
                    Enter the world
                  </button>
                  <label className="mt-3 flex items-center justify-center gap-2 text-xs text-zinc-400">
                    <input
                      type="checkbox"
                      checked={rememberChoice}
                      onChange={(e) => setRememberChoice(e.target.checked)}
                    />
                    Load automatically next time
                  </label>
                  <button
                    type="button"
                    onClick={openAdvanced}
                    className="mt-4 text-xs text-zinc-400 underline hover:text-zinc-200"
                  >
                    Or open the lighter world tools (no big download)
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-sm text-zinc-300">{chromeHint}</p>
            {status === 'missing' && (
              <button
                type="button"
                onClick={openAdvanced}
                className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs uppercase tracking-wide text-cyan-200 hover:bg-cyan-500/20"
              >
                Open OS world surface
              </button>
            )}
          </div>
        )}

        {/* Minimal always-available chrome */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-between p-3">
          {chromeHint ? (
            <div
              data-testid={status === 'ready' ? 'unity-ws-dev-badge' : undefined}
              className="pointer-events-none rounded-full border border-white/10 bg-black/55 px-2.5 py-1 text-[10px] uppercase tracking-widest text-amber-200/90 backdrop-blur"
              aria-hidden={status !== 'ready'}
            >
              {chromeHint}
            </div>
          ) : null}
          <button
            type="button"
            data-testid="world-unity-menu-btn"
            onClick={() => setPanel((p) => (p === 'menu' ? null : 'menu'))}
            className="pointer-events-auto ml-auto rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-white/90 backdrop-blur hover:bg-white/10"
          >
            Menu
          </button>
        </div>

        {panel === 'menu' && (
          <div
            role="dialog"
            aria-label="World menu"
            data-testid="world-unity-menu"
            className="absolute inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPanel(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setPanel(null);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-zinc-950/95 p-4 shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">World</h2>
                <button
                  type="button"
                  data-overlay-close=""
                  aria-label="Close"
                  onClick={() => setPanel(null)}
                  className="text-[10px] uppercase tracking-wide text-zinc-400 hover:text-white"
                >
                  Close
                </button>
              </div>
              <ul className="flex flex-col gap-1.5">
                <li>
                  {/* FIX-sub-worlds-007: the menu always read "Resume play"
                      even after a play-resume, with no Pause/Active/Resumed
                      label — and the button never called resume() at all.
                      The item is state-aware now: while the world is
                      released (background teardown) it reads "Resume play"
                      and actually resumes; while live it reads "Back to
                      world" with an Active badge. No pause action is
                      invented — none exists in the shell. */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!launched) { setPanel(null); return; }
                      if (released) resume();
                      setPanel(null);
                      // Refocus game iframe for pointer lock space
                      document.getElementById(UNITY_IFRAME_ID)?.focus();
                    }}
                    className="w-full rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-left text-sm text-emerald-100 hover:bg-emerald-500/20"
                  >
                    {!launched ? (
                      'Back'
                    ) : released ? (
                      'Resume play'
                    ) : (
                      <>
                        Back to world
                        <span className="ml-2 rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-emerald-100">
                          Active
                        </span>
                      </>
                    )}
                  </button>
                </li>
                <li>
                  <button
                    ref={settingsBtnRef}
                    type="button"
                    onClick={() => setPanel('settings')}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-left text-sm text-zinc-100 hover:bg-white/10"
                  >
                    Settings & accessibility
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={openAdvanced}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-left text-sm text-zinc-100 hover:bg-white/10"
                  >
                    Advanced OS tools
                    <span className="mt-0.5 block text-[10px] text-zinc-500">
                      Hub, district editor, HUD stack
                    </span>
                  </button>
                </li>
                {autoload && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setWorldAutoload(false)}
                      className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-left text-sm text-zinc-100 hover:bg-white/10"
                    >
                      Ask before loading the world next time
                    </button>
                  </li>
                )}
                <li>
                  <button
                    type="button"
                    onClick={leaveLens}
                    className="w-full rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-left text-sm text-rose-100 hover:bg-rose-500/20"
                  >
                    Leave world lens
                  </button>
                </li>
              </ul>
            </div>
          </div>
        )}

        {panel === 'settings' && (
          <WorldAccessibilityMenu open onClose={() => setPanel('menu')} />
        )}
      </div>
    </LensShell>
  );
}

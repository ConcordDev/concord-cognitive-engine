'use client';

/**
 * UnityFrame — the Concordia WebGL player iframe, and its teardown.
 *
 * The player is the heaviest thing any lens mounts: measured 2026-11-28 (headless
 * Chromium, software GL) it took browser RSS from ~1.1 GB to ~4.8 GB within 90 s.
 * Unmounting the iframe only drops it from the DOM; the wasm heap, the WebGL context and
 * the /unity-ws socket go when the browser gets round to collecting the frame. So:
 *
 *   - before React removes the frame (a layout-effect cleanup runs before host removal),
 *     `teardownUnityFrame` asks Unity to Quit() when the player exposes its instance
 *     (the embed post-process sets window.unityInstance; a cross-origin CDN build is not
 *     reachable and is skipped), then points the frame at about:blank, which unloads the
 *     player page and closes its socket at once;
 *   - `useReleaseWhenHidden` unmounts the player after the tab has been hidden for
 *     UNITY_HIDDEN_RELEASE_MS, so a background tab doesn't hold gigabytes for days. The
 *     world is server-authoritative: Resume reloads the player and reconnects.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const UNITY_HIDDEN_RELEASE_MS = 5 * 60_000;

type UnityInstanceLike = { Quit?: () => Promise<void> | void };

/** Quit the Unity instance if reachable, then unload the player page. Never throws. */
export function teardownUnityFrame(el: HTMLIFrameElement | null): void {
  if (!el) return;
  try {
    const inst = (el.contentWindow as (Window & { unityInstance?: UnityInstanceLike }) | null)?.unityInstance;
    if (inst && typeof inst.Quit === 'function') void Promise.resolve(inst.Quit()).catch(() => {});
  } catch {
    /* cross-origin player: no access to its instance; about:blank still unloads it */
  }
  try {
    if (el.getAttribute('src') !== 'about:blank') el.src = 'about:blank';
  } catch {
    /* nothing more to do */
  }
}

/** True once the tab has been hidden for `ms`; `resume()` clears it. */
export function useReleaseWhenHidden(ms: number = UNITY_HIDDEN_RELEASE_MS): [boolean, () => void] {
  const [released, setReleased] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        if (!timer) timer = setTimeout(() => { timer = null; setReleased(true); }, ms);
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    onChange();
    document.addEventListener('visibilitychange', onChange);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onChange);
    };
  }, [ms]);
  const resume = useCallback(() => setReleased(false), []);
  return [released, resume];
}

export function UnityFrame({ id, src }: { id: string; src: string }) {
  const ref = useRef<HTMLIFrameElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => teardownUnityFrame(el);
  }, [src]);
  return (
    <iframe
      ref={ref}
      id={id}
      title="Concordia Unity"
      src={src}
      className="absolute inset-0 h-full w-full border-0 bg-black"
      allow="fullscreen; gamepad; clipboard-read; clipboard-write; accelerometer; gyroscope; pointer-lock"
    />
  );
}

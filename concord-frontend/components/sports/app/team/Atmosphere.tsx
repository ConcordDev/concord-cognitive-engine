'use client';

/** The moving light behind a team's name. Stops when it's off screen, and holds still for reduced motion. */

import { useEffect, useRef } from 'react';
import { fragment, VERTEX } from './scenes';
import type { World } from './world';

const KIT = { plain: 0, stripes: 1, hoops: 2, halves: 3, sash: 4 };
const FRAME_MS = 33;
const stillWanted = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !!document.querySelector("[data-reduced-motion='true']");

export function Atmosphere({ world }: { world: World }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    // A fresh canvas each time: once its context is given back, a canvas can't draw again.
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!host || !gl) return; // the painted wall behind it stands on its own
    host.append(canvas);
    const program = gl.createProgram()!;
    for (const [kind, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment(world.scene)]] as const) {
      const s = gl.createShader(kind)!;
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(program, s);
      if (process.env.NODE_ENV !== 'production' && !gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(`backdrop "${world.scene}": ${gl.getShaderInfoLog(s)}`);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { canvas.remove(); return; }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, 'v'); gl.vertexAttribPointer(gl.getAttribLocation(program, 'v'), 2, gl.FLOAT, false, 0, 0);
    const at = (n: string) => gl.getUniformLocation(program, n);
    const rgb = (c: number[]) => c.map((v) => v / 255) as [number, number, number];
    gl.uniform3f(at('A'), ...rgb(world.light.a)); gl.uniform3f(at('B'), ...rgb(world.light.b));
    gl.uniform1f(at('S'), world.seed); gl.uniform1f(at('K'), KIT[world.kit]);
    const uT = at('T'), uR = at('R'), uM = at('M');
    const still = stillWanted();
    const aim = { x: 0.3, y: 0.3 }, now = { x: 0.3, y: 0.3 };
    let raf = 0, last = 0, clock = 12 + world.seed * 40, seen = true;
    const draw = () => {
      now.x += (aim.x - now.x) * 0.06; now.y += (aim.y - now.y) * 0.06;
      gl.uniform1f(uT, clock); gl.uniform2f(uM, now.x, now.y); gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const size = () => {
      const scale = Math.min(1, 1100 / Math.max(1, canvas.clientWidth));
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale)); canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(uR, canvas.width, canvas.height); draw();
    };
    const tick = (t: number) => {
      raf = 0;
      if (t - last >= FRAME_MS) { clock += Math.min(0.1, (t - last) / 1000); last = t; draw(); }
      go();
    };
    const go = () => { if (!still && seen && !document.hidden && !raf) raf = requestAnimationFrame(tick); };
    const stage = canvas.closest<HTMLElement>('.sb-page');
    const move = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect();
      aim.x = ((e.clientX - b.left) / b.width) * 2 - 1; aim.y = 1 - ((e.clientY - b.top) / b.height) * 2;
      stage?.style.setProperty('--mx', String(aim.x)); stage?.style.setProperty('--my', String(aim.y));
    };
    const ro = new ResizeObserver(size); ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; go(); }); io.observe(canvas);
    document.addEventListener('visibilitychange', go);
    if (!still) stage?.addEventListener('pointermove', move, { passive: true });
    size(); go();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      document.removeEventListener('visibilitychange', go); stage?.removeEventListener('pointermove', move);
      stage?.style.removeProperty('--mx'); stage?.style.removeProperty('--my');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }, [world]);
  return <div ref={ref} aria-hidden className="tw-light" />;
}

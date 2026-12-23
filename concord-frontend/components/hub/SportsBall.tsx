'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './CosmicHub.module.css';

const CLOSED = '/orrery/sports.webp';
const OPEN = '/orrery/sports-open.webp';
const OPENING = '/orrery/sports-opening.mp4';
const LOOP = '/orrery/sports-loop.mp4';
/** The ball reaches the centre before it starts to open. */
const ARRIVE_MS = 500;

const calm = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  document.documentElement.dataset.reducedMotion === 'true' ||
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

const VERTEX = 'attribute vec2 p; varying vec2 v; void main() { v = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }';
// Every frame holds the picture in its top half and what is see-through in its bottom half.
const FRAGMENT = `precision mediump float; varying vec2 v; uniform sampler2D t;
  void main() { float a = texture2D(t, vec2(v.x, v.y * .5)).g; a = a < .02 ? 0. : a;
  gl_FragColor = vec4(min(texture2D(t, vec2(v.x, .5 + v.y * .5)).rgb, vec3(a)), a); }`;

/** Draws video frames on the canvas with their see-through background. Null where that isn't possible. */
function painter(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  return (video: HTMLVideoElement) => {
    const width = video.videoWidth, height = video.videoHeight / 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

/** A silent video, downloaded in full so that it never stops to wait. */
async function film(path: string, signal: AbortSignal, made: string[]) {
  const reply = await fetch(path, { signal });
  if (!reply.ok) throw new Error(`${path}: ${reply.status}`);
  const url = URL.createObjectURL(await reply.blob());
  made.push(url);
  const video = document.createElement('video');
  Object.assign(video, { muted: true, playsInline: true, preload: 'auto', src: url });
  return video;
}

/**
 * The Sports sculpture: a basketball that opens onto a floodlit stadium when it
 * is brought to the centre. The animation is only downloaded then. People who
 * asked for less motion or less data get a still picture of it open, and so does
 * a browser that can't play it.
 */
export function SportsBall({ centred }: { centred: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paint = useRef<ReturnType<typeof painter>>(null);
  const [shown, setShown] = useState<'closed' | 'moving' | 'open'>('closed');

  useEffect(() => {
    if (!centred) return;
    const stop = new AbortController();
    const made: string[] = [];
    let videos: HTMLVideoElement[] = [];
    let frame = 0;
    const show = (what: 'moving' | 'open') => { if (!stop.signal.aborted) setShown(what); };
    const open = async () => {
      if (calm()) return show('open');
      try {
        paint.current ??= painter(canvas.current!);
        if (!paint.current) return show('open');
        const [opening, loop] = videos = await Promise.all([OPENING, LOOP].map((path) => film(path, stop.signal, made)));
        if (stop.signal.aborted) return;
        loop.loop = true;
        let current = opening, last = -1, moving = false;
        opening.onended = () => { loop.play().then(() => { current = loop; }, () => show('open')); };
        opening.onerror = loop.onerror = () => show('open');
        const draw = () => {
          if (stop.signal.aborted) return;
          if (current.readyState >= 2 && current.currentTime !== last) {
            last = current.currentTime;
            paint.current!(current);
            if (!moving) show('moving');
            moving = true;
          }
          frame = requestAnimationFrame(draw);
        };
        await opening.play();
        draw();
      } catch {
        show('open');
      }
    };
    const timer = setTimeout(open, ARRIVE_MS);
    return () => {
      stop.abort();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      videos.forEach((video) => { video.onended = video.onerror = null; video.pause(); video.removeAttribute('src'); });
      made.forEach((url) => URL.revokeObjectURL(url));
      setShown('closed');
    };
  }, [centred]);

  return (
    <span className={`${styles.sculpture} ${styles.ball}`} data-shown={shown}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="" draggable={false} src={shown === 'open' ? OPEN : CLOSED} />
      <canvas ref={canvas} />
    </span>
  );
}

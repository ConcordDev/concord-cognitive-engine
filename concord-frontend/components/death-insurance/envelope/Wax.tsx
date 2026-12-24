'use client';

import { useEffect, useId, useRef } from 'react';
import css from './envelope.module.css';

/** The wax seal. It is lit from one lamp, and the lamp leans toward the pointer. */
export default function Wax({ className = '' }: { className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, ''), svg = useRef<SVGSVGElement>(null), soft = useRef<SVGFEPointLightElement>(null), sharp = useRef<SVGFEPointLightElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      const b = svg.current?.getBoundingClientRect(); if (!b?.width) return;
      const lean = (v: number) => Math.max(-1, Math.min(1, v / 420));
      const x = String(38 + lean(e.clientX - b.left - b.width / 2) * 34), y = String(20 + lean(e.clientY - b.top - b.height / 2) * 30);
      for (const l of [soft.current, sharp.current]) { l?.setAttribute('x', x); l?.setAttribute('y', y); }
    }); };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('pointermove', move); };
  }, []);
  return (
    <svg ref={svg} className={`${css.seal} ${className}`} viewBox="-6 -6 112 112" aria-hidden="true">
      <defs>
        <filter id={`${id}w`} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="3.2" result="dome" />
          <feDiffuseLighting in="dome" surfaceScale="7" diffuseConstant="1.05" lightingColor="#ffe9d8" result="light"><fePointLight ref={soft} x="38" y="20" z="75" /></feDiffuseLighting>
          <feComposite in="SourceGraphic" in2="light" operator="arithmetic" k1="1.25" k2=".32" result="body" />
          <feSpecularLighting in="dome" surfaceScale="8" specularConstant="1.15" specularExponent="34" lightingColor="#fff3ea" result="shine"><fePointLight ref={sharp} x="38" y="20" z="52" /></feSpecularLighting>
          <feComposite in="shine" in2="SourceAlpha" operator="in" result="gloss" />
          <feComposite in="body" in2="SourceAlpha" operator="in" result="cut" />
          <feMerge><feMergeNode in="cut" /><feMergeNode in="gloss" /></feMerge>
        </filter>
        <radialGradient id={`${id}d`} cx="50%" cy="62%" r="60%"><stop offset="0" stopColor="#7d3860" /><stop offset=".78" stopColor="#5a2243" /><stop offset="1" stopColor="#34102a" /></radialGradient>
      </defs>
      <path filter={`url(#${id}w)`} fill="#7a3159" d="M50 3c9 0 13 6 21 9s15 2 19 10 1 13 4 21 6 12 1 20-11 8-16 15-6 14-15 16-13-3-21-1-13 6-21 1-9-11-15-16S-1 66 3 57s3-13 4-21 1-15 8-20 13-3 20-6S41 3 50 3Z" />
      <circle cx="50" cy="51" r="31" fill={`url(#${id}d)`} /><path d="M20 47a30.5 30.5 0 0 1 60 0" fill="none" stroke="#2c0c22" strokeWidth="2" strokeOpacity=".7" /><path d="M20 55a30.5 30.5 0 0 0 60 0" fill="none" stroke="#c78aa9" strokeWidth="1.5" strokeOpacity=".75" />
      <g filter={`url(#${id}w)`}><path fill="#8a3d67" d="M48.5 75V34h3v41zM50 47c-10 0-15-6-15-13 9 0 15 5 15 13Zm0 0c10 0 15-6 15-13-9 0-15 5-15 13Zm0 16c-10 0-15-6-15-13 9 0 15 5 15 13Zm0 0c10 0 15-6 15-13-9 0-15 5-15 13Z" /></g>
    </svg>
  );
}

'use client';

/**
 * The pill bottle. It tips and drops one pill only after the server has
 * confirmed a dose (the caller mounts it with `play` set at that moment).
 * Under reduced motion it never moves: the tick just appears.
 */
export function Bottle({ play }: { play: boolean }) {
  return (
    <span className="cb-bottle" data-play={play ? 'true' : 'false'} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <g className="cb-bottle-body">
          <rect x="7" y="3" width="10" height="3.5" rx="1" />
          <path d="M8 6.5h8v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z" />
          <path d="M8 11h8" />
        </g>
        <ellipse className="cb-pill" cx="18.5" cy="18" rx="1.8" ry="1" />
      </svg>
    </span>
  );
}

export default Bottle;

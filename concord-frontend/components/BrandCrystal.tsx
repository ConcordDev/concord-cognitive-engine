/**
 * Concord's cut crystal, large. The same stone as `/orrery/gem.webp` (the mark in
 * the rail and on the welcome page), drawn as facets so it stays sharp at any size.
 * Sky light comes from the upper left, the eclipse's light from the upper right.
 */
type Facet = [points: string, from: string, to: string, x2: number, y2: number];

/** Each face runs from one colour to another along (x2, y2), as real glass does. */
const FACETS: Facet[] = [
  // crown, clockwise from the top
  ['0,-100 0,-56 -40,-38', '#0b2c3f', '#7cc4e4', 0, 1], ['0,-100 -46,-50 -40,-38', '#d6f3ff', '#2b6f92', 1, 1],
  ['0,-100 46,-50 40,-38', '#fff4df', '#6b7f8a', 0, 1], ['0,-100 0,-56 40,-38', '#16303d', '#46616c', 1, 1],
  ['46,-50 40,-38 54,0 92,0', '#f7fbff', '#1d2f3b', 1, 1], ['92,0 54,0 38,38', '#0d161d', '#7d8e95', 0, 1],
  ['92,0 38,38 46,50', '#ffe9c4', '#c48a4c', 0, 1], ['46,50 38,38 0,58 0,100', '#6b4527', '#f0c58d', 0, 1],
  ['0,100 0,58 -38,38', '#eaf6ff', '#2a4a7d', 0, 0], ['0,100 -46,50 -38,38', '#b7cdf0', '#1a2c52', 0, 0],
  ['-92,0 -54,0 -38,38 -46,50', '#0a1c29', '#3b6f92', 1, 1], ['-92,0 -54,0 -40,-38 -46,-50', '#f2fcff', '#1a5877', 1, 0],
  // table and the pavilion seen through it
  ['0,-56 -40,-38 -12,-8', '#a9e6ff', '#2a93c8', 0, 1], ['-40,-38 -54,0 -12,-8', '#1c7fb5', '#8fdcff', 1, 0], ['-54,0 -38,38 -12,-8', '#0f4a70', '#5fb9e6', 1, 0], ['-38,38 0,58 -12,-8', '#c8dcf2', '#4e7396', 0, 0],
  ['0,-56 40,-38 12,-6', '#f4f7f6', '#8ea3a8', 0, 1], ['40,-38 54,0 12,-6', '#fff7e8', '#c9b79c', 0, 1], ['54,0 38,38 12,-6', '#e2b57e', '#8a5f3b', 0, 1], ['38,38 0,58 12,-6', '#fbe3bd', '#b98553', 0, 0],
  ['0,-56 12,-6 -12,-8', '#2b5368', '#dff4ff', 0, 1], ['0,58 12,-6 -12,-8', '#3a4c56', '#f3e4cb', 0, 1],
];
const EDGES = 'M0-100 92 0 0 100-92 0ZM0-56 40-38 54 0 38 38 0 58-38 38-54 0-40-38ZM0-100V-56M92 0H54M0 100V58M-92 0H-54M0-56-12-8 0 58 12-6ZM-54 0-12-8M54 0 12-6';

export function BrandCrystal({ id, className, sweep }: { id: string; className?: string; sweep?: string }) {
  return (
    <svg className={className} viewBox="-100 -100 200 200" aria-hidden="true" data-testid={id}>
      <defs>
        {FACETS.map(([, from, to, x2, y2], i) => <linearGradient key={i} id={`${id}-${i}`} x1={x2 ? 0 : 1} y1={y2 ? 0 : 1} x2={x2} y2={y2}><stop stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>)}
        <linearGradient id={`${id}-shine`}><stop stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff" stopOpacity=".85" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <clipPath id={`${id}-cut`}><path d="M0-100 92 0 0 100-92 0Z" /></clipPath>
      </defs>
      {FACETS.map(([points], i) => <polygon key={i} points={points} fill={`url(#${id}-${i})`} />)}
      <path d={EDGES} fill="none" stroke="#f3fbff" strokeWidth=".7" strokeLinejoin="round" opacity=".6" />
      {sweep && <g clipPath={`url(#${id}-cut)`} style={{ mixBlendMode: 'overlay' }}><g className={sweep}><path d="M-34-120H26L-26 120H-86Z" fill={`url(#${id}-shine)`} /></g></g>}
    </svg>
  );
}

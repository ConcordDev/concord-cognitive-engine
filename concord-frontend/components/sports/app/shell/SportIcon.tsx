/** One drawn mark per sport, all on the same 24px grid and stroke. */
const MARKS: Record<string, string[]> = {
  home: ['M4 11.2 12 4l8 7.2', 'M6.2 9.6V20h11.6V9.6', 'M10 20v-5.4h4V20'],
  football: ['M4.2 19.8C2.7 13 4.9 7.7 8.3 5.3 11.8 2.9 16.4 2.9 19.8 4.2c1.3 3.4 1.3 8-1.1 11.5-2.4 3.4-7.7 5.6-14.5 4.1Z', 'm9.3 14.7 5.4-5.4', 'm10 11.6 2.4 2.4', 'm11.6 10 2.4 2.4'],
  basketball: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 3v18', 'M3 12h18', 'M5.7 5.6c3.6 3.4 3.6 9.4 0 12.8', 'M18.3 5.6c-3.6 3.4-3.6 9.4 0 12.8'],
  baseball: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M6.2 5.1c3.3 4 3.3 9.8 0 13.8', 'M17.8 5.1c-3.3 4-3.3 9.8 0 13.8', 'm7.4 9.3 2-.7', 'm7.4 14.7 2 .7', 'm16.6 9.3-2-.7', 'm16.6 14.7-2 .7'],
  hockey: ['m5.6 3 5.9 12.6c.4.9 1.3 1.5 2.3 1.5H19a2 2 0 0 1 2 2V21h-8.8c-1.6 0-2.9-.8-3.6-2.2L3 6.6', 'M2.6 17.6c0-.8 1.1-1.4 2.4-1.4s2.4.6 2.4 1.4v2c0 .8-1.1 1.4-2.4 1.4s-2.4-.6-2.4-1.4Z'],
  tennis: ['M9.4 3C5.8 3 3 5.9 3 9.7c0 3.9 2.9 6.9 6.5 6.9s6.4-3 6.4-6.9S13 3 9.4 3Z', 'm13.9 14.7 6.6 6.3', 'M9.4 3v13.6', 'M3 9.7h12.9', 'M4.6 6h9.7', 'M4.6 13.4h9.7', 'M18.7 3.4a2 2 0 1 0 .01 0Z'],
  golf: ['M11 18.6V3l7.6 3.7L11 10.4', 'M7.6 16.4c-2.9.4-4.8 1.3-4.8 2.4 0 1.5 3.7 2.7 8.2 2.7s8.2-1.2 8.2-2.7c0-1.1-1.9-2-4.8-2.4'],
  soccer: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'm12 8.1 3.7 2.7-1.4 4.3H9.7l-1.4-4.3Z', 'M12 8.1V3', 'm15.7 10.8 4.9-1.6', 'm14.3 15.1 3 4.2', 'm9.7 15.1-3 4.2', 'M8.3 10.8 3.4 9.2'],
};

export function SportIcon({ sport, size = 20, stroke = 1.6, className = '' }: { sport: string; size?: number; stroke?: number; className?: string }) {
  const paths = MARKS[sport];
  if (!paths) return null;
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

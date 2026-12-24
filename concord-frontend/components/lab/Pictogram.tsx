/** The nine GHS hazard pictograms, drawn as red diamonds with a plain name. Which ones apply comes only from PubChem. */
const INK: Record<string, React.ReactNode> = {
  GHS01: <><circle cx="50" cy="60" r="11" /><path d="M50 44V24M61 50l14-13M39 50 26 37M64 62h16M36 62H20M58 71l9 11" stroke="#111" strokeWidth="4" /></>,
  GHS02: <><path d="M51 18c5 13 19 20 17 36a18 18 0 0 1-36 2c-1-9 5-12 7-20 4 3 5 6 5 10 6-7 9-16 7-28Z" /><path d="M31 77h38v5H31z" /></>,
  GHS03: <><circle cx="50" cy="60" r="13" fill="none" stroke="#111" strokeWidth="6" /><path d="M50 18c3 10 13 14 11 25-6-4-17-4-22 0-1-10 9-14 11-25Z" /><path d="M31 77h38v5H31z" /></>,
  GHS04: <path d="M21 60 65 34c6-3 12-2 15 3s1 11-4 14L32 73c-6 2-13-7-11-13Z" />,
  GHS05: <><path d="M22 34 44 27l3 6-22 7ZM78 34 56 27l-3 6 22 7Z" /><path d="M36 42v6M42 41v10M60 41v8M66 42v6" stroke="#111" strokeWidth="3" /><path d="M22 58h26v6H22zM54 60c8-6 16-6 24 0l-4 6H56ZM26 68h22v5H26z" /></>,
  GHS06: <><path d="M50 22c-12 0-19 8-19 17 0 7 4 11 8 13v7h22v-7c4-2 8-6 8-13 0-9-7-17-19-17Zm-8 15a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm16 0a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" fillRule="evenodd" /><path d="m28 64 44 14M72 64 28 78" stroke="#111" strokeWidth="6" strokeLinecap="round" /></>,
  GHS07: <><path d="M45 22h10l-2 34h-6z" /><circle cx="50" cy="69" r="6" /></>,
  GHS08: <><circle cx="50" cy="28" r="9" /><path d="M29 80c0-24 5-36 21-36s21 12 21 36H58l-8-9-8 9Z" /><path d="m50 47 3 9 9-3-5 8 7 6-9 1-1 10-6-8-8 5 2-9-8-4 9-3-2-9 7 6Z" fill="#fff" /></>,
  GHS09: <><path d="M34 72V40m0 14-10-9m10 3 9-9" fill="none" stroke="#111" strokeWidth="4" /><path d="M44 66c9-10 22-10 30 0-8 9-21 9-30 0Zm30 0 9-7v14ZM20 74h28v4H20z" /></>,
};
export function Pictogram({ code, name, size = 64, bare = false }: { code: string; name: string; size?: number; bare?: boolean }) {
  return (
    <figure className="grid justify-items-center gap-1" style={{ width: bare ? size : Math.max(size, 74), flex: 'none' }}>
      <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${name} (${code})`}><path d="M50 4 96 50 50 96 4 50Z" fill="#fff" stroke="#c8102e" strokeWidth="6" strokeLinejoin="round" /><g fill="#111" transform="translate(12 12) scale(.76)">{INK[code]}</g></svg>
      {!bare && <figcaption className="text-center text-[12px] leading-tight">{name}</figcaption>}
    </figure>
  );
}

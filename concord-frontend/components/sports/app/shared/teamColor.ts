/**
 * A team's own colour, made safe to put behind light text on a dark board:
 * near-black colours are lifted until you can see them, bright ones are held
 * back until the team's name still reads.
 */
const DARKEST = 0.05;
const BRIGHTEST = 0.2;

const channels = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const linear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

export function teamColor(color: string | null | undefined): string | undefined {
  if (!color || !/^[0-9a-f]{6}$/i.test(color)) return undefined;
  let rgb = channels(color);
  // ESPN files many clubs under raw screen colours like 0606fa. Take the glare off
  // those by lifting the empty channels; real kit colours are left as they are.
  const top = Math.max(...rgb);
  if (top > 235 && Math.min(...rgb) < 20) rgb = rgb.map((c) => c * 0.7 + 38);
  for (let i = 0; i < 40 && luminance(rgb) < DARKEST; i++) rgb = rgb.map((c) => c + (255 - c) * 0.06);
  for (let i = 0; i < 40 && luminance(rgb) > BRIGHTEST; i++) rgb = rgb.map((c) => c * 0.94);
  return `rgb(${rgb.map(Math.round).join(' ')})`;
}

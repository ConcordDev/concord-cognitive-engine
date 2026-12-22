/**
 * The Write room's lyrics pad. Lyrics live on the project as one plain-text
 * sheet, with song parts marked the way writers already do it: a line such as
 * `[Verse]` or `[Chorus 2]` starts that part. The pad matches those headings
 * to the song's sections so it can show the words for the part under the
 * playhead while you record.
 */

/** Longest sheet kept (a long song is well under this). */
export const LYRICS_MAX_CHARS = 20_000;

export interface LyricBlock {
  /** The heading as written, without brackets; null for words above the first heading. */
  heading: string | null;
  lines: string[];
}

export interface SectionMark {
  id: string;
  name: string;
  timeBeats: number;
}

const HEADING = /^\s*\[([^\]\n]{1,60})\]\s*$/;

/** Keep only a string, cut to the cap. */
export function sanitizeLyrics(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw.length > LYRICS_MAX_CHARS ? raw.slice(0, LYRICS_MAX_CHARS) : raw;
}

/** Split a sheet into its parts. Blank lines at either end of a part are dropped. */
export function parseLyrics(text: string): LyricBlock[] {
  const blocks: LyricBlock[] = [];
  let cur: LyricBlock = { heading: null, lines: [] };
  for (const line of (text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = HEADING.exec(line);
    if (m) {
      blocks.push(cur);
      cur = { heading: m[1].trim(), lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  blocks.push(cur);
  return blocks
    .map((b) => ({ heading: b.heading, lines: trimBlank(b.lines) }))
    .filter((b) => b.heading !== null || b.lines.length > 0);
}

function trimBlank(lines: string[]): string[] {
  let a = 0;
  let z = lines.length;
  while (a < z && !lines[a].trim()) a++;
  while (z > a && !lines[z - 1].trim()) z--;
  return lines.slice(a, z);
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** "Chorus 2" → "chorus"; "Pre-Chorus" stays. */
const baseName = (s: string) => norm(s).replace(/\s+\d+$/, '');

/**
 * The lyrics for a song section. An exact heading wins ("Chorus 2"); failing
 * that, the plain part name ("Chorus"), so a repeated chorus shows the same
 * words without writing them twice.
 */
export function blockForSection(blocks: LyricBlock[], sectionName: string): LyricBlock | null {
  const want = norm(sectionName);
  const exact = blocks.find((b) => b.heading !== null && norm(b.heading) === want);
  if (exact) return exact;
  const base = baseName(sectionName);
  return blocks.find((b) => b.heading !== null && norm(b.heading) === base) ?? null;
}

/** The section the playhead is in: the last one starting at or before the beat. */
export function sectionAt<T extends SectionMark>(sections: T[], beat: number): T | null {
  let hit: T | null = null;
  let at = -Infinity;
  for (const s of sections) {
    if (s.timeBeats <= beat + 1e-6 && s.timeBeats >= at) {
      hit = s;
      at = s.timeBeats;
    }
  }
  return hit;
}

/**
 * Add a `[Name]` heading for each song section the sheet doesn't have yet,
 * in song order, at the end. Existing words are never moved or changed.
 */
export function withSectionHeadings(text: string, sections: SectionMark[]): string {
  const have = new Set(parseLyrics(text).filter((b) => b.heading).map((b) => norm(b.heading!)));
  const missing: string[] = [];
  for (const s of [...sections].sort((a, b) => a.timeBeats - b.timeBeats)) {
    const n = norm(s.name);
    if (!n || have.has(n)) continue;
    have.add(n);
    missing.push(`[${s.name.trim()}]`);
  }
  if (!missing.length) return text;
  const body = (text || '').replace(/\s+$/, '');
  const add = missing.join('\n\n');
  return sanitizeLyrics(body ? `${body}\n\n${add}\n` : `${add}\n`) ?? '';
}

/** Sung lines (not headings, not blank), for the counter under the pad. */
export function lineCount(text: string): number {
  return parseLyrics(text).reduce((n, b) => n + b.lines.filter((l) => l.trim()).length, 0);
}

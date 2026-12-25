/**
 * Reads the tags of a GPX or TCX file into plain objects. The file comes from outside, so it
 * is never handed to the browser's own page parser: nothing in it can become part of a page.
 */
export interface Tag { name: string; at: Record<string, string>; kids: Tag[]; text: string }

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, dec, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const damaged = () => new Error('That file is damaged. Export it again and try once more.');
/** "gpxtpx:hr" is an "hr". */
const local = (s: string) => s.slice(s.indexOf(':') + 1);

export function readTags(text: string): Tag {
  const root: Tag = { name: '', at: {}, kids: [], text: '' }, open = [root];
  /** Where a piece ends, or the file is cut short. */
  const past = (mark: string, from: number) => { const i = text.indexOf(mark, from); if (i < 0) throw damaged(); return i; };
  let i = 0;
  while (i < text.length) {
    const next = text.indexOf('<', i), top = open[open.length - 1];
    if (next !== i) top.text += plain(text.slice(i, next < 0 ? undefined : next));
    if (next < 0) break;
    if (text.startsWith('<!--', next)) { i = past('-->', next + 4) + 3; continue; }
    if (text.startsWith('<![CDATA[', next)) { const end = past(']]>', next); top.text += text.slice(next + 9, end); i = end + 3; continue; }
    if (text.startsWith('<?', next) || text.startsWith('<!', next)) { i = past('>', next) + 1; continue; }
    // A ">" inside quotes does not close the tag.
    let end = next + 1, quote = '';
    for (; end < text.length; end++) { const c = text[end]; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break; }
    if (end >= text.length) throw damaged();
    const body = text.slice(next + 1, end); i = end + 1;
    if (body[0] === '/') { if (open.length < 2 || local(body.slice(1).trim()) !== top.name) throw damaged(); open.pop(); continue; }
    const closed = body.endsWith('/'), name = /^[^\s/]+/.exec(body)?.[0]; if (!name) throw damaged();
    const at: Record<string, string> = {}; for (const m of body.slice(name.length).matchAll(/([^\s=]+)\s?=\s?(?:"([^"]*)"|'([^']*)')/g)) at[local(m[1])] = plain(m[2] ?? m[3]);
    const tag: Tag = { name: local(name), at, kids: [], text: '' }; top.kids.push(tag); if (!closed && open.push(tag) > 64) throw damaged();
  }
  if (open.length > 1 || !root.kids.length) throw damaged();
  return root;
}

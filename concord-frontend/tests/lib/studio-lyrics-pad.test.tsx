import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { LyricsPad, FOLLOW_POLL_MS } from '@/components/studio/booth/LyricsPad';
import {
  LYRICS_MAX_CHARS,
  blockForSection,
  lineCount,
  parseLyrics,
  sanitizeLyrics,
  sectionAt,
  withSectionHeadings,
  type SectionMark,
} from '@/lib/daw/lyrics';
import { createProject, normalizeProject, snapshotForSave } from '@/lib/daw/project';

const SHEET = `[Verse]
Streetlights hum on the avenue
Counting the hours till I get to you

[Chorus]
Hold on, hold on

[Chorus 2]
Hold on longer`;

const SECTIONS: SectionMark[] = [
  { id: 'c1', name: 'Chorus', timeBeats: 32 },
  { id: 'v1', name: 'Verse', timeBeats: 0 },
  { id: 'c2', name: 'Chorus 2', timeBeats: 64 },
  { id: 'c3', name: 'Chorus 3', timeBeats: 96 },
];

describe('lyrics sheet', () => {
  it('splits a sheet into parts by [heading] lines', () => {
    const blocks = parseLyrics('Intro words\n\n' + SHEET);
    expect(blocks.map((b) => b.heading)).toEqual([null, 'Verse', 'Chorus', 'Chorus 2']);
    expect(blocks[1].lines).toEqual(['Streetlights hum on the avenue', 'Counting the hours till I get to you']);
    expect(blocks[3].lines).toEqual(['Hold on longer']);
  });

  it('treats brackets inside a line as words, not a heading', () => {
    const blocks = parseLyrics('I said [softly] goodbye');
    expect(blocks).toEqual([{ heading: null, lines: ['I said [softly] goodbye'] }]);
  });

  it('matches a section to its part, falling back to the plain part name for repeats', () => {
    const blocks = parseLyrics(SHEET);
    expect(blockForSection(blocks, 'verse')?.lines[0]).toBe('Streetlights hum on the avenue');
    expect(blockForSection(blocks, 'Chorus 2')?.lines).toEqual(['Hold on longer']);
    expect(blockForSection(blocks, 'Chorus 3')?.lines).toEqual(['Hold on, hold on']);
    expect(blockForSection(blocks, 'Bridge')).toBeNull();
  });

  it('finds the section under the playhead', () => {
    expect(sectionAt(SECTIONS, 0)?.id).toBe('v1');
    expect(sectionAt(SECTIONS, 31.9)?.id).toBe('v1');
    expect(sectionAt(SECTIONS, 32)?.id).toBe('c1');
    expect(sectionAt(SECTIONS, 200)?.id).toBe('c3');
    expect(sectionAt([{ id: 'x', name: 'Verse', timeBeats: 8 }], 2)).toBeNull();
  });

  it('adds headings only for missing sections, in song order, without touching the words', () => {
    const out = withSectionHeadings('[Verse]\nfirst line', SECTIONS);
    expect(out.startsWith('[Verse]\nfirst line\n\n')).toBe(true);
    expect(out).toContain('[Chorus]\n\n[Chorus 2]\n\n[Chorus 3]');
    expect(withSectionHeadings(out, SECTIONS)).toBe(out);
    expect(withSectionHeadings('', [{ id: 'b', name: 'Bridge', timeBeats: 0 }])).toBe('[Bridge]\n');
  });

  it('counts sung lines and keeps the sheet under the cap', () => {
    expect(lineCount(SHEET)).toBe(4);
    expect(lineCount('')).toBe(0);
    expect(sanitizeLyrics(42)).toBeUndefined();
    expect(sanitizeLyrics('x'.repeat(LYRICS_MAX_CHARS + 10))).toHaveLength(LYRICS_MAX_CHARS);
  });

  it('saves with the project and comes back on open', () => {
    const p = { ...createProject('Song'), lyrics: SHEET };
    const reopened = normalizeProject(JSON.parse(JSON.stringify(snapshotForSave(p))));
    expect(reopened.lyrics).toBe(SHEET);
    expect(normalizeProject({ title: 'Old' }).lyrics).toBeUndefined();
  });
});

function Host({ sections = SECTIONS, start = '', getBeat = () => 0 }: { sections?: SectionMark[]; start?: string; getBeat?: () => number }) {
  const [text, setText] = useState(start);
  return <LyricsPad lyrics={text} sections={sections} onChange={setText} getBeat={getBeat} />;
}

describe('LyricsPad', () => {
  afterEach(() => vi.useRealTimers());

  it('writes lyrics and adds section headings', () => {
    render(<Host />);
    const box = screen.getByRole('textbox', { name: 'Lyrics' });
    fireEvent.change(box, { target: { value: '[Verse]\nline one\nline two' } });
    expect(screen.getByTestId('booth-lyrics-count').textContent).toBe('2 lines');
    fireEvent.click(screen.getByTestId('booth-lyrics-headings'));
    expect((box as HTMLTextAreaElement).value).toContain('[Chorus]');
    expect(screen.getByTestId('booth-lyrics-headings')).toBeDisabled();
  });

  it('turns off Add section headings when there are no sections', () => {
    render(<Host sections={[]} />);
    expect(screen.getByTestId('booth-lyrics-headings')).toBeDisabled();
  });

  it('follows the playhead from section to section', () => {
    vi.useFakeTimers();
    let beat = 4;
    render(<Host start={SHEET} getBeat={() => beat} />);
    fireEvent.click(screen.getByTestId('booth-lyrics-follow'));
    expect(screen.getByTestId('booth-lyrics-section').textContent).toBe('Verse');
    expect(screen.getByTestId('booth-lyrics-lines').textContent).toContain('Streetlights hum');
    expect(screen.getByTestId('booth-lyrics-next').textContent).toBe('Next: Chorus');

    beat = 70;
    act(() => { vi.advanceTimersByTime(FOLLOW_POLL_MS); });
    expect(screen.getByTestId('booth-lyrics-section').textContent).toBe('Chorus 2');
    expect(screen.getByTestId('booth-lyrics-lines').textContent).toBe('Hold on longer');

    beat = 100;
    act(() => { vi.advanceTimersByTime(FOLLOW_POLL_MS); });
    expect(screen.getByTestId('booth-lyrics-lines').textContent).toBe('Hold on, hold on');
    expect(screen.queryByTestId('booth-lyrics-next')).toBeNull();
  });

  it('says when a section has no words yet', () => {
    render(<Host start="[Verse]\nonly the verse" sections={[{ id: 'b', name: 'Bridge', timeBeats: 0 }]} />);
    fireEvent.click(screen.getByTestId('booth-lyrics-follow'));
    expect(screen.getByTestId('booth-lyrics-empty').textContent).toBe('No [Bridge] part in the lyrics yet.');
  });

  it('shows the whole sheet in Follow when no sections are marked', () => {
    render(<Host start={SHEET} sections={[]} />);
    fireEvent.click(screen.getByTestId('booth-lyrics-follow'));
    expect(screen.getByTestId('booth-lyrics-follow-view').textContent).toContain('Hold on longer');
  });
});

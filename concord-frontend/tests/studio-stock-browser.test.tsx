/** The Studio's sound library panel, with the real lists behind it. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const lib = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('@/lib/daw/studio-api', () => ({ browseMusicLibrary: async () => lib.items }));
vi.mock('@/lib/daw/share-links', () => ({ listSoundLinks: async () => new Map(), createSoundLink: vi.fn(), stopSoundLink: vi.fn(), soundLinkUrl: (t: string) => t }));

import { BrowserPanel, type BrowserPanelProps } from '@/components/studio/daw/BrowserPanel';
import { createProject } from '@/lib/daw/project';
import { STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import { GROOVE_SETS } from '@/lib/daw/sounds/grooves';
import { partsOf } from '@/lib/daw/sounds/parts';
import { resetEffects, type SoundEffect } from '@/lib/daw/sounds/effects';
import type { PreviewState } from '@/lib/daw/sounds/preview';

const listed = JSON.parse(readFileSync(join(__dirname, '../public/sounds/effects.json'), 'utf8')) as { effects: SoundEffect[] };

function setup(preview: PreviewState | null = null) {
  const props = {
    project: createProject('t'), onAddInstrument: vi.fn(), onPlaceItem: vi.fn(), onPlaceStock: vi.fn(), onPlaceEffect: vi.fn(),
    onAddPart: vi.fn(), onAddSet: vi.fn(), onPreview: vi.fn(), preview, onImportFiles: vi.fn(), importing: false,
  } satisfies BrowserPanelProps;
  const view = render(<BrowserPanel {...props} />);
  return { ...props, again: (p: Partial<BrowserPanelProps>) => view.rerender(<BrowserPanel {...props} {...p} />) };
}
const tab = (t: string) => fireEvent.click(screen.getByTestId(`studio-browser-tab-${t}`));
const back = () => fireEvent.click(screen.getByTestId('studio-shelf-back'));
const search = (q: string) => fireEvent.change(screen.getByLabelText('Search the sound library'), { target: { value: q } });
const adds = (row: HTMLElement) => within(row).getByTestId(/-add$/);

beforeEach(() => {
  localStorage.clear();
  resetEffects();
  lib.items = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => listed })));
});
afterEach(() => { vi.unstubAllGlobals(); resetEffects(); });

describe('Sound library', () => {
  it('opens on shelves of instruments, and a shelf opens to playable sounds', () => {
    const p = setup();
    const crates = screen.getAllByTestId('studio-instrument-crate');
    expect(crates.map((c) => c.textContent).join()).toMatch(/Drum kits.*Keys.*Strings.*Synths/);
    fireEvent.click(crates.find((c) => /Strings/.test(c.textContent!))!);
    const row = screen.getAllByTestId('studio-browser-instrument')[0];
    fireEvent.click(within(row).getByRole('button', { name: /^Play / }));
    expect(p.onPreview).toHaveBeenLastCalledWith({ kind: 'instrument', id: expect.stringMatching(/^rec:/) });
    fireEvent.click(adds(row));
    expect(p.onAddInstrument).toHaveBeenCalledWith(p.onPreview.mock.calls.at(-1)![0].id);
    const data: Record<string, string> = {};
    fireEvent.dragStart(adds(row), { dataTransfer: { setData: (k: string, v: string) => { data[k] = v; } } });
    expect(JSON.parse(data['application/x-concord-music'])).toMatchObject({ type: 'instrument', instrumentId: p.onAddInstrument.mock.calls[0][0] });
    back();
    expect(screen.getAllByTestId('studio-instrument-crate').length).toBe(crates.length);
  });

  it('one search looks everywhere and counts what each shelf holds', async () => {
    setup();
    search('piano');
    expect(screen.getAllByTestId('studio-browser-instrument').length).toBeGreaterThan(3);
    expect(screen.getByTestId('studio-browser-tab-parts').textContent).toMatch(/\d/);
    await waitFor(() => expect(screen.getByTestId('studio-browser-tab-effects').textContent).toMatch(/\d/));
    search('zzzz');
    expect(screen.getByText('No instrument matches that.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getAllByTestId('studio-instrument-crate').length).toBeGreaterThan(5);
  });

  it('parts: open a style, add one part or all of it, or list one kind', () => {
    const p = setup();
    tab('parts');
    expect(screen.getAllByTestId('studio-style')).toHaveLength(GROOVE_SETS.length);
    fireEvent.click(screen.getAllByTestId('studio-style-open')[0]);
    const parts = screen.getAllByTestId('studio-part');
    expect(parts).toHaveLength(partsOf(GROOVE_SETS[0]).length);
    fireEvent.click(adds(parts[0]));
    expect(p.onAddPart).toHaveBeenCalledWith(partsOf(GROOVE_SETS[0])[0].id);
    fireEvent.click(screen.getByTestId('studio-add-set'));
    expect(p.onAddSet).toHaveBeenCalledWith(GROOVE_SETS[0].id);
    back();
    fireEvent.click(screen.getAllByTestId('studio-part-kind').find((b) => /bass/i.test(b.textContent!))!);
    expect(screen.getAllByTestId('studio-part')).toHaveLength(GROOVE_SETS.filter((s) => s.bass).length);
    search('nothing like this');
    expect(screen.getByText('No part matches that.')).toBeTruthy();
  });

  it('effects: shelves, credits, and placing one', async () => {
    const p = setup();
    tab('effects');
    const crates = await screen.findAllByTestId('studio-effect-crate');
    fireEvent.click(crates.find((c) => /Weather/.test(c.textContent!))!);
    const rows = screen.getAllByTestId('studio-effect');
    expect(rows).toHaveLength(listed.effects.filter((e) => e.group === 'weather').length);
    expect(rows[0].textContent).toMatch(/Recorded by|Versilian/);
    fireEvent.click(adds(rows[0]));
    expect(p.onPlaceEffect).toHaveBeenCalledWith(listed.effects.find((e) => e.group === 'weather')!.id);
    search('a');
    expect(screen.getAllByTestId('studio-effect')).toHaveLength(80);
    fireEvent.click(screen.getByRole('button', { name: /Show \d+ more/ }));
    expect(screen.getAllByTestId('studio-effect').length).toBeGreaterThan(80);
  });

  it('effects: says so when the list does not load, and tries again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    setup();
    tab('effects');
    const again = await screen.findByRole('button', { name: 'Try again' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => listed })));
    fireEvent.click(again);
    expect((await screen.findAllByTestId('studio-effect-crate')).length).toBeGreaterThan(10);
  });

  it('credits everyone who recorded a sound, with a link to their work', async () => {
    setup();
    fireEvent.click(screen.getByTestId('studio-open-credits'));
    const names = await screen.findByTestId('studio-recordists');
    const people = new Set(listed.effects.map((e) => e.by).filter(Boolean));
    expect(within(names).getAllByRole('link')).toHaveLength(people.size);
    expect(within(screen.getByTestId('studio-sound-credits')).getByText('Demucs')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByTestId('studio-sound-credits')).toBeNull();
  });

  it('credits: says so when the names do not load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    setup();
    fireEvent.click(screen.getByTestId('studio-open-credits'));
    expect(await screen.findByText(/names did not load/)).toBeTruthy();
  });

  it('hits: filters by kind and by search, and the playing one offers stop', () => {
    const p = setup();
    tab('hits');
    fireEvent.click(screen.getAllByTestId('studio-stock-category').find((c) => /808/.test(c.textContent!))!);
    expect(screen.getAllByTestId('studio-stock-sound')).toHaveLength(STOCK_SOUNDS.filter((s) => s.category === '808').length);
    const { id, name } = STOCK_SOUNDS.find((s) => s.category === 'bell')!;
    search(name);
    const [row] = screen.getAllByTestId('studio-stock-sound');
    expect(row.textContent).toContain(name);
    fireEvent.click(adds(row));
    expect(p.onPlaceStock).toHaveBeenCalledWith(id);
    p.again({ preview: { key: `stock:${id}`, loading: false } });
    fireEvent.click(screen.getByRole('button', { name: `Stop ${name}` }));
    expect(p.onPreview).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByTestId('studio-preview-stop'));
    expect(p.onPreview).toHaveBeenCalledTimes(2 + 1); // opening the tab also stops any preview
  });

  it('keeps starred sounds together, on this device', () => {
    setup();
    fireEvent.click(screen.getByTestId('studio-only-starred'));
    expect(screen.getByText(/No starred instruments yet/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('studio-only-starred'));
    search('kalimba');
    const row = screen.getAllByTestId('studio-browser-instrument')[0];
    fireEvent.click(within(row).getByRole('button', { name: /star/i }));
    search('');
    fireEvent.click(screen.getByTestId('studio-only-starred'));
    expect(screen.getAllByTestId('studio-browser-instrument')).toHaveLength(1);
    expect(vi.mocked(localStorage.setItem).mock.calls.at(-1)![1]).toMatch(/kalimba/);
  });

  it('arrow keys walk the rows, and the panel can be made bigger', () => {
    setup();
    search('piano');
    const rows = screen.getAllByTestId('studio-browser-instrument');
    const first = adds(rows[0]);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(rows[1].contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(rows[0].contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByTestId('studio-browser-size'));
    expect(screen.getByTestId('studio-browser').dataset.wide).toBe('true');
  });

  it('Mine lists your own files, finds them, and takes new ones', async () => {
    const p = setup();
    tab('mine');
    expect(await screen.findByText(/Your audio and MIDI files appear here/)).toBeTruthy();
    const f = new File([new Uint8Array(4)], 'take.wav', { type: 'audio/wav' });
    fireEvent.change(screen.getByLabelText('Import audio or MIDI files'), { target: { files: [f] } });
    expect(p.onImportFiles).toHaveBeenCalledWith([f]);
    lib.items = [{ id: 'a1', title: 'Kitchen hum', kind: 'audio', url: '/a.wav' }, { id: 'a2', title: 'Notes', kind: 'text', url: '/n' }];
    tab('hits');
    tab('mine');
    expect(await screen.findByText('Kitchen hum')).toBeTruthy();
    expect(screen.queryByText('Notes')).toBeNull();
    search('nope');
    expect(screen.getByText('None of your files match that.')).toBeTruthy();
  });
});

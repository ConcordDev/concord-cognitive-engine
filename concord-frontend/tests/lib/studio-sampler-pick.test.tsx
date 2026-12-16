/**
 * The sampler loads a sound by clicking: the Sample list offers this song's
 * audio, stock sounds and My library, and Import loads a file from the device.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/daw/studio-api', () => ({
  browseMusicLibrary: vi.fn(async () => [
    { id: 'lib1', title: 'Dusty break', kind: 'loop', bpm: 90, key: null, url: '/f/lib1' },
    { id: 'lib2', title: 'Hook MIDI', kind: 'midi', bpm: 90, key: null, url: '/f/lib2' },
    { id: 'lib3', title: 'No file yet', kind: 'audio', bpm: null, key: null, url: null },
  ]),
}));

import { SamplerCard, samplerLibraryItems } from '@/components/studio/daw/SamplerCard';
import { browseMusicLibrary } from '@/lib/daw/studio-api';
import { createProject, createTrack } from '@/lib/daw/project';
import { STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import type { DAWProject } from '@/lib/daw/types';

function setup() {
  const track = createTrack('drums', 0, { instrumentId: 'drums:sampler' });
  const project: DAWProject = { ...createProject('t'), tracks: [track], audioAssets: { a1: { id: 'a1', name: 'Vox.wav', duration: 2, sampleRate: 8000, channels: 1, waveformPeaks: [] } } };
  const onLoadSample = vi.fn();
  const onDropItem = vi.fn();
  const onImportFile = vi.fn();
  render(<SamplerCard project={project} track={track} sample={null} onTrack={vi.fn()} onLoadSample={onLoadSample} onDropItem={onDropItem} onImportFile={onImportFile} />);
  return { onLoadSample, onDropItem, onImportFile, select: screen.getByLabelText('Sampler sample') as HTMLSelectElement };
}

describe('sampler: load a sound by clicking', () => {
  it('lists this song, every stock sound and My library', () => {
    const { select } = setup();
    const groups = Array.from(select.querySelectorAll('optgroup')).map((g) => g.label);
    expect(groups[0]).toBe('This song');
    expect(groups).toContain('Stock kicks');
    expect(groups[groups.length - 1]).toBe('My library');
    const stockValues = Array.from(select.querySelectorAll('option')).filter((o) => o.value.startsWith('stock:'));
    expect(stockValues).toHaveLength(STOCK_SOUNDS.length);
  });

  it('loads a song file the same way as before', () => {
    const { select, onLoadSample } = setup();
    fireEvent.change(select, { target: { value: 'a1' } });
    expect(onLoadSample).toHaveBeenCalledWith('a1');
  });

  it('loads a stock sound by clicking it', () => {
    const { select, onDropItem } = setup();
    const kick = STOCK_SOUNDS.find((s) => s.category === 'kick')!;
    fireEvent.change(select, { target: { value: `stock:${kick.id}` } });
    expect(JSON.parse(onDropItem.mock.calls[0][0])).toEqual({ type: 'stock', stockId: kick.id });
  });

  it('fetches My library when the list opens and loads a saved sound', async () => {
    const { select, onDropItem } = setup();
    expect(browseMusicLibrary).not.toHaveBeenCalled();
    fireEvent.focus(select);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Dusty break' })).toBeTruthy());
    // MIDI and items with no file can't go into a sampler.
    expect(screen.queryByRole('option', { name: 'Hook MIDI' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'No file yet' })).toBeNull();
    fireEvent.change(select, { target: { value: 'lib:lib1' } });
    expect(JSON.parse(onDropItem.mock.calls[0][0])).toMatchObject({ type: 'library', item: { id: 'lib1', title: 'Dusty break' } });
  });

  it('imports an audio file from the device', () => {
    const { onImportFile } = setup();
    expect(screen.getByRole('button', { name: /Import/ })).toBeTruthy();
    const file = new File([new Uint8Array(8)], 'snare.wav', { type: 'audio/wav' });
    fireEvent.change(screen.getByTestId('studio-sampler-import'), { target: { files: [file] } });
    expect(onImportFile).toHaveBeenCalledWith(file);
  });

  it('keeps only audio files with a file attached for the sampler', () => {
    expect(samplerLibraryItems([
      { id: '1', title: 'a', kind: 'sample', bpm: null, key: null, url: '/x' },
      { id: '2', title: 'b', kind: 'midi', bpm: null, key: null, url: '/y' },
      { id: '3', title: 'c', kind: 'stem', bpm: null, key: null, url: null },
    ]).map((i) => i.id)).toEqual(['1']);
  });
});

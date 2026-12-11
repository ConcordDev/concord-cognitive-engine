import { describe, it, expect } from 'vitest';
import { addTrack } from '@/components/studio/daw/ops';
import { roleForInstrument, patchForInstrumentChange } from '@/lib/daw/track-naming';
import { createProject, createTrack } from '@/lib/daw/project';

describe('sampler track role', () => {
  it('a new Sampler track starts as drums, like the list it sits in', () => {
    expect(roleForInstrument('drums:sampler')).toBe('drums');
    const { track } = addTrack(createProject('t'), 'drums', 'drums:sampler');
    expect(track.name).toBe('Sampler');
    expect(track.role).toBe('drums');
  });

  it('keeps a role the producer chose when the sampler is swapped in', () => {
    const t = { ...createTrack('drums', 0, { name: 'Chops', role: 'keys' as const }), id: 'c', instrumentId: 'drums:808' };
    const vox = { ...createTrack('drums', 1, { name: 'Vox chops', role: 'vocal' as const }), id: 'v', instrumentId: 'drums:808' };
    const p = { ...createProject('t'), tracks: [t, vox] };
    // 'keys' is the old instrument default, so it follows the new instrument.
    expect(patchForInstrumentChange(p, 'c', 'drums:sampler').role).toBe('drums');
    // A role the producer picked stays.
    expect(patchForInstrumentChange(p, 'v', 'drums:sampler').role).toBeUndefined();
  });
});

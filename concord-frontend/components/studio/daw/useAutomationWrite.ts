'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { DAWProject } from '@/lib/daw/types';
import { latchHold, recordKnobMoves } from '@/lib/daw/automation-targets';
import type { TransportState } from '@/lib/daw/playback-engine';

type Edit = (fn: (p: DAWProject) => DAWProject, key?: string) => void;

interface EngineView {
  readonly isPlaying: boolean;
  getBeat(): number;
  readonly stoppedAtBeat: number;
}

/**
 * Touch and latch writing. Wraps the editor's `edit` so that, while the song
 * plays in touch or latch mode, every knob a user moves (fader, pan, send,
 * device knob) also lands as a point on that knob's lane at the playhead.
 * In latch mode the last value is held until the song stops.
 */
export function useAutomationWrite(baseEdit: Edit, engine: EngineView, transport: TransportState): Edit {
  const holds = useRef(new Map<string, { trackId: string; path: string; value: number; fromBeat: number }>());

  const edit = useCallback<Edit>((fn, key) => {
    const beat = engine.isPlaying ? Math.max(0, engine.getBeat()) : null;
    baseEdit((p) => {
      const next = fn(p);
      const mode = p.transport?.automation;
      if (beat == null || next === p || (mode !== 'touch' && mode !== 'latch')) return next;
      const { project, written } = recordKnobMoves(p, next, beat);
      if (mode === 'latch') for (const w of written) holds.current.set(`${w.trackId}|${w.path}`, { ...w, fromBeat: beat });
      return project;
    }, key);
  }, [baseEdit, engine]);

  useEffect(() => {
    if (transport !== 'stopped' || !holds.current.size) return;
    const list = [...holds.current.values()];
    holds.current.clear();
    const stopBeat = engine.stoppedAtBeat;
    baseEdit((p) => (p.transport?.automation === 'latch' ? latchHold(p, list, stopBeat) : p), 'latch-hold');
  }, [transport, baseEdit, engine]);

  return edit;
}

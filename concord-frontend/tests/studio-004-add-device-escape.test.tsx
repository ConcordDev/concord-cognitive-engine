/**
 * FIX-studio-004 — Escape closes the Add device dropdown and returns
 * focus to the trigger; a click outside the menu dismisses it too
 * (Review 5 FAILING, dossier 8389, 2026-12-07; lens-review studio.md:484).
 * Premise 2026-12-10 09:10-09:14 ET, Tester, live main 05568c09:
 * REPRODUCES — Escape left the 15-button Add device menu open and the
 * focus never returned to the trigger; clicking the Devices tab while
 * the menu was open did not dismiss it either; the menu closed only by
 * switching the bottom panel to "Piano roll". Pins:
 *   1. Open the Add device menu, press Escape -> the menu closes.
 *   2. Escape returns focus to the "+ Add device" trigger.
 *   3. A click outside the menu (the Devices-tab click shape) closes it.
 *   4. Guard: choosing a device still adds it and closes the menu.
 *   5. Guard: Escape with nothing open leaves the lens usable — the
 *      toggle still opens afterwards.
 *
 * Harness mirrors tests/sync-005-escape-close.test.tsx (the established
 * Escape-close idiom in this tree). The panel is rendered with an audio
 * track and an empty effect chain, so the only surface under test is
 * the "+ Add device" trigger and its menu — the premise shape.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

import { DevicePanel } from '@/components/studio/daw/DevicePanel';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';

function fakeTrack(): DAWTrack {
  return {
    id: 'trk_drums',
    name: 'Drums',
    type: 'audio',
    color: '#f59e0b',
    volume: 0,
    pan: 0,
    mute: false,
    solo: false,
    armed: false,
    frozen: false,
    height: 96,
    instrumentId: null,
    effectChain: [],
    sendLevels: {},
    clips: [],
    automationLanes: [],
    inputSource: null,
    outputTarget: 'master',
  } as DAWTrack;
}

function fakeProject(track: DAWTrack): DAWProject {
  return {
    id: 'proj_night_drive',
    title: 'Night Drive (demo)',
    bpm: 120,
    key: 'C',
    scale: 'major',
    timeSignature: { numerator: 4, denominator: 4 },
    genre: null,
    tracks: [track],
  } as unknown as DAWProject;
}

function renderPanel() {
  const track = fakeTrack();
  const onEffects = vi.fn();
  const onTrack = vi.fn();
  const onPreset = vi.fn();
  const view = render(
    React.createElement(DevicePanel, {
      project: fakeProject(track),
      track,
      sample: null,
      onTrack,
      onEffects,
      onPreset,
    }),
  );
  return { view, onEffects };
}

function openMenu(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByTestId('studio-add-device'));
  // The menu lists the 15 device buttons (EQ first, per the premise).
  expect(view.getByText('EQ')).toBeInTheDocument();
  expect(view.getByText('Reverb')).toBeInTheDocument();
}

describe('FIX-studio-004 — Escape closes the Add device menu', () => {
  it('Escape closes the Add device menu', async () => {
    const { view } = renderPanel();
    openMenu(view);

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(view.queryByText('EQ')).not.toBeInTheDocument());
    expect(view.queryByText('Reverb')).not.toBeInTheDocument();
  });

  it('Escape returns focus to the Add device trigger', async () => {
    const { view } = renderPanel();
    const trigger = view.getByTestId('studio-add-device') as HTMLButtonElement;
    openMenu(view);

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(view.queryByText('EQ')).not.toBeInTheDocument());
    expect(document.activeElement).toBe(trigger);
  });

  it('a click outside the menu dismisses it (Devices-tab click shape)', async () => {
    const { view } = renderPanel();
    openMenu(view);

    // The Devices tab lives outside the menu wrapper; any pointer
    // down outside the wrapper must dismiss the menu.
    fireEvent.mouseDown(document.body);

    await waitFor(() => expect(view.queryByText('EQ')).not.toBeInTheDocument());
  });

  it('choosing a device still adds it and closes the menu', async () => {
    const { view, onEffects } = renderPanel();
    openMenu(view);

    fireEvent.click(view.getByText('EQ'));

    expect(onEffects).toHaveBeenCalledTimes(1);
    expect(onEffects.mock.calls[0][0]).toHaveLength(1);
    await waitFor(() => expect(view.queryByText('Reverb')).not.toBeInTheDocument());
  });

  it('Escape with nothing open leaves the lens usable', async () => {
    const { view } = renderPanel();

    fireEvent.keyDown(document, { key: 'Escape' });

    // The toggle still opens afterwards — Escape did not break it.
    openMenu(view);
  });
});

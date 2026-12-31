/// <reference types="@testing-library/jest-dom/vitest" />
// Opening a tool loads it once. These two told the screen around them, which
// redrew, which made the tool load again, without end.
import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { loadServer, quiet, run, settle, show } from './helpers/real-server';

import { PrototypeBox } from '@/components/game-design/PrototypeBox';
import TicklerFile from '@/components/productivity/TicklerFile';
await loadServer('gamedesign', 'productivity');

const press = async (b: Element) => { await act(async () => { fireEvent.click(b); }); await settle(); };
async function everyTool(container: HTMLElement) {
  const ids = Array.from(container.querySelectorAll<HTMLElement>('[data-tool]')).map((b) => b.dataset.tool);
  expect(ids.length).toBeGreaterThan(1);
  for (const id of ids) {
    await press(container.querySelector(`[data-tool="${id}"]`)!);
    await quiet();
    await press(container.querySelector('.tool-bench-back')!);
  }
}

describe('a tool loads once', () => {
  it('Game Design workbench', async () => {
    await run({ domain: 'game-design', action: 'game-create', input: { title: 'Lantern', genre: 'platformer' } });
    const { container } = show(<PrototypeBox />);
    await press(await screen.findByRole('button', { name: 'Workbench' }));
    await everyTool(container);
  }, 30_000);
  it('Productivity planner', async () => {
    const { container } = show(<TicklerFile />);
    await press(await screen.findByRole('button', { name: 'Planner' }));
    await everyTool(container);
  }, 30_000);
});

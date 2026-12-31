/// <reference types="@testing-library/jest-dom/vitest" />
// The creature preview with only the graphics card replaced: the animal, the
// camera and the lights are the real ones.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type * as THREE from 'three';

const card = vi.hoisted(() => ({ works: true, scene: null as unknown, camera: null as unknown, closed: 0 }));
vi.mock('three', async (original) => {
  const three = await original<typeof THREE>();
  class WebGLRenderer {
    shadowMap = {};
    constructor() { if (!card.works) throw new Error('No WebGL here'); }
    setPixelRatio() {} setSize() {} forceContextLoss() {}
    dispose() { card.closed++; }
    render(scene: unknown, camera: unknown) { card.scene = scene; card.camera = camera; }
  }
  return { ...three, WebGLRenderer };
});
import { CreaturePreview } from '@/components/game-design/CreaturePreview';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); card.works = true; card.closed = 0; });

const animal = () => (card.scene as THREE.Scene).children.filter((c) => (c as THREE.Group).isGroup);

describe('CreaturePreview', () => {
  it('asks for a body plan first', () => {
    render(<CreaturePreview topology={null} coatColor="#884422" />);
    expect(screen.getByText('Pick a body plan to see the creature.')).toBeInTheDocument();
  });

  it('stands one creature in the scene, swaps it, and lets go of the card when closed', async () => {
    let frame: (t: number) => void = () => {};
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => { frame = f; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const { rerender, unmount } = render(<CreaturePreview topology="quadruped" coatColor="#884422" />);
    await waitFor(() => { act(() => frame(16)); expect(animal()).toHaveLength(1); }, { timeout: 5000 });
    const first = animal()[0];
    rerender(<CreaturePreview topology="fish" coatColor="#336699" variant="albino" />);
    act(() => frame(32));
    expect(animal()).toHaveLength(1);
    expect(animal()[0]).not.toBe(first);
    expect(Number.isFinite((card.camera as THREE.Camera).position.length())).toBe(true);
    expect(screen.getByRole('img')).toHaveAccessibleName(/fish in #336699, albino variant/);
    unmount();
    expect(card.closed).toBe(1);
  });

  it('says so when 3D is not available', async () => {
    card.works = false;
    render(<CreaturePreview topology="quadruped" coatColor="#884422" />);
    expect(await screen.findByText('3D is not available in this browser.')).toBeInTheDocument();
    expect(screen.getByText('No WebGL here')).toBeInTheDocument();
  });
});

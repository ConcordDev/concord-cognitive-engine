/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * Without WebGL the sandbox used to crash the whole lens ("THREE.WebGLRenderer:
 * Error creating WebGL context"). The arena now says so and offers plain hits.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('three', () => {
  class Obj {
    position = { set: () => {} };
    add() {}
    lookAt() {}
  }
  class WebGLRenderer {
    constructor() { throw new Error('THREE.WebGLRenderer: Error creating WebGL context.'); }
  }
  return {
    Scene: class extends Obj { background = null; fog = null; },
    Color: class {}, Fog: class {},
    PerspectiveCamera: class extends Obj {},
    WebGLRenderer,
  };
});

import { SandboxArena3D } from '@/components/sandbox/SandboxArena3D';

describe('sandbox arena without WebGL', () => {
  it('shows a plain note and hit buttons instead of throwing', () => {
    const onHit = vi.fn();
    render(
      <SandboxArena3D
        dummies={[{ id: 'd1', hp: 80, maxHp: 100 }, { id: 'd2', hp: 100, maxHp: 100 }]}
        timeScale={1}
        flashId={null}
        onHitDummy={onHit}
      />,
    );
    expect(screen.getByTestId('sandbox-no-webgl')).toHaveTextContent(/needs WebGL/);
    expect(screen.getByText('80 / 100 HP')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Heavy hit' })[0]);
    expect(onHit).toHaveBeenCalledWith('d1', true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Light hit' })[1]);
    expect(onHit).toHaveBeenCalledWith('d2', false);
  });
});

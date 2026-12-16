// FIX-ar-002 scoped legs: a negative scale was accepted with no refusal
// (stretching the cube), and a letter plus Space blanked the field
// silently. Transform fields now refuse both by name and keep the last
// valid value applied.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@react-three/fiber', () => ({
  // Render no 3D children: the inspector under test is DOM, and jsdom
  // mesh stand-ins would break the physics stepper's mesh writes.
  Canvas: () => null,
  useFrame: () => {},
}));

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { SceneStudio } from '@/components/ar/SceneStudio';

describe('AR transform field refusals', () => {
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { scenes: [], count: 0, targets: [], captures: [] }, error: null } }));
  });

  it('refuses a negative scale and non-numeric text by name, keeping the applied value', async () => {
    render(<SceneStudio />);
    fireEvent.click(await screen.findByRole('button', { name: /new scene/i }));
    fireEvent.click(await screen.findByRole('button', { name: /new object/i }));
    const scaleX = await screen.findByLabelText('scale x') as HTMLInputElement;
    expect(scaleX.value).toBe('1');

    fireEvent.change(scaleX, { target: { value: '-2' } });
    expect(await screen.findByText("Scale can't be negative.")).toBeTruthy();
    fireEvent.blur(scaleX);
    expect(scaleX.value).toBe('1');

    fireEvent.change(scaleX, { target: { value: 'a ' } });
    expect(await screen.findByText('Enter a number.')).toBeTruthy();
    fireEvent.blur(scaleX);
    expect(scaleX.value).toBe('1');

    fireEvent.change(scaleX, { target: { value: '2' } });
    expect(screen.queryByText("Scale can't be negative.")).toBeNull();
    expect(scaleX.value).toBe('2');
  });
});

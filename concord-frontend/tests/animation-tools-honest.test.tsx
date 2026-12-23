// The Animation tool drawers only say something worked when the server says so.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ lensRun: vi.fn(), toast: vi.fn(), uploadMedia: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: h.lensRun, api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));

import { AudioSyncPanel, BrushPanel, CanvasPanel, RigPanel, SharePanel, TweenPanel } from '@/components/animation/AnimToolsPanel';

const anim = { id: 'a1', title: 'Shot', width: 200, height: 100, fps: 12, frames: [{ id: 'f1' }, { id: 'f2' }], audio: [], guides: { grid: false, gridSize: 32, thirds: true, safeArea: false, symmetry: 'vertical' as const } };
const READ: Record<string, unknown> = {
  'audio-sync-map': { fps: 12, totalFrames: 2, durationSec: 1, tracks: [{ id: 't1', name: 'Drums', startFrame: 0, endFrame: 5, durationSec: 1, waveform: [0.2, 0.9] }, { id: 't2', name: 'Bass', startFrame: 0, endFrame: null, durationSec: 1, waveform: [] }] },
  'easing-curve': { samples: [{ t: 0, value: 0 }, { t: 1, value: 1 }] },
  'canvas-presets': { presets: [{ id: 'p', label: 'Wide', width: 200, height: 100, fps: 12 }], fpsPresets: [12, 24] },
  'rig-get': { bones: [{ id: 'b1', name: 'Arm', parentId: null, x: 0, y: 0, length: 40, angle: 0 }] },
  'rig-resolve-pose': { segments: [{ id: 'b1', name: 'Arm', originX: 0, originY: 0, tipX: 40, tipY: 0 }] },
  'brush-list': { brushes: [{ id: 'br1', name: 'Nib', tool: 'ink', size: 8, opacity: 1, pressureSize: 0.5, pressureOpacity: 0.3, smoothing: 0.4, taper: 0.3, color: '#222222' }] },
};
const WRITE: Record<string, unknown> = {
  'share-create': { share: { token: 'tok', url: '/share/animation/tok', views: 1, allowDownload: true } },
  'tween-shapes': { frames: [{ path: [[0, 0], [10, 10]] }], easings: ['linear', 'ease-in-out'] },
  'tween-to-frames': { count: 8 },
  'set-canvas-guides': { guides: anim.guides },
};
let refuse = new Set<string>();
const sent = (a: string) => h.lensRun.mock.calls.filter((c) => c[1] === a).map((c) => c[2]);
const onChange = vi.fn();

beforeEach(() => {
  refuse = new Set(); h.toast.mockReset(); onChange.mockReset(); h.lensRun.mockReset();
  h.lensRun.mockImplementation(async (_d: string, a: string) => (refuse.has(a) ? { data: { ok: false, error: 'code', message: 'Not yours.' } } : { data: { ok: true, result: READ[a] ?? WRITE[a] ?? {} } }));
  const ctx = new Proxy({}, { get: () => () => undefined, set: () => true });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ctx) as never;
});

describe('sharing', () => {
  it('keeps showing a link that could not be revoked, and says it still works', async () => {
    render(<SharePanel anim={anim} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));
    await screen.findByText(/share\/animation\/tok/);
    refuse.add('share-revoke');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The link still works. Not yours.');
    expect(screen.getByText(/share\/animation\/tok/)).toBeInTheDocument();
    refuse.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
    await screen.findByRole('button', { name: 'Create share link' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why a link was not made, and copies one that was', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    refuse.add('share-create');
    render(<SharePanel anim={anim} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not yours.');
    refuse.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy share link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/share/animation/tok`));
    expect(sent('share-create')[1]).toMatchObject({ allowDownload: false });
  });
});

describe('paper and guides', () => {
  it('only says the frame rate changed when it did', async () => {
    refuse.add('anim-update-settings');
    render(<CanvasPanel anim={anim} onChange={onChange} />);
    fireEvent.click(await screen.findByRole('button', { name: '24 fps' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(screen.queryByText('Project set to 24 fps.')).toBeNull();
    refuse.clear();
    fireEvent.click(screen.getByRole('button', { name: '24 fps' }));
    expect(await screen.findByText('Project set to 24 fps.')).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('opens on the guides already set, and puts a refused one back', async () => {
    render(<CanvasPanel anim={anim} onChange={onChange} />);
    expect(screen.getByLabelText('Rule of thirds')).toBeChecked();
    expect(screen.getByLabelText(/Symmetry/)).toHaveValue('vertical');
    fireEvent.click(screen.getByLabelText('Title-safe area'));
    await waitFor(() => expect(sent('set-canvas-guides')[0]).toMatchObject({ thirds: true, safeArea: true, symmetry: 'vertical' }));
    refuse.add('set-canvas-guides');
    fireEvent.click(screen.getByLabelText('Rule of thirds'));
    expect(await screen.findByText('Not yours.')).toBeInTheDocument();
    expect(screen.getByLabelText('Rule of thirds')).toBeChecked();
  });
});

describe('the rig', () => {
  it('saves a new bone name when you leave the box', async () => {
    render(<RigPanel anim={anim} onChange={onChange} />);
    const box = await screen.findByLabelText('Bone name');
    fireEvent.change(box, { target: { value: 'Forearm' } });
    fireEvent.blur(box);
    await waitFor(() => expect(sent('rig-bone-update')).toEqual([{ animId: 'a1', boneId: 'b1', name: 'Forearm' }]));
  });

  it('shows the chosen parent and frame, adds a bone, and reports a refused delete', async () => {
    render(<RigPanel anim={anim} onChange={onChange} />);
    await screen.findByLabelText('Bone name');
    fireEvent.change(screen.getByLabelText('Parent bone'), { target: { value: 'b1' } });
    expect(screen.getByLabelText('Parent bone')).toHaveValue('b1');
    fireEvent.change(screen.getByLabelText('Pose frame'), { target: { value: 'f2' } });
    expect(screen.getByLabelText('Pose frame')).toHaveValue('f2');
    fireEvent.click(screen.getByRole('button', { name: 'Bone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the bone a name.');
    fireEvent.change(screen.getByPlaceholderText('Bone name'), { target: { value: 'Hand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bone' }));
    await waitFor(() => expect(sent('rig-bone-add')).toEqual([{ animId: 'a1', name: 'Hand', parentId: 'b1' }]));
    refuse.add('rig-bone-delete');
    onChange.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', "That didn't go through. Not yours."));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('brushes, sound and tweens', () => {
  it('keeps the brush you typed when it was not saved', async () => {
    refuse.add('brush-save'); refuse.add('brush-delete');
    render(<BrushPanel />);
    await screen.findByText('Nib');
    fireEvent.change(screen.getByPlaceholderText('Brush name'), { target: { value: 'Soft' } });
    for (const r of screen.getAllByRole('slider')) fireEvent.change(r, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save brush' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not yours.');
    expect(screen.getByPlaceholderText('Brush name')).toHaveValue('Soft');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    refuse.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Save brush' }));
    await waitFor(() => expect(screen.getByPlaceholderText('Brush name')).toHaveValue(''));
  });

  it('says when a soundtrack could not be removed', async () => {
    refuse.add('audio-track-remove');
    render(<AudioSyncPanel anim={anim} onChange={onChange} />);
    await screen.findByText('Drums');
    const row = screen.getByText('Drums').closest('li')!;
    fireEvent.click(row.querySelector('button')!);
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows the chosen easing and inserts tweened frames', async () => {
    const { container } = render(<TweenPanel anim={anim} onChange={onChange} />);
    const [a, b] = Array.from(container.querySelectorAll('canvas'));
    for (const c of [a, b]) {
      c.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 50 }) as DOMRect;
      fireEvent.click(c, { clientX: 10, clientY: 10 });
      if (c === a) { fireEvent.click(screen.getByRole('button', { name: 'Insert as frames' })); expect(screen.getByText(/same number of points/)).toBeInTheDocument(); }
      fireEvent.click(c, { clientX: 40, clientY: 20 });
    }
    fireEvent.click(screen.getByRole('button', { name: /Preview/ }));
    await screen.findByText('1-frame tween preview');
    expect(screen.getByLabelText('Easing')).toHaveValue('ease-in-out');
    fireEvent.change(screen.getByLabelText('Easing'), { target: { value: 'linear' } });
    expect(screen.getByLabelText('Easing')).toHaveValue('linear');
    fireEvent.click(screen.getByRole('button', { name: 'Insert as frames' }));
    expect(await screen.findByText('Inserted 8 tweened frames.')).toBeInTheDocument();
    expect(sent('tween-to-frames')[0]).toMatchObject({ fromPath: [[20, 20], [80, 40]], easing: 'linear', afterFrameId: 'f2' });
  });
});

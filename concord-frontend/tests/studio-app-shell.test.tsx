/**
 * The studio shell: it reopens the project named in the address, offers the
 * opener otherwise, and hands a song to break down to a fresh editor.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({
  loadProject: vi.fn(),
  resolveAudio: vi.fn(),
  setAudio: vi.fn(),
  resume: vi.fn(() => Promise.resolve()),
  toast: vi.fn(),
  editorProps: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/daw/persistence', () => ({ loadProject: h.loadProject, resolveAudio: h.resolveAudio }));
vi.mock('@/lib/daw/studio-api', () => ({ studioTransport: {}, browserLocalStore: {} }));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ setAudio: h.setAudio, resume: h.resume }) }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));
vi.mock('@/components/studio/daw/Opener', () => ({
  Opener: ({ opening, onOpenProject, onNew, onBreakdown }: { opening: string | null; onOpenProject: (id: string) => void; onNew: (p: unknown, audio: Map<string, unknown>) => void; onBreakdown: (f: File) => void }) => (
    <div data-testid="opener" data-opening={opening ?? ''}>
      <button onClick={() => onOpenProject('p1')}>open p1</button>
      <button onClick={() => onNew({ id: 'local_new', title: 'New song', tracks: [] }, new Map([['aud_rain', { channels: [], sampleRate: 1 }]]))}>new</button>
      <button onClick={() => onBreakdown(new File([new Uint8Array(4)], 'Naz x Demons.mp3', { type: 'audio/mpeg' }))}>breakdown</button>
    </div>
  ),
}));
vi.mock('@/components/studio/daw/Editor', () => ({
  LAST_PROJECT_KEY: 'concord-studio-last-project',
  StudioEditor: (props: Record<string, unknown>) => {
    h.editorProps.push(props);
    const p = props.initial as { title: string };
    return (
      <div data-testid="editor">
        {p.title}
        <button onClick={props.onBack as () => void}>back</button>
      </div>
    );
  },
}));

import { StudioApp } from '@/components/studio/daw/StudioApp';

const setUrl = (search: string) => window.history.replaceState(null, '', `/lenses/studio${search}`);

beforeEach(() => {
  vi.clearAllMocks();
  h.editorProps.length = 0;
  setUrl('');
  h.resolveAudio.mockResolvedValue({ audio: new Map(), missing: [] });
});

describe('StudioApp', () => {
  it('shows the opener when no project is named', async () => {
    render(<StudioApp />);
    expect(await screen.findByTestId('opener')).toBeTruthy();
    expect(h.loadProject).not.toHaveBeenCalled();
  });

  it('reopens the project in the address, loads its audio and says what was recovered or missing', async () => {
    setUrl('?project=p9');
    const audio = new Map([['a1', { sampleRate: 44100 }]]);
    h.loadProject.mockResolvedValue({ project: { id: 'p9', title: 'Late night', tracks: [] }, rev: 4, recovered: true });
    h.resolveAudio.mockResolvedValue({ audio, missing: ['a2', 'a3'] });
    render(<StudioApp />);
    expect(screen.getByRole('status', { name: 'Opening your session' })).toBeTruthy();
    expect((await screen.findByTestId('editor')).textContent).toMatch(/Late night/);
    expect(h.setAudio).toHaveBeenCalledWith('a1', audio.get('a1'));
    expect(h.toast).toHaveBeenCalledWith('info', expect.stringMatching(/Recovered/));
    expect(h.toast).toHaveBeenCalledWith('warning', expect.stringMatching(/^2 recordings/));
    expect(h.editorProps[0].initialRev).toBe(4);
    expect(h.editorProps[0].breakdown).toBeNull();
  });

  it('says so when a project can not be found or fails to open', async () => {
    render(<StudioApp />);
    h.loadProject.mockResolvedValueOnce(null);
    fireEvent.click(await screen.findByText('open p1'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'That project could not be found.'));
    expect(screen.getByTestId('opener')).toBeTruthy();

    h.loadProject.mockRejectedValueOnce(new Error('Network down'));
    fireEvent.click(screen.getByText('open p1'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'Network down'));

    h.loadProject.mockRejectedValueOnce('nope');
    fireEvent.click(screen.getByText('open p1'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'Could not open the project'));
  });

  it('opens a project with one missing recording', async () => {
    h.loadProject.mockResolvedValue({ project: { id: 'p1', title: 'Demo', tracks: [] }, rev: 1 });
    h.resolveAudio.mockResolvedValue({ audio: new Map(), missing: ['a1'] });
    render(<StudioApp />);
    fireEvent.click(await screen.findByText('open p1'));
    expect(await screen.findByTestId('editor')).toBeTruthy();
    expect(h.toast).toHaveBeenCalledWith('warning', expect.stringMatching(/^1 recording could/));
  });

  it('starts a new project and goes back to the opener, clearing the address', async () => {
    localStorage.setItem('concord-studio-last-project', 'p1');
    render(<StudioApp />);
    fireEvent.click(await screen.findByText('new'));
    expect((await screen.findByTestId('editor')).textContent).toMatch(/New song/);
    expect(h.resume).toHaveBeenCalled();
    expect(h.setAudio).toHaveBeenCalledWith('aud_rain', expect.anything());
    setUrl('?project=p1&room=mix');
    fireEvent.click(screen.getByText('back'));
    expect(await screen.findByTestId('opener')).toBeTruthy();
    expect(window.location.search).toBe('?room=mix');
    expect(localStorage.getItem('concord-studio-last-project')).toBeNull();
  });

  it('hands a song to break down to a new editor named after the file', async () => {
    render(<StudioApp />);
    fireEvent.click(await screen.findByText('breakdown'));
    expect((await screen.findByTestId('editor')).textContent).toMatch(/Naz x Demons/);
    const props = h.editorProps.at(-1)!;
    expect((props.breakdown as File).name).toBe('Naz x Demons.mp3');
    expect(props.initialRev).toBe(0);
    expect(h.resume).toHaveBeenCalled();
  });
});

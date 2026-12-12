/**
 * Share mix appears only where the browser can send files to other apps
 * (phones, a few desktop browsers). Elsewhere the dialog says so and gives
 * the way that works there.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShareMix, ShareMixNote } from '@/components/studio/daw/Dialogs';
import { canShareFiles } from '@/lib/daw/export-share';

const mix = { name: 'Song.wav', blob: new Blob([new Uint8Array(4)], { type: 'audio/wav' }) };

afterEach(() => { vi.unstubAllGlobals(); });

describe('sharing a rendered mix', () => {
  it('a desktop browser without file sharing gets the note, not a dead button', () => {
    vi.stubGlobal('navigator', { ...navigator, share: undefined, canShare: undefined });
    expect(canShareFiles([mix])).toBe(false);
    render(<ShareMixNote />);
    const note = screen.getByTestId('studio-export-share-note').textContent || '';
    expect(note).toMatch(/Share mix shows on phones/);
    expect(note).toMatch(/save the mix to your library/);
    expect(note).toMatch(/Sounds › My library/);
  });

  it('a phone gets Share mix, which opens the share sheet with the file', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share, canShare: () => true });
    expect(canShareFiles([mix])).toBe(true);
    render(<ShareMix mix={mix} title="Song" />);
    fireEvent.click(screen.getByTestId('studio-export-share'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const arg = share.mock.calls[0][0] as { files: File[]; title: string };
    expect(arg.title).toBe('Song');
    expect(arg.files[0].name).toBe('Song.wav');
  });
});

import { describe, expect, it, vi, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

vi.mock('@/lib/voice/piper-stream', () => ({ speakWithPiperOrFallback: vi.fn() }));
import { useConKayVoice } from './useConKayVoice';

const Voice = () => <p>{useConKayVoice({ enabled: false, muted: true, onFinalTranscript: () => {} }).supported ? 'Type, or talk' : 'Type instead'}</p>;
afterEach(() => { vi.unstubAllGlobals(); });

describe('the first picture of the page', () => {
  it('is the same from the server and in the browser, and only then says what is missing', async () => {
    vi.stubGlobal('window', undefined);
    const html = renderToString(<Voice />);
    vi.unstubAllGlobals();
    expect(html).toContain('Type, or talk');
    const box = document.createElement('div');
    box.innerHTML = html;
    const recovered = vi.fn();
    await act(async () => { hydrateRoot(box, <Voice />, { onRecoverableError: recovered }); });
    expect(recovered).not.toHaveBeenCalled();
    expect(box.textContent).toBe('Type instead'); // this browser has no microphone or speech
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { shrinkPhoto } from '@/lib/media/shrink-photo';

const pic = new File(['x'], 'a.png', { type: 'image/png' });
function browser(load: boolean, w = 4000, h = 2000) {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: vi.fn() }));
  vi.stubGlobal('Image', class { naturalWidth = w; naturalHeight = h; onload?: () => void; onerror?: () => void; set src(_: string) { queueMicrotask(() => (load ? this.onload?.() : this.onerror?.())); } });
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('shrinkPhoto', () => {
  it('fits the long side to 1280 and returns a JPEG', async () => {
    browser(true);
    const size: number[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (_i: unknown, _x: number, _y: number, w: number, h: number) => size.push(w, h) } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AA');
    expect(await shrinkPhoto(pic)).toBe('data:image/jpeg;base64,AA');
    expect(size).toEqual([1280, 640]);
  });
  it('refuses a file that is not a picture', async () => {
    await expect(shrinkPhoto(new File(['x'], 'a.txt', { type: 'text/plain' }))).rejects.toThrow('Choose a picture file.');
    browser(false);
    await expect(shrinkPhoto(pic)).rejects.toThrow('not a picture');
  });
});

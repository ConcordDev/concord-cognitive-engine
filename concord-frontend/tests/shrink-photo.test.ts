import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressImageBeforeUpload, shrinkPhoto } from '@/lib/media/shrink-photo';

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

describe('compressImageBeforeUpload', () => {
  const big = (type: string, name: string, head = '') => new File([head + 'x'.repeat(400_000)], name, { type, lastModified: 7 });
  /** What each kind of picture comes out as, in bytes. A kind left out is one this browser can't write. */
  function canvas(out: Record<string, number>, w = 4000, h = 3000) {
    browser(true, w, h);
    const size: number[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (_i: unknown, _x: number, _y: number, cw: number, ch: number) => size.push(cw, ch) } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => {
      const t = type && out[type] ? type : 'image/png';
      cb(new Blob(['y'.repeat(out[t] ?? 900_000)], { type: t }));
    });
    return size;
  }

  it('sends a phone photo as a smaller WebP, no longer than 2048', async () => {
    const size = canvas({ 'image/webp': 90_000 });
    const sent = await compressImageBeforeUpload(big('image/jpeg', 'IMG_1.HEIC.jpg'));
    expect([sent.name, sent.type, sent.size, sent.lastModified]).toEqual(['IMG_1.HEIC.webp', 'image/webp', 90_000, 7]);
    expect(size).toEqual([2048, 1536]);
  });
  it('never makes a picture larger than it was', async () => {
    const size = canvas({ 'image/webp': 90_000 }, 800, 600);
    await compressImageBeforeUpload(big('image/jpeg', 'a.jpg'));
    expect(size).toEqual([800, 600]);
  });
  it('writes JPEG where WebP is missing, but leaves a PNG whole', async () => {
    canvas({ 'image/jpeg': 120_000 });
    expect((await compressImageBeforeUpload(big('image/jpeg', 'a.jpg'))).name).toBe('a.jpg');
    expect((await compressImageBeforeUpload(big('image/jpeg', 'a.jpg'))).size).toBe(120_000);
    const png = big('image/png', 'logo.png');
    expect(await compressImageBeforeUpload(png)).toBe(png);
  });
  it('hands back the same file when shrinking is not wanted or does not help', async () => {
    canvas({ 'image/webp': 90_000 });
    for (const f of [pic, big('image/gif', 'a.gif'), big('image/webp', 'a.webp'), big('image/svg+xml', 'a.svg'), big('video/mp4', 'a.mp4'), big('application/pdf', 'a.pdf'), big('image/png', 'moving.png', '....acTL')]) {
      expect(await compressImageBeforeUpload(f)).toBe(f);
    }
    canvas({ 'image/webp': 500_000 });
    const tight = big('image/jpeg', 'tight.jpg');
    expect(await compressImageBeforeUpload(tight)).toBe(tight);
  });
  it('hands back the same file when the browser cannot open or draw it', async () => {
    const f = big('image/heic', 'a.heic');
    browser(false);
    expect(await compressImageBeforeUpload(f)).toBe(f);
    browser(true);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await compressImageBeforeUpload(f)).toBe(f);
  });
});

/** Shrink a picked photo in the browser before it is sent (long side 1280 px, JPEG). */
export async function shrinkPhoto(file: File): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('Choose a picture file.');
  return (await drawPhoto(file, 1280)).toDataURL('image/jpeg', 0.82);
}

const SHRINKS = new Set(['image/jpeg', 'image/png', 'image/heic', 'image/heif']);

/**
 * A smaller copy of a photo to post or attach (long side 2048 px, WebP, or JPEG
 * where the browser can't write WebP). Never stops an upload: anything that is
 * not a still photo, is already small, can't be read or would not get smaller
 * comes back as the same file. Not for places that keep originals or records.
 */
export async function compressImageBeforeUpload(file: File, { maxDimension = 2048, quality = 0.82, skipBelow = 300_000 } = {}): Promise<File> {
  if (!SHRINKS.has(file.type) || file.size <= skipBelow) return file;
  try {
    const png = file.type === 'image/png';
    // An animated PNG says so near its start; a canvas would keep only one frame.
    if (png && (await file.slice(0, 4096).text()).includes('acTL')) return file;
    const c = await drawPhoto(file, maxDimension);
    const write = (type: string) => new Promise<Blob | null>((done) => c.toBlob(done, type, quality));
    let blob = await write('image/webp');
    // A browser that can't write WebP hands back a PNG. JPEG has no see-through parts, so a PNG stays as it was.
    if (blob?.type !== 'image/webp') blob = png ? null : await write('image/jpeg');
    if (!blob || blob.size >= file.size) return file;
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    return new File([blob], name, { type: blob.type, lastModified: file.lastModified });
  } catch { return file; }
}

/** Draw a picked picture the way it is seen (the browser applies the camera's rotation), no longer than `max`. */
async function drawPhoto(file: File, max: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file is not a picture this browser can read.')); i.src = url; });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext('2d');
    if (!g) throw new Error('This browser cannot resize pictures.');
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

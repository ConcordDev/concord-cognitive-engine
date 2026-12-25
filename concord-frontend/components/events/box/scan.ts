/** Reads QR codes from a camera. Phones that can read them on their own do; the rest use jsQR. */
interface Detector { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type Maker = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

async function reader(): Promise<(v: HTMLVideoElement) => Promise<string | null>> {
  const Native = (globalThis as unknown as { BarcodeDetector?: Maker }).BarcodeDetector;
  const reads: string[] = (await Native?.getSupportedFormats?.().catch(() => [])) || [];
  if (Native && reads.includes('qr_code')) { const d = new Native({ formats: ['qr_code'] }); return async (v) => (await d.detect(v))[0]?.rawValue || null; }
  const { default: jsQR } = await import('jsqr'), sheet = document.createElement('canvas'), ink = sheet.getContext('2d', { willReadFrequently: true });
  return async (v) => {
    if (!ink || !v.videoWidth) return null; const scale = Math.min(1, 640 / v.videoWidth), w = sheet.width = Math.round(v.videoWidth * scale), h = sheet.height = Math.round(v.videoHeight * scale);
    ink.drawImage(v, 0, 0, w, h); return jsQR(ink.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}
/** Starts the camera on a video element. Each new code is passed on once until a few seconds have gone by. Returns a stop. */
export async function scan(video: HTMLVideoElement, onCode: (code: string) => void): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t open a camera. Type the code instead.');
  let stream: MediaStream; try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); } catch { throw new Error('The camera didn’t open. Allow it in your browser, or type the code instead.'); }
  let live = true, last = '', at = 0; const stop = () => { live = false; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  try {
    video.srcObject = stream; await video.play(); const read = await reader();
    const look = async () => { if (!live) return; const code = await read(video).catch(() => null); if (live && code && (code !== last || Date.now() - at > 4000)) { last = code; at = Date.now(); onCode(code); } if (live) setTimeout(() => void look(), 160); };
    void look(); return stop;
  } catch (e) { stop(); throw e; }
}

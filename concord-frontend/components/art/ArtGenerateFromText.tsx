'use client';

/**
 * Generate from Text — the art lens path to local-GPU FLUX.
 * Uses lensRun so a double-wrapped { ok, result } envelope still yields the
 * image. Walks nested result / url / imageB64 / image_b64 / png_b64.
 */

import { useCallback, useState } from 'react';
import { Download, Wand2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';

export type PickedArt = {
  url: string | null;
  provider?: string;
  watermark?: boolean;
  error?: string;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
}

function dataUrlFromB64(b64: unknown): string | null {
  if (typeof b64 !== 'string' || b64.length < 32) return null;
  if (b64.startsWith('data:image/')) return b64;
  return `data:image/png;base64,${b64}`;
}

/** Pull a displayable image out of a lens-run payload, however nested. */
export function pickGeneratedArt(node: unknown, depth = 0): PickedArt {
  if (depth > 6 || node == null) return { url: null };
  if (typeof node === 'string') {
    if (node.startsWith('data:image/') || /^https?:\/\//.test(node)) return { url: node };
    const trimmed = node.trim();
    if (!trimmed || trimmed.toLowerCase() === 'not found') return { url: null };
    return { url: null, error: trimmed.slice(0, 280) };
  }
  const r = asRecord(node);
  if (!r) return { url: null };
  const provider = typeof r.provider === 'string' ? r.provider : undefined;
  const watermark = typeof r.watermark === 'boolean' ? r.watermark : undefined;
  const err =
    (typeof r.error === 'string' && r.error) ||
    (typeof r.reason === 'string' && r.reason) ||
    undefined;
  const direct =
    (typeof r.url === 'string' && (r.url.startsWith('data:image/') || /^https?:\/\//.test(r.url)) ? r.url : null) ||
    dataUrlFromB64(r.imageB64) ||
    dataUrlFromB64(r.image_b64) ||
    dataUrlFromB64(r.png_b64);
  if (direct) return { url: direct, provider, watermark };
  if ('result' in r && r.result != null) {
    const inner = pickGeneratedArt(r.result, depth + 1);
    return {
      url: inner.url,
      provider: inner.provider || provider,
      watermark: inner.watermark ?? watermark,
      error: inner.error || (inner.url ? undefined : err),
    };
  }
  if (r.ok === false) {
    return { url: null, provider, watermark, error: err || 'Generation failed' };
  }
  return { url: null, provider, watermark, error: err };
}

export function ArtGenerateFromText({ compact = false, artworkId, onPlaced }: {
  compact?: boolean;
  /** Current canvas. When given, the image is placed on it as a layer (edit-back); otherwise the image is returned only. */
  artworkId?: string;
  /** Called with the placed layer when the image lands on the canvas. */
  onPlaced?: (layer: { id: string; name: string; artworkId: string }) => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('');
  const [seed, setSeed] = useState('');
  const [size, setSize] = useState('medium');
  const [aspect, setAspect] = useState('1:1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [art, setArt] = useState<PickedArt | null>(null);
  const [placed, setPlaced] = useState<{ id: string; name: string } | null>(null);

  const generate = useCallback(async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setArt(null);
    setPlaced(null);
    try {
      const seedNum = seed.trim() === '' ? null : Number(seed);
      const res = await lensRun('art', 'generate', {
        prompt: text,
        type: 'text-to-image',
        ...(style ? { style } : {}),
        ...(seedNum != null && Number.isFinite(seedNum) ? { seed: seedNum } : {}),
        size,
        aspect,
        ...(artworkId ? { artworkId } : {}),
      });
      const data = res.data;
      if (!data?.ok) {
        const msg = data?.error || 'Generation failed';
        setError(msg === 'not found' || msg === 'unknown_macro'
          ? `Art generate unavailable (${msg}). The image service did not return a picture.`
          : msg);
        return;
      }
      const picked = pickGeneratedArt(data.result);
      if (!picked.url) {
        setError(picked.error && picked.error.toLowerCase() !== 'not found'
          ? picked.error
          : 'The art service answered without an image. No picture to show.');
        return;
      }
      setArt(picked);
      const layer = (data.result as { layer?: { id: string; name: string; artworkId: string } } | null)?.layer;
      if (layer?.id) {
        setPlaced({ id: layer.id, name: layer.name });
        onPlaced?.(layer);
      } else if (artworkId && (data.result as { layerError?: string } | null)?.layerError) {
        setError(`Generated, but the image did not land on the canvas: ${(data.result as { layerError: string }).layerError}. You can still download it.`);
      }
      const wm = picked.watermark === false ? 'watermark off' : picked.watermark === true ? 'watermark on' : null;
      useUIStore.getState().addToast({
        type: 'success',
        message: ['Art ready', picked.provider, wm, layer?.id ? 'placed on canvas' : null].filter(Boolean).join(' · '),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed');
    } finally {
      setBusy(false);
    }
  }, [prompt, busy, style, seed, size, aspect, artworkId, onPlaced]);

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3 rounded-xl border border-[color:var(--at-rule)] bg-[var(--at-sunk)] p-4'}>
      {!compact && (
        <div>
          <h3 className="text-sm font-semibold text-[color:var(--at-ink)]">Generate from Text</h3>
          <p className="text-xs text-[color:var(--at-muted)] mt-0.5">Local GPU image. The picture renders here when the service returns one.</p>
        </div>
      )}
      <input
        type="text"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void generate(); }}
        placeholder="Describe artwork to generate..."
        aria-label="Artwork prompt"
        className="w-full px-3 py-2 bg-[var(--at-gesso)] border border-[color:var(--at-rule-2)] rounded-lg text-xs text-[color:var(--at-ink)] placeholder:text-[color:var(--at-faint)] focus:outline-none focus:border-[color:var(--at-accent)]"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="block text-[10px] text-[color:var(--at-muted)] mb-0.5">Style</span>
          <select
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            aria-label="Style"
            className="w-full px-2 py-1.5 bg-[var(--at-gesso)] border border-[color:var(--at-rule-2)] rounded-lg text-xs text-[color:var(--at-ink)] focus:outline-none focus:border-[color:var(--at-accent)]"
          >
            <option value="">None</option>
            {['Impressionism', 'Realism', 'Abstract Expressionism', 'Minimalism', 'Pop Art', 'Baroque', 'Art Nouveau', 'Cubism', 'Surrealism', 'Watercolor'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-[10px] text-[color:var(--at-muted)] mb-0.5">Seed (blank = random)</span>
          <input
            type="text"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            inputMode="numeric"
            placeholder="Random"
            aria-label="Seed"
            className="w-full px-2 py-1.5 bg-[var(--at-gesso)] border border-[color:var(--at-rule-2)] rounded-lg text-xs text-[color:var(--at-ink)] placeholder:text-[color:var(--at-faint)] focus:outline-none focus:border-[color:var(--at-accent)]"
          />
        </label>
        <label className="block">
          <span className="block text-[10px] text-[color:var(--at-muted)] mb-0.5">Size</span>
          <select
            value={size}
            onChange={(e) => setSize(e.target.value)}
            aria-label="Size"
            className="w-full px-2 py-1.5 bg-[var(--at-gesso)] border border-[color:var(--at-rule-2)] rounded-lg text-xs text-[color:var(--at-ink)] focus:outline-none focus:border-[color:var(--at-accent)]"
          >
            <option value="small">Small (512)</option>
            <option value="medium">Medium (768)</option>
            <option value="large">Large (1024)</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-[10px] text-[color:var(--at-muted)] mb-0.5">Aspect</span>
          <select
            value={aspect}
            onChange={(e) => setAspect(e.target.value)}
            aria-label="Aspect ratio"
            className="w-full px-2 py-1.5 bg-[var(--at-gesso)] border border-[color:var(--at-rule-2)] rounded-lg text-xs text-[color:var(--at-ink)] focus:outline-none focus:border-[color:var(--at-accent)]"
          >
            <option value="1:1">Square 1:1</option>
            <option value="16:9">Landscape 16:9</option>
            <option value="9:16">Portrait 9:16</option>
            <option value="4:3">Landscape 4:3</option>
            <option value="3:2">Landscape 3:2</option>
          </select>
        </label>
      </div>
      {artworkId && (
        <p className="text-[10px] text-[color:var(--at-muted)] px-1">The image lands on this canvas as a layer, so you can draw on it and move it — not just download it.</p>
      )}
      <button
        type="button"
        onClick={() => void generate()}
        disabled={busy || !prompt.trim()}
        className="w-full flex items-center gap-2 px-3 py-2 bg-[var(--at-accent)] text-[color:var(--at-accent-text)] rounded-lg text-xs hover:bg-[var(--at-accent)] disabled:opacity-50"
      >
        {busy ? (
          <span className="w-4 h-4 border-2 border-[color:var(--at-accent)] border-t-transparent rounded-full animate-spin" />
        ) : (
          <Wand2 className="w-4 h-4" />
        )}
        {busy ? 'Generating...' : 'Generate from Text'}
      </button>
      {error && <p className="text-xs text-[color:var(--at-bad)] px-1">{error}</p>}
      {art?.url && (
        <div className="p-2 rounded-lg bg-[var(--at-accent)] border border-[color:var(--at-accent)] space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art.url} alt="Generated art" className="w-full rounded-md border border-[color:var(--at-rule-2)]" />
          <p className="text-[10px] text-[color:var(--at-muted)]">
            {art.provider || 'image'}
            {art.watermark === false ? ' · watermark false' : art.watermark === true ? ' · watermark true' : ''}
          </p>
          {placed && (
            <p className="text-[10px] text-[color:var(--at-ink)]">Placed on canvas as layer “{placed.name}” — draw on it, move it, or paint over it.</p>
          )}
          <button
            type="button"
            onClick={() => {
              const a = document.createElement('a');
              a.href = art.url!;
              a.download = 'ai-art.png';
              a.click();
            }}
            className="flex items-center gap-1 px-2 py-1 text-xs text-[color:var(--at-accent-text)] hover:bg-[var(--at-accent)] rounded"
          >
            <Download className="w-3 h-3" /> Download
          </button>
        </div>
      )}
    </div>
  );
}

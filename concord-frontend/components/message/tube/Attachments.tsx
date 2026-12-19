'use client';

import { useEffect, useState } from 'react';
import { FileText, Download, Image as ImageIcon, Music, Film, Package } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

export interface Attachment {
  kind: 'file' | 'dtu';
  id: string;
  name?: string;
  fileKind?: string;
  sizeBytes?: number;
  mimeType?: string;
  title?: string;
}

export function fmtBytes(n = 0): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const ICON: Record<string, typeof FileText> = { image: ImageIcon, audio: Music, video: Film, document: FileText };

/** A file or DTU that was sent with a message. Files keep the name they were uploaded with. */
export function AttachmentCard({ a, channelId }: { a: Attachment; channelId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const isAudio = a.kind === 'file' && a.fileKind === 'audio' && (a.sizeBytes ?? 0) <= 6 * 1024 * 1024;
  const isImage = a.kind === 'file' && a.fileKind === 'image' && (a.sizeBytes ?? 0) <= 2 * 1024 * 1024;

  useEffect(() => {
    if (!isImage && !isAudio) return;
    let live = true;
    void lensRun('message', 'file-get', { channelId, id: a.id }).then((r) => {
      if (live && r.data?.ok) setSrc(r.data.result?.file?.dataUrl || r.data.result?.file?.url || null);
    }).catch(() => {});
    return () => { live = false; };
  }, [isImage, isAudio, channelId, a.id]);

  async function download() {
    const r = await lensRun('message', 'file-get', { channelId, id: a.id });
    const f = r.data?.result?.file;
    const href = f?.dataUrl || f?.url;
    if (!href) return;
    const link = document.createElement('a');
    link.href = href; link.download = a.name || 'file'; link.rel = 'noopener';
    document.body.appendChild(link); link.click(); link.remove();
  }

  if (a.kind === 'dtu') {
    return (
      <a className="tube-attach" href={`/dtu/${encodeURIComponent(a.id)}`} data-kind="dtu">
        <Package size={18} aria-hidden />
        <span className="tube-attach-main"><strong>{a.title || 'A DTU'}</strong><small>DTU · open</small></span>
      </a>
    );
  }
  if (isAudio) {
    return (
      <div className="tube-attach" data-kind="audio">
        <Music size={18} aria-hidden />
        <span className="tube-attach-main"><strong>{a.name}</strong><small>{fmtBytes(a.sizeBytes)}</small></span>
        {src ? <audio controls src={src} aria-label={`Play ${a.name}`} style={{ width: '100%' }} /> : <small>Loading…</small>}
      </div>
    );
  }
  const Icon = ICON[a.fileKind || ''] || FileText;
  return (
    <div className="tube-attach" data-kind="file">
      {isImage && src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={a.name || 'Image'} className="tube-attach-img" />
      ) : (
        <Icon size={18} aria-hidden />
      )}
      <span className="tube-attach-main"><strong>{a.name}</strong><small>{fmtBytes(a.sizeBytes)}</small></span>
      <button type="button" className="tube-chip" onClick={download} aria-label={`Download ${a.name}`}><Download size={14} aria-hidden /></button>
    </div>
  );
}

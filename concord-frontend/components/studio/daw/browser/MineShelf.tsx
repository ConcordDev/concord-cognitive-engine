'use client';

import { useEffect, useRef, useState } from 'react';
import { Copy, Download, Link2, Loader2, Music2, Share2, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MUSIC_FILE_ACCEPT } from '@/lib/daw/music-filter';
import { browseMusicLibrary, type LibraryItem } from '@/lib/daw/studio-api';
import { canShareFiles, downloadBlob, fetchLibraryFile, shareFiles } from '@/lib/daw/export-share';
import { createSoundLink, listSoundLinks, soundLinkUrl, stopSoundLink, type SoundLink } from '@/lib/daw/share-links';
import { showToast } from '@/components/common/Toasts';
import { DRAG_TYPE, Nothing } from './rows';

/** Kinds that can actually be placed on the timeline (audio decode or MIDI import). */
const PLACEABLE: ReadonlySet<string> = new Set(['audio', 'loop', 'stem', 'sample', 'midi']);

/** Only items that carry a file and land on the timeline when clicked or dragged. */
export function placeableItems(items: LibraryItem[]): LibraryItem[] {
  return items.filter((i) => !!i.url && PLACEABLE.has(i.kind));
}

/** Your own files: bring them in here, and find every import, saved mix and stem again. */
export function MineShelf({ query, onPlace, onImportFiles, importing }: { query: string; onPlace: (item: LibraryItem) => void; onImportFiles: (files: File[]) => void; importing: boolean }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [links, setLinks] = useState<Map<string, SoundLink>>(new Map());
  const fileRef = useRef<HTMLInputElement>(null);
  // Loads each time the shelf opens, so a mix just saved from Export shows up.
  useEffect(() => {
    let alive = true;
    void browseMusicLibrary().then((mine) => { if (alive) setItems(placeableItems(mine)); });
    void listSoundLinks().then((l) => { if (alive) setLinks(l); });
    return () => { alive = false; };
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (items || []).filter((i) => !q || i.title.toLowerCase().includes(q));
  return (
    <>
      <div className="p-2">
        <button onClick={() => fileRef.current?.click()} disabled={importing} className="bo-crate flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left" data-testid="studio-import">
          {importing ? <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-[var(--bo-amber)]" aria-hidden /> : <Upload className="h-4 w-4 flex-shrink-0 text-[var(--bo-amber)]" aria-hidden />}
          <span className="min-w-0">
            <span className="block text-xs text-[var(--bo-text)]">{importing ? 'Importing…' : 'Import your files'}</span>
            <span className="block text-[10px] text-[var(--bo-muted)]">WAV, AIFF, FLAC, MP3, M4A, OGG, MIDI</span>
          </span>
        </button>
        <input ref={fileRef} type="file" multiple accept={MUSIC_FILE_ACCEPT} className="hidden" aria-label="Import audio or MIDI files" onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) onImportFiles(f); }} />
      </div>
      {items === null ? (
        <Nothing><span role="status" className="flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading your sounds…</span></Nothing>
      ) : shown.length ? (
        <div className="p-1">
          {shown.map((i) => (
            <LibraryRow
              key={`${i.kind}-${i.id}`}
              item={i}
              onPlace={onPlace}
              link={links.get(i.id) || null}
              onLinkChange={(l) => setLinks((m) => { const n = new Map(m); if (l) n.set(i.id, l); else n.delete(i.id); return n; })}
            />
          ))}
        </div>
      ) : (
        <Nothing>{q && items.length ? 'None of your files match that.' : 'Your audio and MIDI files appear here: imports, saved mixes and stems from your Concord library. You can also drop files straight onto the timeline.'}</Nothing>
      )}
    </>
  );
}

/** A sound from the user's library: click or drag to place it, or download or share its file. */
export function LibraryRow({ item, onPlace, link = null, onLinkChange }: {
  item: LibraryItem;
  onPlace: (item: LibraryItem) => void;
  /** This sound's live public link, if it has one. */
  link?: SoundLink | null;
  onLinkChange?: (link: SoundLink | null) => void;
}) {
  const [working, setWorking] = useState<'download' | 'share' | 'link' | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const url = link ? soundLinkUrl(link.token) : null;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('success', 'Link copied. Anyone with it can listen and download this sound.');
    } catch {
      showToast('info', 'Copy the link from the box below.');
    }
  };
  const toggleLink = async () => {
    if (link) { setLinkOpen((o) => !o); return; }
    setWorking('link');
    try {
      const made = await createSoundLink(item.id);
      onLinkChange?.(made);
      setLinkOpen(true);
      await copy(soundLinkUrl(made.token));
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Could not make a link');
    } finally {
      setWorking(null);
    }
  };
  const stop = async () => {
    if (!link) return;
    setWorking('link');
    try {
      await stopSoundLink(link.token);
      onLinkChange?.(null);
      setLinkOpen(false);
      showToast('success', `Stopped sharing "${item.title}". The old link no longer opens.`);
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Could not stop the link');
    } finally {
      setWorking(null);
    }
  };
  const get = async (what: 'download' | 'share') => {
    setWorking(what);
    try {
      const file = await fetchLibraryFile(item);
      if (what === 'download') { downloadBlob(file.name, file.blob); return; }
      if (!canShareFiles([file])) {
        downloadBlob(file.name, file.blob);
        showToast('info', 'This browser can’t share files, so it was downloaded instead.');
        return;
      }
      await shareFiles([file], item.title);
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Could not get that file');
    } finally {
      setWorking(null);
    }
  };
  const iconBtn = 'rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-white disabled:opacity-50';
  return (
    <div className="rounded hover:bg-white/5" data-testid="studio-library-row">
    <div className="group flex w-full items-center gap-1">
      <button
        draggable
        onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ type: 'library', item }))}
        onClick={() => onPlace(item)}
        title="Click to place at the playhead, or drag onto a track"
        data-testid="studio-browser-sound"
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs text-zinc-300"
      >
        <Music2 className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
        <span className="flex-1 truncate">{item.title}</span>
        <span className="text-[9px] uppercase text-zinc-600">{item.kind}{item.bpm ? ` · ${item.bpm}` : ''}</span>
      </button>
      {item.url && (
        <>
          <button onClick={() => void get('download')} disabled={!!working} className={iconBtn} aria-label={`Download ${item.title}`} title="Download the file" data-testid="studio-library-download">
            {working === 'download' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
          </button>
          <button onClick={() => void get('share')} disabled={!!working} className={iconBtn} aria-label={`Share ${item.title}`} title="Send to your phone or another app" data-testid="studio-library-share">
            {working === 'share' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />}
          </button>
          <button
            onClick={() => void toggleLink()}
            disabled={!!working}
            className={cn(iconBtn, link && 'text-emerald-300')}
            aria-label={`Public link for ${item.title}`}
            aria-pressed={!!link}
            aria-expanded={linkOpen}
            title={link ? 'Shared by link: show or stop the link' : 'Make a link anyone can open'}
            data-testid="studio-library-link"
          >
            {working === 'link' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
          </button>
        </>
      )}
    </div>
    {linkOpen && link && url && (
      <div className="space-y-1 px-2 pb-2 text-[10px] text-zinc-400" data-testid="studio-library-link-panel">
        <div className="flex items-center gap-1">
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={`Link for ${item.title}`} className="min-w-0 flex-1 rounded bg-black/40 px-1.5 py-1 text-[10px] text-zinc-200" />
          <button onClick={() => void copy(url)} className={iconBtn} aria-label="Copy link"><Copy className="h-3 w-3" /></button>
        </div>
        <p className="leading-relaxed">Anyone with this link can listen and download, no account needed. It stops working if you stop sharing, sell the sound or delete it.</p>
        <button onClick={() => void stop()} disabled={!!working} className="rounded bg-white/10 px-2 py-1 text-[10px] text-zinc-200 hover:bg-red-500/30 disabled:opacity-50" data-testid="studio-library-link-stop">Stop sharing</button>
      </div>
    )}
    </div>
  );
}

'use client';

/** Take references out: a file any reference manager reads, or a formatted list. */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensDialog, lensPrimary, lensQuiet } from '@/components/lens-kit';
import { call, download } from './data';
import { CITE_STYLES } from './Margin';
import type { Scope } from './LibraryRail';

type Format = 'bibtex' | 'ris' | 'csljson' | 'list';
const FORMATS: { id: Format; name: string; why: string }[] = [
  { id: 'bibtex', name: 'BibTeX (.bib)', why: 'LaTeX, Overleaf, Zotero' }, { id: 'ris', name: 'RIS (.ris)', why: 'EndNote, Mendeley, Zotero' },
  { id: 'csljson', name: 'CSL JSON (.json)', why: 'Pandoc, Zotero' }, { id: 'list', name: 'Reference list', why: 'Paste into Word or Google Docs' },
];

export function ExportLibrary({ open, onClose, scope, scopeName, chosen }: { open: boolean; onClose: () => void; scope: Scope; scopeName: string; chosen: Set<string> | null }) {
  const [format, setFormat] = useState<Format>('bibtex');
  const [style, setStyle] = useState('apa');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const which = chosen?.size ? { ids: [...chosen] } : scope.kind === 'collection' ? { collectionId: scope.id } : scope.kind === 'tag' ? { tag: scope.id } : {};
  const list = useQuery({
    queryKey: ['research', 'list', style, which], enabled: open && format === 'list', gcTime: 0,
    queryFn: async () => { const r = await call<{ bibliography: string }>('bibliography-build', { style, ...which }); if (!r.ok || !r.result) throw new Error(r.error); return r.result.bibliography; },
  });
  const save = async () => {
    setError(null);
    if (format === 'list') { try { await navigator.clipboard.writeText(list.data || ''); setCopied(true); } catch { setError('Your browser blocked copying. Select the text instead.'); } return; }
    const r = await call<{ filename: string; mime: string; content: string }>('library-export', { format, ...which });
    if (!r.ok || !r.result) { setError(r.error || 'The file couldn’t be made.'); return; }
    download(r.result.filename, r.result.mime, r.result.content); onClose();
  };
  const of = chosen?.size ? `${chosen.size} chosen ${chosen.size === 1 ? 'source' : 'sources'}` : scope.kind === 'collection' || scope.kind === 'tag' ? `“${scopeName}”` : 'your whole library';
  return (
    <LensDialog open={open} onClose={onClose} title={`Export ${of}`} className="rs-dialog"
      footer={<><button type="button" className={lensQuiet} onClick={onClose}>Cancel</button><button type="button" className={lensPrimary} disabled={format === 'list' && !list.data} onClick={() => void save()}>{format === 'list' ? (copied ? 'Copied' : 'Copy the list') : 'Download'}</button></>}>
      <fieldset className="rs-choices"><legend className="sr-only">Kind of file</legend>
        {FORMATS.map((f) => <label key={f.id}><input type="radio" name="rs-format" checked={format === f.id} onChange={() => { setFormat(f.id); setCopied(false); }} /><span><strong>{f.name}</strong> {f.why}</span></label>)}
      </fieldset>
      {format === 'list' ? (
        <>
          <label className="rs-area">Style<select value={style} onChange={(e) => { setStyle(e.target.value); setCopied(false); }}>{CITE_STYLES.filter((s) => s.id !== 'bibtex' && s.id !== 'ris').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          {list.isError ? <p role="alert" className="rs-bad">{list.error.message}</p> : <pre className="rs-citation rs-listing" tabIndex={0} aria-label="Reference list">{list.data || ' '}</pre>}
        </>
      ) : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </LensDialog>
  );
}

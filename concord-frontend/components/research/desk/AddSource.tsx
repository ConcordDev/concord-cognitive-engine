'use client';

/** Add a source: paste its link, drop in PDFs, bring a reference file, or type it in. */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LensDialog, LensField, LensForm, lensPrimary, lensQuiet } from '@/components/lens-kit';
import { call, checkSource, looksLikeIdentifier, lookupError, putSource, uploadPdf, type Source, type Work } from './data';
import { firstPageText, identifiersIn, titleIsOnPage } from './pdf';
import { refreshLibrary } from './SearchPane';

const FILES = '.pdf,.bib,.bibtex,.ris,.nbib,.rdf,.json,application/pdf';
const MAX_TEXT = 5 * 1024 * 1024;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Which paper a PDF is, from the DOI or arXiv number on its first page. */
async function recognise(file: File): Promise<Work | null> {
  const text = await firstPageText(file);
  for (const identifier of identifiersIn(text)) {
    const r = await call<{ work: Work }>('academic-resolve-import', { identifier, preview: true });
    if (r.ok && r.result?.work && titleIsOnPage(r.result.work.title, text)) return r.result.work;
  }
  return null;
}

/** Bring files in, saying what happened to each. Used by the dialog and by dropping files on the desk. */
export async function bringIn(files: File[], qc: ReturnType<typeof useQueryClient>, onSay: (line: string) => void): Promise<string | null> {
  let last: string | null = null;
  for (const file of files) {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      onSay(`Uploading ${file.name}`);
      const known = await recognise(file);
      const title = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled PDF';
      const r = known ? await call<{ reference: Source; duplicate?: boolean }>('academic-import', { work: known }) : await call<{ reference: Source; duplicate?: boolean }>('reference-add', { title, type: 'article' });
      if (!r.ok || !r.result) { onSay(`${file.name}: ${r.error || 'not added'}`); continue; }
      const { reference, duplicate } = r.result;
      const said = await uploadPdf(reference.id, file);
      if (said) { if (!duplicate) await call('reference-delete', { id: reference.id }); onSay(`${file.name}: ${said}`); continue; }
      last = reference.id;
      if (known) void checkSource(qc, reference.id);
      onSay(known ? `${file.name} is “${known.title}”. It’s in your library.` : `${file.name} is in your library. Concord couldn’t tell which paper it is, so add its DOI with Edit.`);
    } else if (file.size > MAX_TEXT) onSay(`${file.name} is too big. Split it into files under 5 MB.`);
    else {
      onSay(`Reading ${file.name}`);
      const r = await call<{ added: number; duplicates: number; skipped: { reason: string }[]; references: Source[] }>('library-import', { content: await file.text() });
      if (!r.ok || !r.result) { onSay(`${file.name}: ${r.error || 'couldn’t be read'}`); continue; }
      const { added, duplicates, skipped, references } = r.result;
      last = references?.[0]?.id || last;
      if (!added && !duplicates && skipped.length === 1 && skipped[0].reason !== 'No title.') { onSay(`${file.name}: ${skipped[0].reason}`); continue; }
      onSay([`${file.name}: ${many(added, 'source')} added`, duplicates ? `${many(duplicates, 'was', 'were')} already here` : '', skipped.length ? `${many(skipped.length, 'entry', 'entries')} had no title and ${skipped.length === 1 ? 'was' : 'were'} left out` : ''].filter(Boolean).join(', '));
    }
  }
  await refreshLibrary(qc);
  return last;
}

const BLANK = { title: '', authors: '', year: '', journal: '', url: '' };

export function AddSource({ open, onClose, onAdded, start = '' }: { open: boolean; onClose: () => void; onAdded: (id: string) => void; start?: string }) {
  const qc = useQueryClient();
  const [link, setLink] = useState(start);
  const [said, setSaid] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [byHand, setByHand] = useState(false);
  const [f, setF] = useState(BLANK);

  const paste = async () => {
    const identifier = link.trim();
    if (!looksLikeIdentifier(identifier)) { setError('That isn’t a DOI or an arXiv link. Search for the paper by its title instead, or enter it by hand.'); return; }
    setBusy(true); setError(null);
    const r = await call<{ reference: Source }>('academic-resolve-import', { identifier });
    setBusy(false);
    if (!r.ok || !r.result?.reference) { setError(lookupError(r.error)); return; }
    putSource(qc, r.result.reference); setLink(''); onAdded(r.result.reference.id);
  };
  const files = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); setError(null); setSaid([]);
    const id = await bringIn([...list], qc, (line) => setSaid((s) => [...s.filter((x) => !/^(Uploading|Reading) /.test(x)), line]));
    setBusy(false);
    if (id && list.length === 1) onAdded(id);
  };
  const write = async () => {
    if (!f.title.trim()) { setError('A source needs a title.'); return; }
    setBusy(true); setError(null);
    const r = await call<{ reference: Source }>('reference-add', { ...f, year: f.year.trim() || null });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'It wasn’t added.'); return; }
    putSource(qc, r.result.reference); void checkSource(qc, r.result.reference.id); setF(BLANK); onAdded(r.result.reference.id);
  };

  return (
    <LensDialog open={open} onClose={onClose} title="Add a source" className="rs-dialog">
      {byHand ? (
        <LensForm onSubmit={() => void write()} error={error}>
          <LensField label="Title" required value={f.title} onChange={(title) => setF({ ...f, title })} />
          <LensField label="Authors, separated by semicolons" value={f.authors} onChange={(authors) => setF({ ...f, authors })} />
          <div className="rs-pair"><LensField label="Year" value={f.year} onChange={(year) => setF({ ...f, year })} /><LensField label="Journal, publisher or site" value={f.journal} onChange={(journal) => setF({ ...f, journal })} /></div>
          <LensField label="Link" value={f.url} onChange={(url) => setF({ ...f, url })} />
          <div className="rs-row"><button type="submit" className={lensPrimary} disabled={busy}>{busy ? 'Adding' : 'Add it'}</button><button type="button" className={lensQuiet} onClick={() => { setByHand(false); setError(null); }}>Back</button></div>
        </LensForm>
      ) : (
        <div className="rs-add">
          <LensForm onSubmit={() => void paste()} error={error}>
            <LensField label="DOI or arXiv link" placeholder="10.1038/nature16961" value={link} onChange={setLink} />
            <button type="submit" className={lensPrimary} disabled={busy || !link.trim()}>{busy && !said.length ? 'Looking it up' : 'Find and add'}</button>
          </LensForm>
          <label className="rs-drop rs-file" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void files(e.dataTransfer.files); }}>
            <strong>Choose files, or drop them here</strong>
            <span>PDFs, or a library exported from Zotero, Mendeley or EndNote (.bib, .ris, .rdf or .json)</span>
            <input type="file" multiple accept={FILES} disabled={busy} onChange={(e) => { void files(e.target.files).then(() => undefined); }} />
          </label>
          {said.length ? <ul className="rs-list" role="status">{said.map((s, i) => <li key={i}>{s}</li>)}</ul> : null}
          <button type="button" className="rs-link" onClick={() => { setByHand(true); setError(null); }}>Enter it by hand</button>
        </div>
      )}
    </LensDialog>
  );
}

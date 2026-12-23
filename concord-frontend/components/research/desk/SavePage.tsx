'use client';

/** A page sent here by the browser button. It shows what was found and adds nothing until you say so. */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LensDialog, lensPrimary, lensQuiet } from '@/components/lens-kit';
import { call, checkSource, putSource, type Source } from './data';

const FIELDS = ['doi', 'arxiv', 'title', 'authors', 'year', 'journal', 'volume', 'issue', 'pages', 'abstract', 'url', 'type'] as const;
export type Page = Partial<Record<(typeof FIELDS)[number], string>>;
const KEEP = 'concord:research:save';

/** The site a web address is on, or null when it isn't a web address. */
const hostOf = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : null; } catch { return null; } };

/** Any site can write this address, so only known fields, as plain text, are taken from it. */
export function readPage(hash: string): Page | null {
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(hash.replace(/^#/, ''))); if (!raw || typeof raw !== 'object') return null;
    const page: Page = {};
    for (const f of FIELDS) { const v = (raw as Record<string, unknown>)[f]; if (typeof v === 'string' && v.trim()) page[f] = v.trim().slice(0, f === 'abstract' ? 4000 : 3000); }
    if (page.url && !hostOf(page.url)) delete page.url;
    return page.title || page.doi || page.arxiv || page.url ? page : null;
  } catch { return null; }
}

/** Take the page out of the address. A copy is kept for this tab, so signing in first doesn't lose it. */
export function takePage(): Page | null {
  const here = readPage(window.location.hash);
  try {
    if (here) { window.sessionStorage.setItem(KEEP, JSON.stringify(here)); return here; }
    return readPage(encodeURIComponent(window.sessionStorage.getItem(KEEP) || ''));
  } catch { return here; }
}
const done = () => { try { window.sessionStorage.removeItem(KEEP); } catch { /* storage is off */ } };

type Out = { onClose: () => void; onSaved: (id: string) => void };
/** Reads the page from the address once, in the browser. */
export function SaveFromAddress(props: Out) {
  const [page] = useState(takePage);
  return page ? <SavePage page={page} {...props} /> : null;
}

export function SavePage({ page, onClose, onSaved }: { page: Page } & Out) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const site = page.url ? hostOf(page.url)?.replace(/^www\./, '') || null : null;
  const linked = site && /(?:^|\.)(?:doi|arxiv)\.org$/i.test(site) ? page.url : null;
  const save = async () => {
    setBusy(true); setError(null);
    const identifier = page.doi || page.arxiv || linked;
    const looked = identifier ? await call<{ reference: Source }>('academic-resolve-import', { identifier }) : null;
    // The paper databases didn't have it, or didn't answer: keep what the page said about itself.
    const r = looked?.ok && looked.result?.reference ? looked : await call<{ reference: Source }>('reference-add', { title: page.title || page.url || page.doi, authors: page.authors, year: page.year, journal: page.journal || site, volume: page.volume, issue: page.issue, pages: page.pages, doi: page.doi, url: page.url, abstract: page.abstract, type: page.type || 'webpage' });
    setBusy(false);
    if (!r.ok || !r.result?.reference) { setError(r.error || 'It wasn’t saved. Try again.'); return; }
    const { reference } = r.result; putSource(qc, reference); if (!reference.check && reference.doi) void checkSource(qc, reference.id);
    done(); onSaved(reference.id);
  };
  const close = () => { done(); onClose(); };
  return (
    <LensDialog open onClose={close} title="Save this page" className="rs-dialog"
      footer={<><button type="button" className={lensQuiet} onClick={close}>Don&rsquo;t save</button><button type="button" className={lensPrimary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : 'Save to your library'}</button></>}>
      <div className="rs-found-page">
        <p className="rs-strong">{page.title || page.doi || page.arxiv || page.url}</p>
        {page.authors ? <p>{page.authors}</p> : null}
        <p className="rs-meta">{[page.journal || site, page.year, page.doi ? `DOI ${page.doi}` : page.arxiv ? `arXiv ${page.arxiv}` : null].filter(Boolean).join(', ')}</p>
        <p>{page.doi || page.arxiv || linked ? 'Concord will look it up and fill in the rest.' : 'This page didn’t give a DOI, so it’s saved as a web page. You can edit it after.'}</p>
      </div>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </LensDialog>
  );
}

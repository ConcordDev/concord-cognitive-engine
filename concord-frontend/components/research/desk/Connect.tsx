'use client';

/** Research outside Concord: Word, Google Docs and a save button for the browser. */

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LensDialog } from '@/components/lens-kit';
import { call, when } from './data';

interface Key { id: string; name: string; createdAt: string; lastUsedAt: string | null }
const KEYS = ['research', 'writer-keys'] as const;
const PARTS = ['manifest.json', 'background.js', 'icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-128.png'];
const need = async (path: string) => { const r = await fetch(path); if (!r.ok) throw new Error(path); return r; };
const hand = (name: string, blob: Blob) => { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

/** Text as a script string that can't end the script around it. */
const quoted = (v: string) => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
/** The save button as a bookmark: the same collector the extension uses. */
export const bookmark = (collector: string, origin: string) => `javascript:${encodeURIComponent(`(function(){${collector}\nvar to=concordSave(${quoted(origin)});if(!window.open(to,'_blank'))location.href=to})()`)}`;

function Keys({ what }: { what: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEYS, queryFn: async () => { const r = await call<{ keys: Key[] }>('writer-keys'); if (!r.ok || !r.result) throw new Error(r.error); return r.result.keys; } });
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const put = async (keys: Key[]) => { await qc.cancelQueries({ queryKey: KEYS }); qc.setQueryData(KEYS, keys); }; // a first load still on its way would leave the new one out
  const make = async () => {
    setError(null); setCopied(false);
    const r = await call<{ key: string; keys: Key[] }>('writer-key-create', { name: what });
    if (!r.ok || !r.result) { setError(r.error || 'The key wasn’t made. Try again.'); return; }
    setFresh(r.result.key); await put(r.result.keys);
  };
  const remove = async (id: string) => {
    if (sure !== id) { setSure(id); return; }
    const r = await call<{ keys: Key[] }>('writer-key-remove', { id });
    if (!r.ok || !r.result) { setError(r.error || 'It wasn’t removed. Try again.'); return; }
    setFresh(null); await put(r.result.keys);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(fresh || ''); setCopied(true); } catch { setError('Your browser blocked copying. Select the key instead.'); } };
  return (
    <div className="rs-keys">
      {fresh ? (
        <>
          <p>Copy this now. It won&rsquo;t be shown again.</p>
          <div className="rs-row"><code className="rs-key">{fresh}</code><button type="button" className="rs-btn" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the key'}</button></div>
        </>
      ) : <button type="button" className="rs-btn rs-main" onClick={() => void make()}>Make a key for {what}</button>}
      {error || q.isError ? <p role="alert" className="rs-bad">{error || q.error?.message || 'Your keys didn’t load.'}</p> : null}
      {q.data?.length ? (
        <ul className="rs-list" aria-label="Your keys">{q.data.map((k) => (
          <li key={k.id} className="rs-row"><span>{k.name}</span><span className="rs-meta">Made {when(k.createdAt)}, {k.lastUsedAt ? `last used ${when(k.lastUsedAt)}` : 'not used yet'}</span>
            <button type="button" className="rs-link rs-end" aria-label={`Remove the ${k.name} key made ${when(k.createdAt)}`} onClick={() => void remove(k.id)} onBlur={() => setSure(null)}>{sure === k.id ? 'Remove for good' : 'Remove'}</button></li>
        ))}</ul>
      ) : null}
      <p className="rs-meta">A key can read your library and write citations. It can&rsquo;t change anything or see the rest of your account.</p>
    </div>
  );
}

function Word() {
  return (
    <>
      <p>Cite from your library as you write. The reference list keeps itself in order, and changing style redoes the whole document.</p>
      <ol className="rs-steps">
        {/* A file in public/word, not a page. @broken-link-ok */}
        <li><a className="rs-btn" href="/word/manifest.xml" download="concord-citations.xml">Download the Word add-in</a></li>
        <li>Open a document in Word on the web. Choose Home, Add-ins, More Add-ins, then My Add-ins.</li>
        <li>Choose Upload My Add-in and pick the file. &ldquo;Cite with Concord&rdquo; appears under References.</li>
        <li>Make a key and paste it into the panel once.</li>
      </ol>
      <Keys what="Word" />
      <p className="rs-meta">For Word on your computer, your school or workplace&rsquo;s Microsoft 365 admin can add the same file for everyone. Footnote styles (Chicago notes, MHRA and OSCOLA) aren&rsquo;t in the add-in yet; copy those from a source&rsquo;s Cite box.</p>
    </>
  );
}

function Docs() {
  const [said, setSaid] = useState<string | null>(null);
  const copy = async () => { try { await navigator.clipboard.writeText(await (await need('/docs-tool/concord-citations.gs')).text()); setSaid('Copied'); } catch { setSaid(null); hand('concord-citations.gs', await (await need('/docs-tool/concord-citations.gs')).blob()); } };
  const [failed, setFailed] = useState(false);
  return (
    <>
      <p>Cite from your library as you write. You add it to one document at a time, and copies of that document keep it.</p>
      <ol className="rs-steps">
        <li><button type="button" className="rs-btn" onClick={() => { setFailed(false); copy().catch(() => setFailed(true)); }}>{said || 'Copy the script'}</button>{failed ? <span role="alert" className="rs-bad"> It didn&rsquo;t copy. Try again.</span> : null}</li>
        <li>In your document choose Extensions, then Apps Script. Replace what&rsquo;s there with the script and press Save.</li>
        <li>Reload the document. A Concord menu appears; choose Cite from your library. Google asks you to allow it the first time.</li>
        <li>Make a key and paste it into the panel once.</li>
      </ol>
      <Keys what="Google Docs" />
      <p className="rs-meta">Footnote styles (Chicago notes, MHRA and OSCOLA) aren&rsquo;t in the panel yet; copy those from a source&rsquo;s Cite box.</p>
    </>
  );
}

function Browser() {
  const link = useRef<HTMLAnchorElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    need('/save/collect.js').then((r) => r.text()).then((code) => {
      if (gone || !link.current) return;
      link.current.setAttribute('href', bookmark(code, window.location.origin)); setReady(true); // React refuses to write a javascript: link itself
    }).catch(() => { if (!gone) setError('The save button didn’t load. Close this and open it again.'); });
    return () => { gone = true; };
  }, []);
  const extension = async () => {
    setError(null);
    try {
      const { zipSync } = await import('fflate'); const files: Record<string, Uint8Array> = {};
      for (const [name, path] of [...PARTS.map((p) => [p, `/save/extension/${p}`]), ['collect.js', '/save/collect.js']]) files[`save-to-concord/${name}`] = new Uint8Array(await (await need(path)).arrayBuffer());
      hand('save-to-concord.zip', new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }));
    } catch { setError('The extension didn’t download. Try again.'); }
  };
  return (
    <>
      <p>Save a paper from the page you&rsquo;re reading. You see what was found before anything is added.</p>
      <h3>In any browser on a computer</h3>
      <p>Drag this to your bookmarks bar, then press it on a paper&rsquo;s page.</p>
      <p><a ref={link} className="rs-btn rs-bookmark" aria-disabled={!ready} onClick={(e) => { e.preventDefault(); setError('Drag it to your bookmarks bar. It does nothing here.'); }}>Save to Concord</a></p>
      <h3>In Chrome, Edge or Brave</h3>
      <ol className="rs-steps">
        <li><button type="button" className="rs-btn" onClick={() => void extension()}>Download the extension</button> and unzip it.</li>
        <li>Open your browser&rsquo;s Extensions page and turn on Developer mode.</li>
        <li>Choose Load unpacked and pick the save-to-concord folder.</li>
      </ol>
      {error ? <p role="status" className="rs-bad">{error}</p> : null}
    </>
  );
}

const PLACES = [['word', 'Word'], ['docs', 'Google Docs'], ['browser', 'Browser']] as const;
export function Connect({ onClose }: { onClose: () => void }) {
  const [place, setPlace] = useState<(typeof PLACES)[number][0]>('word');
  return (
    <LensDialog open onClose={onClose} title="Use Research elsewhere" className="rs-dialog">
      <div className="rs-switch" role="group" aria-label="Where">{PLACES.map(([id, name]) => <button key={id} type="button" aria-pressed={place === id} onClick={() => setPlace(id)}>{name}</button>)}</div>
      <div className="rs-connect">{place === 'word' ? <Word /> : place === 'docs' ? <Docs /> : <Browser />}</div>
    </LensDialog>
  );
}

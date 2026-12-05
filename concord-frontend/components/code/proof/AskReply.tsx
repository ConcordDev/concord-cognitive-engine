'use client';

/**
 * One Ask answer, rendered as markdown with highlighted code. Every code block
 * can be copied, or applied as a proposal: the block becomes the proposed new
 * content of a file, which opens in the same diff → Accept / Discard flow as
 * every other AI edit. Nothing is written until the member accepts the diff.
 */

import { useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, FileDiff } from 'lucide-react';

/** Minimal hast shape: what react-markdown hands a component as `node`. */
interface HastNode { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[]; data?: { meta?: string | null } }

/** The plain text of a hast subtree (highlighting wraps tokens in spans; this undoes it). */
export function hastText(node: HastNode | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  return (node.children || []).map(hastText).join('');
}

const EXT: Record<string, string[]> = {
  python: ['py'], py: ['py'], javascript: ['js', 'mjs', 'cjs', 'jsx'], js: ['js', 'mjs', 'cjs', 'jsx'], jsx: ['jsx', 'js'],
  typescript: ['ts', 'tsx'], ts: ['ts', 'tsx'], tsx: ['tsx', 'ts'], json: ['json'], css: ['css'], html: ['html'], markdown: ['md'], md: ['md'],
};
const PATH_RE = /^[\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z0-9]+$/;

/**
 * The file a code block most likely belongs to, for the Apply target (the member can change it):
 * a path in the fence info (```py src/a.py), then a path comment on the block's first line,
 * then a file the answer read with the block's extension, then the open file.
 */
export function guessTarget(opts: { lang: string | null; meta: string | null; code: string; files: string[]; active: string | null }): string {
  const fromMeta = (opts.meta || '').split(/\s+/).map((w) => w.replace(/^(?:file|title|filename)=/, '').replace(/^["']|["']$/g, '')).find((w) => PATH_RE.test(w));
  if (fromMeta) return fromMeta;
  const first = (opts.code.split('\n')[0] || '').trim();
  const comment = first.match(/^(?:#|\/\/|<!--|\/\*)\s*(?:file:\s*)?([\w@./-]+\.[A-Za-z0-9]+)\s*(?:-->|\*\/)?$/i);
  if (comment && PATH_RE.test(comment[1])) return comment[1];
  const exts = opts.lang ? EXT[opts.lang.toLowerCase()] : null;
  if (exts) {
    if (opts.active && exts.some((e) => opts.active!.endsWith(`.${e}`))) return opts.active;
    const read = opts.files.find((f) => exts.some((e) => f.endsWith(`.${e}`)));
    if (read) return read;
  }
  return opts.active || opts.files[0] || '';
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState<'copied' | 'failed' | null>(null);
  return (
    <button
      type="button"
      className="pf-btn pf-btn-ghost h-6 px-1.5 text-[11px]"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone('copied'); } catch { setDone('failed'); }
        window.setTimeout(() => setDone(null), 1500);
      }}
      aria-label="Copy code"
      data-testid="pf-ask-copy"
    >
      {done === 'copied' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {done === 'copied' ? 'Copied' : done === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  );
}

function CodeBlock({ code, lang, meta, files, active, onApply, children }: { code: string; lang: string | null; meta: string | null; files: string[]; active: string | null; onApply: (path: string, code: string) => Promise<string | null>; children: ReactNode }) {
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="pf-md-block my-2 rounded border pf-rule-2" data-testid="pf-ask-block">
      <div className="flex items-center gap-1 border-b pf-rule-2 px-2 py-0.5">
        <span className="pf-mono text-[10.5px] pf-faint">{lang || 'code'}</span>
        <span className="flex-1" />
        <CopyButton text={code} />
        <button type="button" className="pf-btn pf-btn-ghost h-6 px-1.5 text-[11px]" onClick={() => { setErr(null); setTarget(guessTarget({ lang, meta, code, files, active })); }} data-testid="pf-ask-apply">
          <FileDiff className="h-3 w-3" />Apply as proposal
        </button>
      </div>
      {target !== null && (
        <form
          className="flex flex-wrap items-center gap-1 border-b pf-rule-2 px-2 py-1"
          onSubmit={async (e) => {
            e.preventDefault();
            const path = target.trim();
            if (!PATH_RE.test(path)) { setErr('Give a file path, like src/app.py.'); return; }
            setBusy(true);
            const failure = await onApply(path, code);
            setBusy(false);
            if (failure) setErr(failure); else setTarget(null);
          }}
        >
          <label className="text-[11px] pf-muted" htmlFor="pf-ask-target">New content of</label>
          <input id="pf-ask-target" className="pf-input pf-mono h-6 min-w-0 flex-1 py-0 text-[11.5px]" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="File to propose this block for" data-testid="pf-ask-target" />
          <button type="submit" className="pf-btn h-6 px-2 text-[11px]" disabled={busy} data-testid="pf-ask-propose">{busy ? 'Opening…' : 'Show diff'}</button>
          <button type="button" className="pf-btn pf-btn-ghost h-6 px-1.5 text-[11px]" onClick={() => setTarget(null)}>Cancel</button>
          {err && <p className="w-full text-[11px] pf-fail" role="alert">{err}</p>}
        </form>
      )}
      <pre className="pf-scroll overflow-x-auto px-2 py-1.5 text-[11.5px] leading-snug">{children}</pre>
    </div>
  );
}

export function AskReply({ text, files, active, onApply }: { text: string; files: string[]; active: string | null; onApply: (path: string, code: string) => Promise<string | null> }) {
  return (
    <div className="pf-md leading-relaxed" data-testid="pf-ask-reply">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false }]]}
        components={{
          pre({ node, children }) {
            const codeEl = (node as HastNode | undefined)?.children?.find((c) => c.tagName === 'code');
            const cls = codeEl?.properties?.className;
            const lang = (Array.isArray(cls) ? cls : []).map(String).find((c) => c.startsWith('language-'))?.slice('language-'.length) || null;
            const code = hastText(codeEl).replace(/\n$/, '');
            return <CodeBlock code={code} lang={lang} meta={codeEl?.data?.meta ?? null} files={files} active={active} onApply={onApply}>{children}</CodeBlock>;
          },
          a({ href, children }) {
            return <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{children}</a>;
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

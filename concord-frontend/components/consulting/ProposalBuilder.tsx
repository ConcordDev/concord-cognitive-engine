'use client';

/**
 * ProposalBuilder — assemble proposals from reusable section templates,
 * fill section content, track completeness, and capture an e-signature
 * acceptance. Wires consulting.proposal-templates / proposal-create /
 * proposal-list / proposal-update-section / proposal-send / proposal-delete.
 * The client signs from their own link (/portal/proposal/<token>); the owner
 * cannot sign for them.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSignature, Loader2, Trash2, Plus, PenTool } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';
import { saveServerFile, type ServerFile } from '@/components/projects/download';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

interface Section { key: string; prompt: string; content: string }
interface Signature { signerName: string; signedAt: string; ip: string }
interface Proposal {
  id: string; title: string; client: string; value: number;
  sections: Section[]; status: string; signature: Signature | null; completeness: number;
  sectionCount?: number; filledCount?: number; signToken?: string | null; signExpiresAt?: string | null;
  engagementId?: string | null;
}
interface TemplateSection { key: string; prompt: string }

export function ProposalBuilder() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [client, setClient] = useState('');
  const [value, setValue] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['consulting', 'proposals'],
    queryFn: async () => {
    const [t, p] = await Promise.all([
      lensRun('consulting', 'proposal-templates', {}),
      lensRun('consulting', 'proposal-list', {}),
    ]);
      if (!t.data?.ok) throw new Error(t.data?.error || 'Could not load proposal templates');
      if (!p.data?.ok) throw new Error(p.data?.error || 'Could not load proposals');
      return {
        templates: ((t.data.result as { sections?: TemplateSection[] } | null)?.sections) || [],
        proposals: ((p.data.result as { proposals?: Proposal[] } | null)?.proposals) || [],
      };
    },
  });
  const templates = data?.templates || [];
  const proposals = data?.proposals || [];

  function openCreate() {
    setTitle(''); setClient(''); setValue('');
    setPicked(templates.map(t => t.key));
    setOpen(true);
  }
  async function create() {
    if (!title.trim()) return;
    setGenerateError(null);
    const r = await lensRun('consulting', 'proposal-create', {
      title: title.trim(), client: client.trim(),
      value: value ? Number(value) : 0,
      sections: picked,
    });
    if (!r.data?.ok) { setGenerateError(r.data?.message || r.data?.error || 'Could not create the proposal.'); return; }
    setOpen(false);
    await refetch();
  }
  async function del(id: string) {
    if (!(await act('proposal-delete', { id }))) return;
    await refetch();
  }
  async function saveSection(id: string, sectionKey: string, content: string) {
    const r = await lensRun('consulting', 'proposal-update-section', { id, sectionKey, content });
    if (!r.data?.ok) { setGenerateError(r.data?.message || r.data?.error || 'That section was not saved.'); return; }
    await refetch();
  }
  // FIX-consulting-013: Generate used to fail silently — on any server
  // refusal (or a missing document) it returned without a word, so the
  // button looked dead (live Dec 8: two clicks, nothing happened, proposal
  // stayed 0% draft). Name the refusal instead; the re-walk then sees
  // whether the document downloads or which server refusal persists.
  async function generate(p: Proposal) {
    setGenerateError(null);
    const r = await lensRun('consulting', 'proposal-generate', { id: p.id });
    const doc = (r.data?.result as { document?: string; filename?: string } | null)?.document;
    if (!r.data?.ok || !doc) {
      setGenerateError(r.data?.message || r.data?.error || 'Could not generate this proposal.');
      return;
    }
    const filename = (r.data.result as { filename?: string }).filename || 'proposal.md';
    const blob = new Blob([doc], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  async function sendToClient(p: Proposal) {
    const r = await lensRun('consulting', 'proposal-send', { id: p.id });
    const sent = (r.data?.result as { proposal?: Proposal } | null)?.proposal;
    if (!r.data?.ok || !sent?.signToken) { setGenerateError(r.data?.message || r.data?.error || 'Could not make the client link.'); return; }
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/portal/proposal/${sent.signToken}`);
      setCopied(p.id);
    } catch { setCopied(null); }
    await refetch();
  }

  if (isLoading) return <div className="flex justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <div role="alert" className="text-sm text-rose-300">{error instanceof Error ? error.message : 'Could not load proposals'}</div>;

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button onClick={openCreate}
          className="px-3 py-1.5 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1">
          <Plus className="w-3 h-3" />New Proposal
        </button>
      </div>

      {generateError && (
        <div role="alert" className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200">
          {generateError}
        </div>
      )}

      <ul className="space-y-1.5">
        {proposals.length === 0 && <li className="text-xs text-zinc-400 italic py-3 text-center">No proposals yet.</li>}
        {proposals.map(p => (
          <li key={p.id} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
            <div className="group flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <FileSignature className="w-4 h-4 text-indigo-400 shrink-0" />
              <button onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="min-w-0 flex-1 basis-3/4 text-left sm:basis-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">{p.title}</p>
                <p className="text-[10px] text-zinc-400">{p.client} · ${p.value.toLocaleString()} · {p.sectionCount ?? p.sections.length} sections · {p.completeness}% complete · {p.status}</p>
                {p.signature && (
                  <p className="text-[10px] text-emerald-400">Signed by {p.signature.signerName} on {new Date(p.signature.signedAt).toLocaleDateString()}</p>
                )}
              </button>
              <button onClick={() => { void generate(p); }} aria-label={`Generate proposal ${p.title}`}
                className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 inline-flex items-center gap-1">
                Generate
              </button>
              {p.signature ? (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-semibold">SIGNED BY CLIENT</span>
              ) : (
                <button onClick={() => { void sendToClient(p); }}
                  className="min-h-11 text-[10px] px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 inline-flex items-center gap-1">
                  <PenTool className="w-3 h-3" />{copied === p.id ? 'Client link copied' : p.status === 'sent' ? 'Copy a new client link' : 'Send to client'}
                </button>
              )}
              <button type="button" onClick={() => { void lensRun('consulting', 'proposal-pdf', { id: p.id }).then((r) => { saveServerFile(r.data?.result as ServerFile); }); }}
                aria-label={`Download PDF of ${p.title}`} className="min-h-11 text-[10px] px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300">PDF</button>
              <StickyDeleteConfirm onConfirm={() => { void del(p.id); }} armLabel={<Trash2 className="w-3.5 h-3.5" />} armAriaLabel={`Delete proposal ${p.title}`} confirmAriaLabel={`Confirm delete proposal ${p.title}`} className="opacity-0 group-hover:opacity-100 text-rose-400" />
            </div>
            <div className="mt-1.5 h-1 rounded-full bg-zinc-800 overflow-hidden">
              <div className="h-full bg-indigo-500" style={{ width: `${p.completeness}%` }} />
            </div>
            {expanded === p.id && (
              <div className="mt-2 pt-2 border-t border-zinc-800 space-y-2">
                {p.signature && (
                  <p className="text-[10px] text-emerald-400">Accepted by {p.signature.signerName} on {new Date(p.signature.signedAt).toLocaleDateString()}</p>
                )}
                {p.sections.map(sec => (
                  <div key={sec.key}>
                    <p className="text-[11px] font-semibold text-zinc-300 capitalize">{sec.key.replace(/-/g, ' ')}</p>
                    <p className="text-[10px] text-zinc-400 mb-1">{sec.prompt}</p>
                    <textarea
                      defaultValue={sec.content}
                      onBlur={e => { if (e.target.value !== sec.content) void saveSection(p.id, sec.key, e.target.value); }}
                      rows={2}
                      placeholder="Write this section…"
                      className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 resize-none" />
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} role="button" tabIndex={0}>
          <div className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-xl p-4 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()} role="button" tabIndex={0}>
            <h2 className="text-sm font-bold text-zinc-100 mb-3">New Proposal</h2>
            <div className="space-y-2">
              <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Proposal title"
                className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
              <input value={client} onChange={e => setClient(e.target.value)} placeholder="Client"
                className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
              <input value={value} onChange={e => setValue(e.target.value)} placeholder="Estimated value ($)"
                className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
              <p className="text-[10px] text-zinc-400 uppercase mt-2">Sections</p>
              <div className="grid grid-cols-2 gap-1">
                {templates.map(t => (
                  <label key={t.key} className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                    <input type="checkbox" checked={picked.includes(t.key)}
                      onChange={() => setPicked(picked.includes(t.key) ? picked.filter(k => k !== t.key) : [...picked, t.key])} />
                    <span className="capitalize">{t.key.replace(/-/g, ' ')}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-3">
              <button onClick={() => setOpen(false)} className="px-3 py-1.5 text-xs rounded bg-zinc-800 text-zinc-300">Cancel</button>
              <button onClick={create} disabled={!title.trim()}
                className="px-3 py-1.5 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40">Create</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

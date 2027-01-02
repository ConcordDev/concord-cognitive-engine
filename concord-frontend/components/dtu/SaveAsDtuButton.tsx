'use client';

/**
 * SaveAsDtuButton — the canonical "save this real-data result as a DTU"
 * affordance for every lens page that fetches from a real public API.
 *
 * Provenance lands in three places on the created DTU:
 *   • top-level `source: "<api-id>"` (e.g. "openfda", "noaa-tides")
 *   • `tags`: ["real-data", <api-id>, ...extra]
 *   • `meta`: { apiUrl, fetchedAt, apiProvider, rawSnapshot? }
 *
 * Two surfaces:
 *   1. Inline (compact={true}) — small icon-only button for embedding on
 *      result cards (the common case — one button per result row)
 *   2. Modal — full-form confirm (title, tags, scope) for the "save the
 *      whole table" use case at the top of a panel
 *
 * The created DTU is purposefully unowned-public-data ORIGINAL (no lineage),
 * because the real-data source is itself unowned (FDA, NOAA, etc.). If the
 * user later derives from this DTU, that's where the citation cascade kicks
 * in (handled automatically by the dtu.create macro when lineage is set).
 */

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiHelpers } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { Bookmark, BookmarkCheck, X, Loader2, Globe2, Lock, ExternalLink } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ContentClassLicenseFields,
  buildContentLicensePayload,
  type ContentClass,
} from '@/components/dtu/ContentClassLicenseFields';
import { DtuId } from '@/components/dtu/DtuId';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

export interface SaveAsDtuButtonProps {
  /**
   * Stable API identifier in kebab-case. Lands as the DTU's top-level
   * `source` field and is part of every fetched-data DTU's tag set.
   * Examples: "openfda", "noaa-tides", "yahoo-finance", "courtlistener".
   */
  apiSource: string;
  /**
   * The actual URL hit (with params). Stored in meta for full provenance —
   * a future reader can re-fetch the same query against the same API.
   */
  apiUrl?: string;
  /**
   * Pre-filled DTU title. Caller knows the data shape best — pass a
   * scannable title like "Aspirin — FDA Drug Label" or
   * "Apple Inc. (AAPL) — quote 2026-05-16".
   */
  title: string;
  /**
   * The human-readable body of the DTU. Caller pre-renders the result
   * into a readable form (markdown is fine; the DTU substrate stores
   * the raw text and the consolidator picks it apart later).
   */
  content: string;
  /**
   * Extra tags beyond the auto-added ["real-data", apiSource].
   * Domain tags work best: ["pharmacy", "drug-label", "fda"].
   */
  extraTags?: string[];
  /**
   * The raw fetched object — embedded under meta.rawSnapshot for full
   * reproducibility. Truncated to 8KB if larger to stay sane.
   */
  rawData?: unknown;
  /**
   * compact={true} → icon-only button suitable for inline use on
   * result cards. compact={false} (default) → labeled "Save as a card"
   * pill button suitable for top-of-panel.
   */
  compact?: boolean;
  /**
   * If true (default), opens a quick-confirm modal where the user can
   * tweak title/tags/scope before save. If false, saves immediately
   * with the props as-is (useful for inline one-tap saves on result
   * cards where the user has already chosen what they want).
   */
  confirm?: boolean;
  /**
   * className passthrough.
   */
  className?: string;
  /**
   * Optional callback fired when the DTU is created. Useful for
   * highlighting the saved row, refreshing a "my DTUs" sidebar, etc.
   */
  onSaved?: (dtuId: string) => void;
  /**
   * The DTU this item was ALREADY saved as (e.g. a link the caller
   * persisted on its own record — FIX-cognition-002). When set, the
   * button mounts in its saved state with the receipt, instead of
   * inviting a duplicate save after every reload.
   */
  initialSavedId?: string;
  /** Optional initial content class (default: dataset for real-data saves). */
  defaultContentClass?: ContentClass | string;
  /** Optional initial license scopes (default: private). */
  defaultLicenseScopes?: string[];
}

/**
 * Source attribution for CC BY-SA providers — the same four providers
 * LookupNotice credits on the source panels (Pair 4, deities mint leg).
 * A DTU minted from one of these sources must carry the attribution its
 * source panel displays, in the minted record itself: the resolver keys
 * on the apiSource's provider prefix (e.g. "wikipedia-pantheon" →
 * wikipedia) so every lens using this button inherits the behaviour.
 */
export const SOURCE_ATTRIBUTION: Record<string, { name: string; text: string; href: string }> = {
  wikipedia: { name: 'Wikipedia', text: 'Wikipedia · CC BY-SA 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  wikidata: { name: 'Wikidata', text: 'Wikidata · CC BY-SA 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  commons: { name: 'Wikimedia Commons', text: 'Wikimedia Commons · CC BY-SA 4.0', href: 'https://commons.wikimedia.org/wiki/Commons:Licensing' },
  stackexchange: { name: 'Stack Exchange', text: 'Stack Exchange · CC BY-SA 4.0', href: 'https://stackoverflow.com/legal/terms-of-service/public#licensing' },
};

export function sourceAttribution(apiSource: string) {
  const provider = String(apiSource || '').split('-')[0].toLowerCase();
  return SOURCE_ATTRIBUTION[provider] || null;
}

const RAW_SNAPSHOT_BUDGET = 8000;
/** Matches server `INPUT_LIMITS.title` (server.js) — POST /api/dtus rejects longer. */
export const DTU_TITLE_MAX = 200;

/** Clamp a prefilled/source title to the DTU title cap (no ellipsis — keep a clean prefix). */
export function clampDtuTitle(title: string): string {
  return String(title ?? '').slice(0, DTU_TITLE_MAX);
}

function truncateForSnapshot(data: unknown): string | undefined {
  if (data === undefined || data === null) return undefined;
  try {
    const s = JSON.stringify(data);
    return s.length > RAW_SNAPSHOT_BUDGET ? s.slice(0, RAW_SNAPSHOT_BUDGET) + '…[truncated]' : s;
  } catch {
    return undefined;
  }
}

function dtuSaveErrorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const o = err as {
      message?: string;
      code?: string;
      context?: { violations?: unknown; apiCode?: unknown };
      response?: { data?: { error?: string; code?: string; violations?: string[] } };
    };
    const data = o.response?.data;
    if (data) {
      const violations = Array.isArray(data.violations) ? data.violations : [];
      const base = data.error || data.code || o.message || 'Failed to save DTU';
      if (violations.length) return `${base}: ${violations.join('; ')}`;
      if (data.code) return `${base} (${data.code})`;
      return base;
    }
    const violations = Array.isArray(o.context?.violations) ? o.context.violations.map(String) : [];
    const apiCode = typeof o.context?.apiCode === 'string' ? o.context.apiCode : o.code;
    if (o.message) {
      if (violations.length) return `${o.message}: ${violations.join('; ')}`;
      if (apiCode && apiCode !== 'VALIDATION_ERROR' && !o.message.includes(apiCode)) {
        return `${o.message} (${apiCode})`;
      }
      return o.message;
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Failed to save DTU';
}

export function SaveAsDtuButton({
  apiSource,
  apiUrl,
  title,
  content,
  extraTags = [],
  rawData,
  compact = false,
  confirm = true,
  className = '',
  onSaved,
  initialSavedId,
  defaultContentClass = 'dataset',
  defaultLicenseScopes,
}: SaveAsDtuButtonProps) {
  const [open, setOpen] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(initialSavedId || null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [undoing, setUndoing] = useState(false);
  // Adopt a persisted link that arrives after mount (callers load their
  // records async); never override a save made in this session.
  useEffect(() => {
    if (initialSavedId) setSavedId((cur) => cur || initialSavedId);
  }, [initialSavedId]);
  const [editTitle, setEditTitle] = useState(() => clampDtuTitle(title));
  const [editTags, setEditTags] = useState([apiSource, ...extraTags].join(', '));
  const [isGlobal, setIsGlobal] = useState(false);
  const [contentClass, setContentClass] = useState<ContentClass>((defaultContentClass as ContentClass) || 'dataset');
  const [licenseScopes, setLicenseScopes] = useState<string[]>(defaultLicenseScopes?.length ? [...defaultLicenseScopes] : ['private']);
  const queryClient = useQueryClient();
  const addToast = useUIStore((s) => s.addToast);

  // Prefill sync runs only while the confirm modal is CLOSED. Once the
  // user opens it, their edits own the fields: callers re-render on
  // polls (and some embed a fresh timestamp in the title prop, or pass
  // an inline extraTags array), which used to overwrite a typed title
  // mid-edit (F10). The values synced while closed are the ones the
  // modal opens with.
  useEffect(() => { if (!open) setEditTitle(clampDtuTitle(title)); }, [title, open]);
  useEffect(() => { if (!open) setEditTags([apiSource, ...extraTags].join(', ')); }, [apiSource, extraTags, open]);

  const createMutation = useMutation({
    mutationFn: async (opts: {
      title: string;
      tags: string[];
      isGlobal: boolean;
      contentClass: string;
      licenseScopes: string[];
    }) => {
      const allTags = ['real-data', apiSource, ...opts.tags.filter((t) => t !== 'real-data' && t !== apiSource)];
      const meta: Record<string, unknown> = {
        apiProvider: apiSource,
        fetchedAt: new Date().toISOString(),
      };
      if (apiUrl) meta.apiUrl = apiUrl;
      const snapshot = truncateForSnapshot(rawData);
      if (snapshot) meta.rawSnapshot = snapshot;
      // CC BY-SA sources: the attribution lands in the minted record
      // itself — meta for machines, a source line in the content for
      // readers (skipped when the content already carries it).
      const attribution = sourceAttribution(apiSource);
      let savedContent = content;
      if (attribution) {
        meta.attribution = attribution.text;
        meta.licenseUrl = attribution.href;
        if (!/CC BY-SA/i.test(savedContent)) {
          savedContent = `${savedContent}\n\n— Source: ${attribution.name}${apiUrl ? ` (${apiUrl})` : ''} · CC BY-SA 4.0 (${attribution.href})`;
        }
      }

      const licensePayload = buildContentLicensePayload(
        opts.contentClass,
        opts.licenseScopes,
        meta,
      );

      // The DTU source must be the real API identifier. Client-controlled
      // values like "lens" must not be used to bypass the council gate; the
      // gate decides based on the actual origin. Provenance stays honest in
      // meta.apiProvider and the tag set.
      return apiHelpers.dtus.create({
        title: clampDtuTitle(opts.title || title),
        content: savedContent,
        tags: allTags,
        source: apiSource,
        isGlobal: opts.isGlobal,
        contentClass: licensePayload.contentClass,
        licenseScopes: licensePayload.licenseScopes,
        scopes: licensePayload.scopes,
        license: licensePayload.license,
        meta: licensePayload.meta,
      });
    },
    onSuccess: (resp) => {
      const data = (resp as { data?: { ok?: boolean; error?: string; reason?: string; id?: string; dtu?: { id?: string } } })?.data;
      // /api/dtus returns the macro envelope directly. If the macro failed
      // (ok === false) we must surface it as an error, not a phantom success.
      if (data?.ok === false) {
        const msg = data.error || data.reason || 'DTU creation failed';
        addToast({ type: 'error', message: msg });
        return;
      }
      const id = data?.id || data?.dtu?.id || 'saved';
      setSavedId(id);
      // The receipt carries the FULL DTU id. It was already in hand here and
      // simply not rendered — so no surface in any lens let the user copy
      // the id their save had just minted, and library retrieval by id was
      // impossible from the receipt (the F8 shape, filed per-lens).
      addToast({ type: 'success', message: id !== 'saved' ? `Saved as a card ${id} (source: ${apiSource})` : `Saved as a card (source: ${apiSource})` });
      queryClient.invalidateQueries({ queryKey: ['dtus-recent'] });
      queryClient.invalidateQueries({ queryKey: ['dtus-mine'] });
      queryClient.invalidateQueries({ queryKey: ['lensDTUs'] });
      onSaved?.(id);
      setOpen(false);
    },
    onError: (err) => {
      addToast({ type: 'error', message: dtuSaveErrorMessage(err) });
    },
  });

  const handleQuickSave = () => {
    if (savedId) return;
    if (confirm) {
      setOpen(true);
      return;
    }
    createMutation.mutate({
      title: clampDtuTitle(title),
      tags: [apiSource, ...extraTags],
      isGlobal: false,
      contentClass,
      licenseScopes,
    });
  };

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const tags = editTags.split(',').map((t) => t.trim()).filter(Boolean);
    createMutation.mutate({ title: clampDtuTitle(editTitle), tags, isGlobal, contentClass, licenseScopes });
  };

  // The receipt is the only in-lens handle on the DTU a save just made:
  // it must be able to take the save back. Two-step (arm, then confirm),
  // matching the delete guards elsewhere; a successful delete returns
  // the button to its unsaved state so the row can be saved again.
  const handleUndoDelete = async () => {
    if (!savedId || savedId === 'saved') return;
    if (!confirmUndo) { setConfirmUndo(true); return; }
    setUndoing(true);
    try {
      const resp = await apiHelpers.dtus.delete(savedId) as { data?: { ok?: boolean; error?: string } };
      if (resp?.data && resp.data.ok === false) throw new Error(resp.data.error || 'delete failed');
      const goneId = savedId;
      setSavedId(null);
      setConfirmUndo(false);
      queryClient.invalidateQueries({ queryKey: ['dtus-recent'] });
      queryClient.invalidateQueries({ queryKey: ['dtus-mine'] });
      queryClient.invalidateQueries({ queryKey: ['lensDTUs'] });
      addToast({ type: 'success', message: `Deleted DTU ${goneId} — save undone` });
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not delete that DTU' });
      setConfirmUndo(false);
    } finally {
      setUndoing(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleQuickSave}
        disabled={createMutation.isPending || !!savedId}
        title={savedId ? 'Saved as a card' : `Save as a card (source: ${apiSource})`}
        className={
          compact
            ? `inline-flex items-center justify-center rounded-md p-1.5 transition-colors disabled:opacity-50 ${
                savedId
                  ? 'text-cyan-400 bg-cyan-500/10'
                  : 'text-zinc-400 hover:text-cyan-300 hover:bg-cyan-500/10'
              } ${className}`
            : `inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                savedId
                  ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                  : 'border-cyan-500/20 bg-cyan-500/5 text-cyan-300/90 hover:bg-cyan-500/15 hover:border-cyan-500/40'
              } ${className}`
        }
        aria-label={savedId ? 'Saved as a card' : 'Save as a card'}
      >
        {createMutation.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : savedId ? (
          <BookmarkCheck className="h-3.5 w-3.5" />
        ) : (
          <Bookmark className="h-3.5 w-3.5" />
        )}
        {!compact && <span>{savedId ? 'Saved' : 'Save as a card'}</span>}
      </button>

      {/* A9 (full-ID display): the receipt names the DTU it made, in
          full — the ID is the only handle the user has to find the
          item again, and a checkmark alone strands it. */}
      {savedId && (
        <span className="inline-flex items-baseline gap-1 text-[10px] text-zinc-400">
          Saved as a card <DtuId id={savedId} />
          <a
            href={`/dtu/${savedId}`}
            className="inline-flex items-center gap-0.5 text-cyan-300/90 underline decoration-dotted underline-offset-2 hover:text-cyan-200"
            title={`Open DTU ${savedId}`}
          >
            Open <ExternalLink className="h-2.5 w-2.5" />
          </a>
          {savedId !== 'saved' && (
            <button
              type="button"
              disabled={undoing}
              onClick={() => void handleUndoDelete()}
              className="text-zinc-400 hover:text-rose-300 underline decoration-dotted underline-offset-2 disabled:opacity-40"
            >
              {undoing ? 'Deleting…' : confirmUndo ? 'Confirm delete' : 'Delete'}
            </button>
          )}
        </span>
      )}

      {open && <SaveModal
        apiSource={apiSource}
        apiUrl={apiUrl}
        attribution={sourceAttribution(apiSource)}
        editTitle={editTitle}
        setEditTitle={setEditTitle}
        editTags={editTags}
        setEditTags={setEditTags}
        isGlobal={isGlobal}
        setIsGlobal={setIsGlobal}
        contentClass={contentClass}
        setContentClass={setContentClass}
        licenseScopes={licenseScopes}
        setLicenseScopes={setLicenseScopes}
        content={content}
        onCancel={() => setOpen(false)}
        onSubmit={handleConfirm}
        pending={createMutation.isPending}
      />}
    </>
  );
}

interface ModalProps {
  apiSource: string;
  apiUrl?: string;
  attribution?: { name: string; text: string; href: string } | null;
  editTitle: string;
  setEditTitle: (v: string) => void;
  editTags: string;
  setEditTags: (v: string) => void;
  isGlobal: boolean;
  setIsGlobal: (v: boolean) => void;
  contentClass: ContentClass | string;
  setContentClass: (v: ContentClass) => void;
  licenseScopes: string[];
  setLicenseScopes: (v: string[]) => void;
  content: string;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
  pending: boolean;
}

function SaveModal(props: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  // SSR-safe portal target — only render on client.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  // FIX-anon-006: Escape dismisses the dialog (the shared Save-as-DTU
  // modal had no Escape path at all — only Cancel/backdrop). Ignored
  // while a save is in flight.
  const cancelRef = useRef(props.onCancel);
  const pendingRef = useRef(props.pending);
  useEffect(() => { cancelRef.current = props.onCancel; pendingRef.current = props.pending; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pendingRef.current) cancelRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        ref={overlayRef}
        className="fixed inset-0 z-[100] flex items-center justify-center p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
      >
        <div
          className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          onClick={props.onCancel} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
        <motion.form
          onSubmit={props.onSubmit}
          initial={{ scale: 0.96, y: 8 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.96, y: 8 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="relative w-full max-w-md overflow-hidden rounded-xl border border-cyan-500/20 bg-zinc-950 shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-cyan-500/15 px-4 py-3">
            <div className="flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-cyan-400" />
              <span className="text-sm font-semibold text-white">Save as a card</span>
              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-mono uppercase text-cyan-300">
                {props.apiSource}
              </span>
            </div>
            <button
              type="button"
              onClick={props.onCancel}
              className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3 p-4">
            <div>
              <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-zinc-400">
                Title
                <span className="ml-2 font-normal normal-case text-zinc-600">
                  {props.editTitle.length}/{DTU_TITLE_MAX}
                </span>
              </label>
              <input
                type="text"
                value={props.editTitle}
                maxLength={DTU_TITLE_MAX}
                onChange={(e) => props.setEditTitle(clampDtuTitle(e.target.value))}
                className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:border-cyan-500/40 focus:outline-none"
                placeholder="Descriptive title"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-zinc-400">
                Tags <span className="font-normal normal-case text-zinc-600">(comma-separated)</span>
              </label>
              <input
                type="text"
                value={props.editTags}
                onChange={(e) => props.setEditTags(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:border-cyan-500/40 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-zinc-400">
                Auto-tagged: <code className="text-cyan-400">real-data</code>, <code className="text-cyan-400">{props.apiSource}</code>
              </p>
            </div>

            <div className="rounded-md border border-zinc-800 bg-zinc-900/40 p-2.5">
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Preview
              </div>
              <div className="line-clamp-4 whitespace-pre-wrap text-xs text-zinc-300">
                {props.content || <span className="italic text-zinc-600">(empty)</span>}
              </div>
            </div>

            {props.attribution && (
              <p className="text-[11px] leading-relaxed text-zinc-400" role="note">
                Source attribution — saved into the DTU: <a href={props.attribution.href} target="_blank" rel="noopener noreferrer" className="text-cyan-300/90 underline decoration-dotted underline-offset-2 hover:text-cyan-200">{props.attribution.text}</a>
              </p>
            )}

            <ContentClassLicenseFields
              contentClass={props.contentClass}
              onContentClassChange={props.setContentClass}
              licenseScopes={props.licenseScopes}
              onLicenseScopesChange={props.setLicenseScopes}
              variant="compact"
              idPrefix="save-as-dtu"
            />

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => props.setIsGlobal(!props.isGlobal)}
                className={`flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-xs transition-colors ${
                  props.isGlobal
                    ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700'
                }`}
              >
                {props.isGlobal ? <Globe2 className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                {props.isGlobal ? 'Global (shareable)' : 'Private (just you)'}
              </button>
            </div>

            {/* Scope/privacy stated plainly before saving (FIX-goals-010):
                who will see it, and under which license scopes. */}
            <p className="text-[11px] leading-relaxed text-zinc-400" role="note">
              {props.isGlobal
                ? 'This DTU will be saved as Global — anyone can find and view it.'
                : 'This DTU will be saved as Private — only you can see it.'}
              {' '}License scopes: {props.licenseScopes.length ? props.licenseScopes.join(', ') : 'private'}.
            </p>

            {props.apiUrl && (
              <a
                href={props.apiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 truncate text-[11px] text-zinc-400 hover:text-cyan-400"
              >
                <ExternalLink className="h-3 w-3 shrink-0" />
                <span className="truncate">{props.apiUrl}</span>
              </a>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-cyan-500/15 px-4 py-3">
            <button
              type="button"
              onClick={props.onCancel}
              className="rounded-md px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={props.pending || !props.editTitle.trim()}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/25 disabled:opacity-50"
            >
              {props.pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bookmark className="h-3.5 w-3.5" />
              )}
              Save DTU
            </button>
          </div>
        </motion.form>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}

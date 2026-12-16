'use client';

/**
 * ContentPublisher — Universal share/publish from any lens
 *
 * When a user creates content in ANY lens (song, video, article, code, etc.),
 * this component lets them choose where it goes:
 *   1. Post to their social Feed
 *   2. Cross-post to another lens
 *   3. Share externally (X/Twitter, LinkedIn, Instagram, Copy Link)
 *   4. Publish to Marketplace
 *
 * Wired into the lens layout so it's available everywhere via a floating
 * share button or as a composable component embedded in lens pages.
 */

import { useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '@/lib/api/client';
import { getLensManifest } from '@/lib/lenses/manifest';
import {
  Share2, Send, Store, ExternalLink, X, Check, Copy,
  Link2, Rss, ChevronRight, Loader2, Globe, Lock,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';
import { rememberOverlayOpener } from '@/lib/a11y/overlay-keyboard';

// ── Types ────────────────────────────────────────────────────────────────────

interface ContentPublisherProps {
  /** Current lens domain (e.g., 'music', 'code', 'artistry') */
  domain: string;
  /** Artifact ID to publish */
  artifactId?: string;
  /** Title of the content */
  title?: string;
  /** Description or summary */
  description?: string;
  /** Content type (e.g., 'track', 'script', 'post', 'video') */
  contentType?: string;
  /** Tags for discovery */
  tags?: string[];
  /** Compact mode (small button) */
  compact?: boolean;
  /** Custom class */
  className?: string;
  /** Callback after successful publish */
  onPublished?: (target: string) => void;
}

type PublishTarget = 'feed' | 'external' | 'marketplace' | 'lens';
type ExternalPlatform = 'x' | 'linkedin' | 'instagram' | 'link';

// ── Platform SVG icons ───────────────────────────────────────────────────────

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

// ── Target Lenses for cross-posting ──────────────────────────────────────────

const CROSS_POST_LENSES = [
  { id: 'feed', label: 'Social Feed', desc: 'Post to your followers' },
  { id: 'artistry', label: 'Artistry', desc: 'Showcase creative work' },
  { id: 'marketplace', label: 'Marketplace', desc: 'List for sale or free' },
  { id: 'forum', label: 'Forum', desc: 'Start a discussion' },
  { id: 'news', label: 'News', desc: 'Publish as announcement' },
  { id: 'music', label: 'Music', desc: 'Share as a release' },
  { id: 'creative', label: 'Creative', desc: 'Add to creative registry' },
  { id: 'code', label: 'Code', desc: 'Share as a snippet' },
];

// ── Main Component ───────────────────────────────────────────────────────────

export function ContentPublisher({
  domain,
  artifactId,
  title = '',
  description = '',
  contentType = 'post',
  tags = [],
  compact = false,
  className,
  onPublished,
}: ContentPublisherProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PublishTarget>('feed');
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<string | null>(null);
  const [publishedPostId, setPublishedPostId] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [copiedPlatform, setCopiedPlatform] = useState<string | null>(null);
  // FIX-paper-010: the Copy Link outcome — 'copied' or 'failed' — so
  // the sheet can show it in words with the URL, instead of a 2-second
  // check icon (success) or total silence (clipboard failure). Cleared
  // by reset() when the sheet reopens.
  const [linkCopy, setLinkCopy] = useState<'copied' | 'failed' | null>(null);
  const [postText, setPostText] = useState(description || title);
  const [selectedLens, setSelectedLens] = useState<string | null>(null);
  // Platform Chrome II (S-PA-3) — a lens declaring minorData gets the
  // child-privacy share shape: followers-only by default (never public),
  // with the preview + statement below. Undeclared lenses keep the
  // generic shape and the public default, unchanged.
  const minorData = getLensManifest(domain)?.minorData === true;
  // A lens declaring sharePrivateByDefault (personal records — notes,
  // journals) gets the same non-public starting point without the
  // minor-privacy shape: the dialog opens on Followers only, and
  // Public remains one explicit tap away (FIX-understanding-004).
  const privateByDefault = minorData || getLensManifest(domain)?.sharePrivateByDefault === true;
  const [visibility, setVisibility] = useState<'public' | 'followers'>(privateByDefault ? 'followers' : 'public');

  const shareUrl = typeof window !== 'undefined'
    ? artifactId
      ? `${window.location.origin}/lens/${domain}/${artifactId}`
      : `${window.location.origin}/lenses/${domain}`
    : '';

  const reset = useCallback(() => {
    setPublished(null);
    setPublishedPostId(null);
    setPublishError(null);
    setPublishing(false);
    setCopiedPlatform(null);
    setLinkCopy(null);
    setSelectedLens(null);
  }, []);

  // FIX-sessions-002: closing the dialog must return focus to the Share
  // trigger that opened it. Two pieces, both needed. (1) Register the
  // trigger as the overlay opener when opening, so the shared layer's
  // bookkeeping is correct. (2) Return focus to it directly when the
  // dialog closes, on every close path — the shared layer's own restore
  // runs one frame after Escape, while this dialog is still animating out
  // under AnimatePresence, so its guard still sees focus inside the
  // dialog and never moves it; by the time the dialog unmounts, focus
  // has already fallen to <body>. Focusing the trigger as the dialog
  // closes is the return; the trigger is always mounted, so the ref is
  // always connected.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeDialog = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const handleTriggerClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (open) { closeDialog(); return; }
    rememberOverlayOpener(e.currentTarget);
    setOpen(true);
    reset();
  };

  // ── Post to Feed ───────────────────────────────────────────────────────────

  // Creates a REAL social post and returns its id. The post route answers
  // HTTP 200 with { ok: false, error } when it refuses (duplicate, rate
  // limit, empty content), so a resolved request is not yet a success —
  // the body's ok flag decides, and a refusal must never read as published.
  const createSocialPost = useCallback(async (): Promise<string | undefined> => {
    const res = await api.post('/api/social/post', {
      content: artifactId ? `${postText || title}\n\n${domain} ${artifactId}` : (postText || title),
      title,
      tags: [...tags, domain, contentType].filter(Boolean),
      mediaType: contentType,
      sourceLens: domain,
      sourceArtifactId: artifactId,
      visibility,
    });
    const data = (res as { data?: { ok?: boolean; post?: { id?: string }; error?: string } })?.data;
    if (data?.ok === false) throw new Error(data.error || 'The post was not accepted.');
    return data?.post?.id;
  }, [postText, title, tags, domain, contentType, artifactId, visibility]);

  const handlePostToFeed = useCallback(async () => {
    setPublishing(true);
    setPublishError(null);
    try {
      const postId = await createSocialPost();
      setPublishedPostId(postId ?? null);
      setPublished('feed');
      onPublished?.('feed');
    } catch (e) {
      console.error('[ContentPublisher] Feed post failed:', e);
      setPublishError(e instanceof Error ? e.message : 'The post did not go through. Please try again.');
    } finally {
      setPublishing(false);
    }
  }, [createSocialPost, onPublished]);

  // ── Cross-post to another lens ─────────────────────────────────────────────

  const handleCrossPost = useCallback(async (targetLens: string) => {
    // The Lens tab's 'Social Feed' entry is a social post, not a lens
    // artifact: the generic /api/lens/feed create lands in a store no feed
    // or profile reads, so the share reported success with nothing to
    // show or delete. Route it through the real post creation instead.
    if (targetLens === 'feed') {
      await handlePostToFeed();
      return;
    }
    setPublishing(true);
    setPublishError(null);
    try {
      await api.post(`/api/lens/${targetLens}`, {
        type: contentType,
        title,
        data: {
          description: postText || description,
          sourceLens: domain,
          sourceArtifactId: artifactId,
          crossPosted: true,
          originalDomain: domain,
        },
        meta: {
          tags: [...tags, `from:${domain}`, 'cross-post'],
          visibility,
          crossPost: { sourceLens: domain, sourceArtifactId: artifactId },
        },
      });
      setPublished(targetLens);
      onPublished?.(targetLens);
    } catch (e) {
      console.error(`[ContentPublisher] Cross-post to ${targetLens} failed:`, e);
      setPublishError(e instanceof Error ? e.message : 'That share did not go through. Please try again.');
    } finally {
      setPublishing(false);
    }
  }, [contentType, title, postText, description, domain, artifactId, tags, visibility, onPublished, handlePostToFeed]);

  // ── Publish to Marketplace ─────────────────────────────────────────────────

  const handleMarketplace = useCallback(async () => {
    if (!artifactId) return;
    setPublishing(true);
    try {
      await api.post(`/api/dtus/${artifactId}/publish`, {
        description: postText || description,
        lens: domain,
      });
      setPublished('marketplace');
      onPublished?.('marketplace');
    } catch (e) {
      console.error('[ContentPublisher] Marketplace publish failed:', e);
    } finally {
      setPublishing(false);
    }
  }, [artifactId, postText, description, domain, onPublished]);

  // ── External share ─────────────────────────────────────────────────────────

  const handleExternal = useCallback(async (platform: ExternalPlatform) => {
    const text = `${title}\n\n${postText || description}`;
    const hashtags = tags.slice(0, 3).map(t => `#${t}`).join(' ');

    if (platform === 'link') {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedPlatform('link');
        setLinkCopy('copied');
        setTimeout(() => setCopiedPlatform(null), 2000);
      } catch {
        // FIX-paper-010: a failed clipboard write used to swallow
        // silently — the click was observably nothing. Surface the
        // failure and show the URL below so the user can copy it by
        // hand instead.
        setLinkCopy('failed');
      }
      return;
    }

    if (platform === 'x') {
      const tweet = `${text}${hashtags ? `\n\n${hashtags}` : ''}\n\n${shareUrl}`;
      const tweetText = tweet.length > 280 ? `${text.slice(0, 200)}\n\n${shareUrl}` : tweet;
      window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}`, '_blank', 'noopener,noreferrer,width=600,height=500');
    } else if (platform === 'linkedin') {
      window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}&summary=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer,width=600,height=500');
    } else if (platform === 'instagram') {
      // Instagram doesn't support URL sharing — copy caption
      const caption = `${text.slice(0, 1500)}\n\n${hashtags}`;
      try {
        await navigator.clipboard.writeText(caption);
        setCopiedPlatform('instagram');
        setTimeout(() => setCopiedPlatform(null), 2000);
      } catch { /* no-op */ }
    }
  }, [title, postText, description, tags, shareUrl]);

  // ── Available cross-post targets (exclude current lens) ────────────────────

  const crossPostTargets = CROSS_POST_LENSES.filter(l => l.id !== domain);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className={cn('relative', className)}>
      {/* Trigger button */}
      <button
        ref={triggerRef}
        onClick={handleTriggerClick}
        className={cn(
          'flex items-center gap-1.5 rounded-lg transition-all',
          compact
            ? 'min-h-11 min-w-11 justify-center md:min-h-0 md:min-w-0 px-2 py-1 text-xs text-gray-400 hover:text-neon-cyan hover:bg-neon-cyan/10'
            : 'px-3 py-1.5 text-sm text-gray-400 hover:text-neon-cyan hover:bg-neon-cyan/10 border border-transparent hover:border-neon-cyan/20'
        )}
        title="Publish or share this content"
      >
        <Share2 className={compact ? 'w-3 h-3' : 'w-4 h-4'} />
        {!compact && 'Share'}
      </button>

      {/* Modal */}
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-50 bg-black/40" onClick={closeDialog} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -10 }}
              role="dialog"
              aria-modal="true"
              aria-label="Share and publish"
              className="fixed inset-x-4 top-[15%] mx-auto max-w-lg z-50 bg-lattice-surface border border-lattice-border rounded-2xl shadow-2xl overflow-hidden"
            >
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-3 border-b border-lattice-border">
                <h3 className="text-sm font-semibold">
                  {published ? 'Published!' : 'Share & Publish'}
                </h3>
                <button onClick={closeDialog} className="text-gray-400 hover:text-white p-1" aria-label="Close">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Success state */}
              {published ? (
                <div className="p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-green-500/20 text-green-400 flex items-center justify-center mx-auto">
                    <Check className="w-6 h-6" />
                  </div>
                  <p className="text-sm text-gray-300">
                    {published === 'feed' ? 'Posted to your Feed!' :
                     published === 'marketplace' ? 'Published to Marketplace!' :
                     `Cross-posted to ${published}!`}
                  </p>
                  {published === 'feed' && publishedPostId && (
                    <p>
                      <a
                        href={`/lenses/social/post/${publishedPostId}`}
                        className="text-xs text-neon-cyan hover:underline"
                      >
                        View post
                      </a>
                      <span className="text-[10px] text-gray-500"> — you can open or delete it there, or from your profile.</span>
                    </p>
                  )}
                  <button
                    onClick={() => { reset(); }}
                    className="text-xs text-neon-cyan hover:underline"
                  >
                    Share somewhere else
                  </button>
                </div>
              ) : (
                <>
                  {publishError && (
                    <p role="alert" className="mx-4 mt-3 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                      {publishError}
                    </p>
                  )}
                  {/* Tabs */}
                  <div className="flex border-b border-lattice-border">
                    {([
                      { id: 'feed' as PublishTarget, icon: Rss, label: 'Feed' },
                      { id: 'lens' as PublishTarget, icon: ChevronRight, label: 'Lens' },
                      { id: 'external' as PublishTarget, icon: ExternalLink, label: 'External' },
                      { id: 'marketplace' as PublishTarget, icon: Store, label: 'Market' },
                    ]).map(tab => (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs transition-colors',
                          activeTab === tab.id
                            ? 'text-neon-cyan border-b-2 border-neon-cyan bg-neon-cyan/5'
                            : 'text-gray-400 hover:text-gray-300'
                        )}
                      >
                        <tab.icon className="w-3.5 h-3.5" />
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {/* Content area */}
                  <div className="p-4 space-y-3">
                    {/* Caption input (shared across feed/lens tabs) */}
                    {(activeTab === 'feed' || activeTab === 'lens') && (
                      <>
                        <div className="space-y-2">
                          <textarea
                            value={postText}
                            onChange={(e) => setPostText(e.target.value)}
                            placeholder="Add a caption..."
                            rows={3}
                            className="w-full bg-lattice-deep border border-lattice-border rounded-lg px-3 py-2 text-sm text-white placeholder:text-gray-600 resize-none focus:outline-none focus:border-neon-cyan/40"
                          />
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => setVisibility(visibility === 'public' ? 'followers' : 'public')}
                                className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-300 transition-colors"
                              >
                                {visibility === 'public' ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                                {visibility === 'public' ? 'Public' : 'Followers only'}
                              </button>
                            </div>
                            <span className="text-[10px] text-gray-400">
                              from {domain} lens
                            </span>
                          </div>
                        </div>

                        {/* Minor-data share shape (S-PA-3): the preview names
                            what would be shared from this lens, from its own
                            declaration, beside the privacy statement. */}
                        {minorData && (
                          <div className="p-2.5 rounded-lg bg-amber-400/10 border border-amber-300/30 text-amber-100/90 space-y-1">
                            <p className="text-xs font-medium">This lens holds a child&apos;s developmental record.</p>
                            <p className="text-[11px] leading-relaxed text-amber-100/70">
                              Sharing is set to Followers only by default. What will be shared:{' '}
                              {title ? `“${title}”` : 'this item'} ({contentType}) from the {domain} lens.
                              This lens&apos;s records include: {(getLensManifest(domain)?.artifacts || []).join(' · ') || 'its saved records'}.
                              Review the item before publishing — shared posts can be seen and reshared by their audience.
                            </p>
                          </div>
                        )}

                        {/* Source info */}
                        {title && (
                          <div className="flex items-center gap-2 p-2 rounded-lg bg-lattice-deep/60 border border-lattice-border/50">
                            <div className="w-8 h-8 rounded bg-neon-cyan/10 flex items-center justify-center text-neon-cyan">
                              <Share2 className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium truncate">{title}</p>
                              <p className="text-[10px] text-gray-400">{contentType} from {domain}</p>
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {/* Tab: Post to Feed */}
                    {activeTab === 'feed' && (
                      <button
                        onClick={handlePostToFeed}
                        disabled={publishing || !postText.trim()}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-neon-cyan/20 text-neon-cyan hover:bg-neon-cyan/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-sm font-medium"
                      >
                        {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        Post to Feed
                      </button>
                    )}

                    {/* Tab: Cross-post to another lens */}
                    {activeTab === 'lens' && (
                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {crossPostTargets.map(target => (
                          <button
                            key={target.id}
                            onClick={() => {
                              setSelectedLens(target.id);
                              handleCrossPost(target.id);
                            }}
                            disabled={publishing}
                            className={cn(
                              'w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors',
                              selectedLens === target.id && publishing
                                ? 'bg-neon-cyan/10 text-neon-cyan'
                                : 'text-gray-400 hover:text-white hover:bg-lattice-elevated'
                            )}
                          >
                            <div className="text-left">
                              <p className="font-medium">{target.label}</p>
                              <p className="text-[10px] text-gray-400">{target.desc}</p>
                            </div>
                            {selectedLens === target.id && publishing ? (
                              <Loader2 className="w-4 h-4 animate-spin text-neon-cyan" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-gray-600" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Tab: External share */}
                    {activeTab === 'external' && (
                      <div className="space-y-1">
                        {([
                          { id: 'x' as ExternalPlatform, name: 'X / Twitter', icon: <XIcon className="w-4 h-4" />, color: 'hover:bg-white/10 hover:text-white' },
                          { id: 'linkedin' as ExternalPlatform, name: 'LinkedIn', icon: <ExternalLink className="w-4 h-4" />, color: 'hover:bg-blue-500/10 hover:text-blue-400' },
                          { id: 'instagram' as ExternalPlatform, name: 'Instagram (copy caption)', icon: <Copy className="w-4 h-4" />, color: 'hover:bg-pink-500/10 hover:text-pink-400' },
                          { id: 'link' as ExternalPlatform, name: 'Copy Link', icon: <Link2 className="w-4 h-4" />, color: 'hover:bg-neon-cyan/10 hover:text-neon-cyan' },
                        ]).map(platform => (
                          <button
                            key={platform.id}
                            onClick={() => handleExternal(platform.id)}
                            className={cn(
                              'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-gray-400 transition-all',
                              platform.color
                            )}
                          >
                            {platform.icon}
                            <span className="flex-1 text-left">{platform.name}</span>
                            {copiedPlatform === platform.id ? (
                              <Check className="w-3.5 h-3.5 text-green-400" />
                            ) : (
                              <ExternalLink className="w-3 h-3 text-gray-600" />
                            )}
                          </button>
                        ))}
                        {/* FIX-paper-010: the Copy Link outcome, in words
                            with the URL — on success a persistent 'Copied'
                            naming what was copied (the sheet never showed
                            the link before); on clipboard failure the
                            failure plus the URL as selectable text, so
                            the user can copy it by hand. */}
                        {linkCopy === 'copied' && (
                          <p role="status" className="rounded-lg border border-green-400/30 bg-green-500/10 px-3 py-2 text-xs text-green-200">
                            Copied: <span className="select-all break-all">{shareUrl}</span>
                          </p>
                        )}
                        {linkCopy === 'failed' && (
                          <div role="alert" className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 space-y-1">
                            <p>Could not copy automatically — copy the link below:</p>
                            <p className="select-all break-all text-rose-100">{shareUrl}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tab: Marketplace */}
                    {activeTab === 'marketplace' && (
                      <div className="space-y-3">
                        <p className="text-xs text-gray-400">
                          Publish this {contentType} to the Marketplace where others can discover, fork, or purchase it.
                        </p>
                        {artifactId ? (
                          <button
                            onClick={handleMarketplace}
                            disabled={publishing}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-neon-purple/20 text-neon-purple-bright hover:bg-neon-purple/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-sm font-medium"
                          >
                            {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Store className="w-4 h-4" />}
                            Publish to Marketplace
                          </button>
                        ) : (
                          // Close-out A6 (fix return, fold-loss restore): the
                          // toolbar mount never passes an item, so there is
                          // nothing here to publish — say that, instead of
                          // the false save-first note (the member's
                          // work in this lens may already stand saved).
                          <p className="text-xs text-gray-400 text-center px-2">
                            Publishing to the Marketplace happens from the item itself — open the piece you want to list and use its Publish control. This share sheet doesn’t hold an item to publish.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

export default ContentPublisher;

'use client';

/**
 * PostCard — a single feed post for the social-domain feed.
 *
 * Backlog items 2 (reactions / repost), 5 (post detail + share),
 * 7 (mute / block / report), 9 (polls + quote-posts). Each engagement
 * action calls a social-domain macro — no fake data.
 */

import { Tack } from '../commons/Tack';
import { useCallback, useEffect, useState } from 'react';
import {
  Heart, Repeat2, MessageSquare, Share2, MoreHorizontal, Quote,
  Link2, Flag, VolumeX, Ban, Check, BarChart3, Trash2, ChevronDown,
} from 'lucide-react';
import { api, lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { deleteOwnPost } from '../deleteOwnPost';
import { BookmarkButton } from '../BookmarkButton';
import { PostMediaCard } from '../PostMediaCard';
import type { SocialPost, PollOption } from './types';
import { authorLabel } from './authorLabel';
import { ReplyTree } from './ReplyTree';

// Emoji presentation per reaction id — purely cosmetic, kept local. The
// authoritative *set* of ids comes from the `social.reactionKinds` macro
// (fetched below) so this component never drifts from what the backend
// actually accepts; this hardcoded list below is only the last-resort
// fallback if that fetch fails, and mirrors REACTION_KINDS in
// server/domains/social.js at the time of writing.
const REACTION_EMOJI: Record<string, string> = {
  like: '👍', love: '❤️', celebrate: '🎉', insightful: '💡', laugh: '😂', sad: '😢',
};
const FALLBACK_REACTION_IDS = ['like', 'love', 'celebrate', 'insightful', 'laugh', 'sad'];
const REPORT_REASONS = ['spam', 'harassment', 'misinformation', 'hate', 'violence', 'other'];

// Module-level cache — reactionKinds is a static catalog, no need to
// re-fetch per PostCard instance in a long feed.
let reactionKindsCache: string[] | null = null;

function relTime(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return 'now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface PostCardProps {
  post: SocialPost;
  username: string;
  currentUserId?: string;
  onChanged: () => void;
  onQuote: (post: SocialPost) => void;
  onOpenHashtag: (tag: string) => void;
  onOpenDetail: (postId: string) => void;
}

export function PostCard({ post, username, currentUserId, onChanged, onQuote, onOpenHashtag, onOpenDetail }: PostCardProps) {
  const [showReactions, setShowReactions] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  const [copied, setCopied] = useState(false);
  const [poll, setPoll] = useState(post.poll);
  const [pollChoice, setPollChoice] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reactionIds, setReactionIds] = useState<string[]>(reactionKindsCache || FALLBACK_REACTION_IDS);
  const hashtags = Array.isArray(post?.hashtags) ? post.hashtags : [];
  const media = Array.isArray(post?.media) ? post.media : [];

  const permalink = `/lenses/social/post/${post.id}`;
  const isPrivate = post.privacy === 'private';

  // Escape closes only the top layer: an open reaction picker, share menu,
  // report list or post menu goes first, so the open post stays put. The
  // capture-phase listener runs before the one that closes the whole post.
  const layerOpen = showMenu || showShare || showReactions || showReports;
  useEffect(() => {
    if (!layerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (showReports) setShowReports(false);
      else if (showMenu) setShowMenu(false);
      else if (showShare) setShowShare(false);
      else setShowReactions(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layerOpen, showMenu, showShare, showReactions, showReports]);

  // Fetch the authoritative reaction catalog once (cached module-wide) so
  // the picker never drifts from what `social.react` actually accepts.
  useEffect(() => {
    if (reactionKindsCache) return;
    let cancelled = false;
    (async () => {
      const r = await lensRun<{ kinds: string[] }>('social', 'reactionKinds', {});
      if (!cancelled && r.data?.ok && Array.isArray(r.data.result?.kinds) && r.data.result.kinds.length) {
        reactionKindsCache = r.data.result.kinds;
        setReactionIds(reactionKindsCache);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // A post fetched from `feed`/`hashtagFeed` doesn't carry the viewer's own
  // poll vote (the wire shape only exposes aggregate option counts, not a
  // per-viewer field) — without this the checkmark on a poll you already
  // voted on in a prior session never rendered. `pollResults` is the
  // purpose-built read for exactly this: authoritative viewerChoice + a
  // fresh tally in case other viewers have voted since the feed loaded.
  useEffect(() => {
    if (!post.poll) return;
    let cancelled = false;
    (async () => {
      const r = await lensRun<{ viewerChoice: string | null; options: PollOption[]; totalVotes: number; closed: boolean; closesAt: string | null; question: string }>(
        'social', 'pollResults', { postId: post.id },
      );
      if (cancelled || !r.data?.ok || !r.data.result) return;
      setPollChoice(r.data.result.viewerChoice);
      setPoll((p) => (p ? { ...p, options: r.data!.result!.options, closesAt: r.data!.result!.closesAt } : p));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);

  const react = useCallback(async (kind: string) => {
    setShowReactions(false);
    const r = await lensRun('social', 'react', { postId: post.id, reaction: kind });
    if (r.data?.ok) onChanged();
    // FIX-social-005: a failed react used to be swallowed whole — the
    // click looked exactly like the toggle doing nothing. Say so.
    else setNotice(r.data?.error ? `Reaction didn't go through: ${r.data.error}` : "Reaction didn't go through — try again.");
  }, [post.id, onChanged]);

  // FIX-social-005: the heart button only opened the emoji picker, so
  // "react, click again" opened and closed the picker — no count, no
  // removal, and removing a reaction meant re-picking it in the
  // picker. The heart now toggles the heart reaction itself (the
  // macro toggles the same kind off and switches from any other
  // kind); the picker stays one tap away on its own button.
  const toggleHeart = useCallback(() => { void react('love'); }, [react]);

  const repost = useCallback(async () => {
    const r = await lensRun('social', 'repost', { postId: post.id });
    if (r.data?.ok) onChanged();
  }, [post.id, onChanged]);

  const vote = useCallback(async (optionId: string) => {
    const r = await lensRun<{ options: PollOption[]; totalVotes: number; viewerChoice: string }>(
      'social', 'votePoll', { postId: post.id, optionId },
    );
    if (r.data?.ok && r.data.result) {
      setPollChoice(r.data.result.viewerChoice);
      setPoll((p) => (p ? { ...p, options: r.data!.result!.options } : p));
    }
  }, [post.id]);

  const copyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${permalink}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  }, [permalink]);

  const moderate = useCallback(async (macro: 'mute' | 'block') => {
    setShowMenu(false);
    const r = await lensRun<{ muted?: boolean; blocked?: boolean }>('social', macro, { userId: post.userId });
    if (r.data?.ok) {
      setNotice(macro === 'mute'
        ? (r.data.result?.muted ? 'User muted.' : 'User unmuted.')
        : (r.data.result?.blocked ? 'User blocked.' : 'User unblocked.'));
      onChanged();
    }
  }, [post.userId, onChanged]);

  const submitReport = useCallback(async (reason: string) => {
    setShowReports(false);
    setShowMenu(false);
    const r = await lensRun('social', 'report', { postId: post.id, reason });
    if (r.data?.ok) setNotice('Report submitted to moderators.');
  }, [post.id]);

  const pollOptions = Array.isArray(poll?.options) ? poll.options : [];
  const totalVotes = pollOptions.reduce((n, o) => n + (typeof o.votes === 'number' ? o.votes : 0), 0);
  const author = authorLabel(post.userId, post.username, post.displayName);
  const mine = !!currentUserId && post.userId === currentUserId;
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(post.body || '');

  const saveEdit = useCallback(async () => {
    const content = editText.trim();
    if (!content) return;
    const res = await api.post(`/api/social/posts/${encodeURIComponent(post.id)}/edit`, { content });
    if (res.data?.ok === false) {
      setNotice(res.data.error || 'Could not edit this post.');
      return;
    }
    setEditing(false);
    onChanged();
  }, [editText, onChanged, post.id]);

  const pin = useCallback(async () => {
    setShowMenu(false);
    // Pin is persisted state server-side (isPinned rides the post); the
    // card toggles it — the route unpins on { pinned: false } — and the
    // server's refusal (the 3-pin cap) surfaces in words.
    const pinned = post.isPinned === true;
    const res = await api.post(`/api/social/posts/${encodeURIComponent(post.id)}/pin`, pinned ? { pinned: false } : {});
    if (res.data?.ok === false) {
      setNotice(res.data.error || (pinned ? 'Could not unpin this post.' : 'Could not pin this post.'));
      return;
    }
    setNotice(pinned ? 'Unpinned.' : 'Pinned.');
    onChanged();
  }, [post.id, post.isPinned, onChanged]);

  const removePost = useCallback(async () => {
    setDeleting(true);
    const result = await deleteOwnPost(post.id);
    setDeleting(false);
    setConfirmDelete(false);
    setShowMenu(false);
    if (!result.ok) {
      setNotice(result.error || 'Could not delete this post.');
      return;
    }
    onChanged();
  }, [post.id, onChanged]);

  return (
    <article className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 hover:border-indigo-500/20 transition-colors">
      <Tack mine={mine} createdAt={post.createdAt} />
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-medium text-zinc-100">{author.name}</span>
        {author.handle && author.handle !== author.name && <span className="text-xs text-zinc-400">@{author.handle}</span>}
        <span className="text-[10px] text-zinc-400">{relTime(post.createdAt)}</span>
        {post.privacy === 'private' && <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200">Private</span>}
        {post.privacy === 'followers' && <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">Followers only</span>}
        <div className="relative ml-auto">
          <button
            type="button"
            onClick={() => setShowMenu((m) => !m)}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-300"
            aria-label="Post menu"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
          {showMenu && (
            <div className="absolute right-0 top-7 z-20 w-44 rounded-lg border border-zinc-800 bg-zinc-950 py-1 text-xs shadow-xl">
              {mine && (
                <button type="button" onClick={() => { setShowMenu(false); setEditing(true); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                  Edit post
                </button>
              )}
              {mine && (
                <button type="button" onClick={() => void pin()} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                  {post.isPinned ? 'Unpin post' : 'Pin post'}
                </button>
              )}
              {mine && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    if (!confirmDelete) { setConfirmDelete(true); return; }
                    void removePost();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-rose-300 hover:bg-zinc-900 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> {confirmDelete ? 'Confirm delete' : 'Delete post'}
                </button>
              )}
              {!mine && (<>
              <button type="button" onClick={() => void moderate('mute')} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                <VolumeX className="w-3.5 h-3.5" /> Mute {author.handle ? `@${author.handle}` : author.name}
              </button>
              <button type="button" onClick={() => void moderate('block')} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                <Ban className="w-3.5 h-3.5" /> Block {author.handle ? `@${author.handle}` : author.name}
              </button>
              <button type="button" onClick={() => { setShowReports((v) => !v); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-rose-400 hover:bg-zinc-900">
                <Flag className="w-3.5 h-3.5" /> Report post
              </button>
              {showReports && (
                <div className="border-t border-zinc-800 px-2 py-1">
                  {REPORT_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => void submitReport(reason)}
                      className="block w-full rounded px-2 py-1 text-left capitalize text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    >
                      {reason}
                    </button>
                  ))}
                </div>
              )}
              </>)}
            </div>
          )}
        </div>
      </div>

      {post.editedAt && <p className="text-[10px] text-zinc-400">edited</p>}
      {post.isPinned && <p className="text-[10px] text-amber-300/80">pinned</p>}
      {editing ? (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveEdit(); }}>
          <textarea aria-label="Edit post" value={editText} onChange={(e) => setEditText(e.target.value)} className="flex-1 rounded bg-zinc-900 p-2 text-sm text-zinc-100" rows={3} />
          <button type="submit" className="rounded bg-indigo-600 px-2 text-xs text-white">Save</button>
        </form>
      ) : post.body && (
        <p className="mt-1 text-sm text-zinc-200 leading-snug whitespace-pre-wrap">{post.body}</p>
      )}

      {hashtags.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {hashtags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => onOpenHashtag(tag)}
              className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {post.sensitiveHidden && (
        <p className="mt-2 text-xs text-zinc-400">Sensitive media hidden</p>
      )}

      {media.length > 0 && <PostMediaCard media={media} contentWarning={post.contentWarning} />}

      {poll && (
        <div className="mt-2 space-y-1.5 rounded border border-zinc-800 bg-zinc-900/40 p-2">
          {poll.question && <p className="text-xs font-medium text-zinc-300">{poll.question}</p>}
          {pollOptions.map((o) => {
            const pct = totalVotes > 0 ? Math.round((o.votes / totalVotes) * 100) : 0;
            const chosen = pollChoice === o.id;
            return (
              <button
                key={o.id}
                type="button"
                onClick={() => void vote(o.id)}
                className="relative w-full overflow-hidden rounded border border-zinc-800 px-2 py-1 text-left text-xs hover:border-indigo-500/40"
              >
                <div
                  className={cn('absolute inset-y-0 left-0', chosen ? 'bg-indigo-500/30' : 'bg-zinc-800/60')}
                  style={{ width: `${pct}%` }}
                />
                <span className="relative flex items-center justify-between">
                  <span className={cn('text-zinc-200', chosen && 'font-semibold')}>
                    {chosen && <Check className="mr-1 inline w-3 h-3" />}{o.label}
                  </span>
                  <span className="text-zinc-400">{pct}%</span>
                </span>
              </button>
            );
          })}
          <p className="flex items-center gap-1 text-[10px] text-zinc-400">
            <BarChart3 className="w-3 h-3" /> {totalVotes} vote{totalVotes === 1 ? '' : 's'}
          </p>
        </div>
      )}

      {post.quoteOf && (
        <div className="mt-2 rounded border border-zinc-800 bg-zinc-900/40 p-2 text-[11px] text-zinc-400">
          <Quote className="mr-1 inline w-3 h-3" />
          Quoting another post —
          <button type="button" onClick={() => onOpenDetail(post.quoteOf!)} className="ml-1 text-indigo-300 hover:underline">
            view original
          </button>
        </div>
      )}

      <div className="mt-2 flex items-center gap-3 text-zinc-400">
        <div className="relative">
          <button
            type="button"
            aria-label="React to post"
            aria-pressed={post.viewerReaction === 'love'}
            onClick={toggleHeart}
            title={post.viewerReaction === 'love' ? 'Remove heart' : 'Heart'}
            className={cn('flex items-center gap-1 text-xs hover:text-rose-400', post.viewerReaction && 'text-rose-400')}
          >
            <Heart className={cn('w-4 h-4', post.viewerReaction === 'love' && 'fill-rose-400')} />
            {post.reactionTotal > 0 && post.reactionTotal}
          </button>
          <button
            type="button"
            aria-label="Choose a reaction"
            aria-expanded={showReactions}
            onClick={() => setShowReactions((v) => !v)}
            className="flex items-center text-xs text-zinc-400 hover:text-zinc-300"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {showReactions && (
            <div className="absolute bottom-7 left-0 z-20 flex gap-0.5 rounded-full border border-zinc-800 bg-zinc-950 px-1.5 py-1 shadow-xl">
              {reactionIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => void react(id)}
                  className={cn(
                    'rounded-full px-1 text-base hover:scale-125 transition-transform',
                    post.viewerReaction === id && 'bg-indigo-500/20',
                  )}
                  title={post.viewerReaction === id ? `${id} — click again to remove` : id}
                >
                  {REACTION_EMOJI[id] || '➕'}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="Show replies"
          aria-expanded={showReplies}
          onClick={() => setShowReplies((v) => !v)}
          className="flex items-center gap-1 text-xs hover:text-indigo-300"
        >
          <MessageSquare className="w-4 h-4" />
          <span aria-label={`${post.replyCount ?? 0} replies`}>{post.replyCount ?? 0}</span>
        </button>
        {!isPrivate && (<>
        <button
          type="button"
          aria-label={post.viewerReposted ? 'Reposted' : 'Repost post'}
          aria-pressed={!!post.viewerReposted}
          onClick={() => void repost()}
          className={cn('flex items-center gap-1 text-xs hover:text-emerald-400', post.viewerReposted && 'text-emerald-400')}
        >
          <Repeat2 className="w-4 h-4" />
          {post.repostCount > 0 && post.repostCount}
        </button>
        <button
          type="button"
          aria-label="Quote post"
          onClick={() => onQuote(post)}
          className="flex items-center gap-1 text-xs hover:text-indigo-300"
        >
          <Quote className="w-4 h-4" />
        </button>
        </>)}
        {/* The bookmark control the Saved tab's empty state describes —
            the standing platform button over /api/social/bookmarks. */}
        <BookmarkButton postId={post.id} />
        <div className="relative ml-auto">
          <button
            type="button"
            onClick={() => setShowShare((v) => !v)}
            className="flex items-center gap-1 text-xs hover:text-indigo-300"
            aria-label="Share post"
          >
            <Share2 className="w-4 h-4" />
          </button>
          {showShare && (
            <div className="absolute bottom-7 right-0 z-20 w-44 rounded-lg border border-zinc-800 bg-zinc-950 py-1 text-xs shadow-xl">
              <button type="button" onClick={() => void copyLink()} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Link2 className="w-3.5 h-3.5" />}
                {copied ? 'Link copied' : 'Copy permalink'}
              </button>
              <button type="button" onClick={() => { setShowShare(false); onOpenDetail(post.id); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                <MessageSquare className="w-3.5 h-3.5" /> Open detail view
              </button>
              {!isPrivate && <button type="button" onClick={() => { setShowShare(false); onQuote(post); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-zinc-300 hover:bg-zinc-900">
                <Quote className="w-3.5 h-3.5" /> Quote this post
              </button>}
            </div>
          )}
        </div>
      </div>

      {notice && <p className="mt-1.5 text-[11px] text-emerald-400">{notice}</p>}

      {showReplies && (
        <div className="mt-2 border-t border-zinc-800 pt-2">
          <ReplyTree postId={post.id} username={username} currentUserId={currentUserId} />
        </div>
      )}
    </article>
  );
}

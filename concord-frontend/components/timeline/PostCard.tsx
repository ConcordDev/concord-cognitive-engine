'use client';

/* eslint-disable @next/next/no-img-element */
// PostCard — a single feed post with reactions (timeline.react), the
// "who reacted" breakdown, nested comments, and share. Every action is a
// real macro call; nothing here is a placeholder.

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ThumbsUp, Heart, Laugh, Frown, Angry, MessageCircle, Share2, Bookmark,
  Globe, Users, Lock, Trash2, Repeat2, Pencil, History, Loader2,
  Flag, VolumeX, Ban,
} from 'lucide-react';
import { ReportDialog } from './ReportDialog';
import { cn } from '@/lib/utils';
import { lensRun } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import type { FeedPost, Privacy, ReactionKind, ReplyGate } from './types';
import { timeAgo, exactTime } from './timeFormat';
import { CommentThread } from './CommentThread';
import { ReactionBreakdown } from './ReactionBreakdown';
import { ShareModal } from './ShareModal';
import { PostKeepMenu } from './PostKeepMenu';

const REACTIONS: { id: ReactionKind; icon: typeof ThumbsUp; color: string; label: string }[] = [
  { id: 'like', icon: ThumbsUp, color: 'text-blue-500', label: 'Like' },
  { id: 'love', icon: Heart, color: 'text-red-500', label: 'Love' },
  { id: 'haha', icon: Laugh, color: 'text-yellow-500', label: 'Haha' },
  { id: 'sad', icon: Frown, color: 'text-yellow-500', label: 'Sad' },
  { id: 'angry', icon: Angry, color: 'text-orange-500', label: 'Angry' },
];

const PRIVACY_ICON = { public: Globe, friends: Users, private: Lock } as const;

export function PostCard({ post, viewerId, highlighted }: { post: FeedPost; viewerId: string; highlighted?: boolean }) {
  const qc = useQueryClient();
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showKeep, setShowKeep] = useState(false);
  // S-TL-2: inline post editing (content + audience) with history.
  const [editing, setEditing] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [draftPrivacy, setDraftPrivacy] = useState<Privacy>('private');
  // S-TL-8: the reply gate is editable with the post.
  const [draftReplyGate, setDraftReplyGate] = useState<ReplyGate>('anyone');
  // S-TL-9: safety verbs on other people's posts.
  const [reporting, setReporting] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const reactMutation = useMutation({
    mutationFn: (kind: ReactionKind) => lensRun('timeline', 'react', { postId: post.id, kind }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['timeline-feed'] });
      // D2/M7: reacting was silent — confirm the add/change (a toggle
      // off is its own visible state change).
      const action = (r.data.result as { action?: string } | undefined)?.action;
      if (r.data.ok && (action === 'added' || action === 'changed')) {
        useUIStore.getState().addToast({ type: 'success', message: 'Reaction added' });
      }
    },
  });

  // S-TL-9: mute/block the author from their post. The undo path for
  // both lives on your profile's safety section.
  const authorName = post.authorDisplayName || 'Member';
  const muteMutation = useMutation({
    mutationFn: () => lensRun('timeline', 'user-mute', { userId: post.authorId }),
    onSuccess: (r) => {
      if (r.data.ok) {
        qc.invalidateQueries({ queryKey: ['timeline-feed'] });
        useUIStore.getState().addToast({ type: 'success', message: `Muted ${authorName} — their posts leave your feed. Undo from your profile.` });
      } else {
        useUIStore.getState().addToast({ type: 'error', message: r.data.error || 'Mute failed' });
      }
    },
  });

  const blockMutation = useMutation({
    mutationFn: () => lensRun('timeline', 'user-block', { userId: post.authorId }),
    onSuccess: (r) => {
      if (r.data.ok) {
        setConfirmBlock(false);
        qc.invalidateQueries({ queryKey: ['timeline-feed'] });
        useUIStore.getState().addToast({ type: 'success', message: `Blocked ${authorName} — you won't see each other here. Undo from your profile.` });
      } else {
        useUIStore.getState().addToast({ type: 'error', message: r.data.error || 'Block failed' });
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => lensRun('timeline', 'post-delete', { postId: post.id }),
    onSuccess: (r) => {
      if (r.data.ok) {
        qc.invalidateQueries({ queryKey: ['timeline-feed'] });
        useUIStore.getState().addToast({ type: 'success', message: 'Post deleted' });
      } else {
        useUIStore.getState().addToast({ type: 'error', message: r.data.error || 'Delete failed' });
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      const vars: { postId: string; content?: string; privacy?: Privacy; replyGate?: ReplyGate } = { postId: post.id };
      if (draftContent !== post.content) vars.content = draftContent;
      if (draftPrivacy !== post.privacy) vars.privacy = draftPrivacy;
      if (draftReplyGate !== (post.replyGate ?? 'anyone')) vars.replyGate = draftReplyGate;
      return lensRun('timeline', 'post-update', vars);
    },
    onSuccess: (r) => {
      if (r.data.ok) {
        setEditing(false);
        qc.invalidateQueries({ queryKey: ['timeline-feed'] });
        useUIStore.getState().addToast({ type: 'success', message: 'Post updated' });
      } else {
        useUIStore.getState().addToast({ type: 'error', message: r.data.error || 'Update failed' });
      }
    },
  });

  const startEditing = () => {
    setDraftContent(post.content);
    setDraftPrivacy(post.privacy);
    setDraftReplyGate(post.replyGate ?? 'anyone');
    setEditing(true);
  };

  const total = post.reactionTotal;
  const topKinds = REACTIONS.filter((r) => (post.reactionCounts?.[r.id] ?? 0) > 0)
    .sort((a, b) => (post.reactionCounts[b.id] ?? 0) - (post.reactionCounts[a.id] ?? 0))
    .slice(0, 3);
  const currentReaction = post.userReaction ? REACTIONS.find((r) => r.id === post.userReaction) : null;
  const PrivacyIcon = PRIVACY_ICON[post.privacy] ?? Globe;
  const isOwner = post.authorId === viewerId;

  return (
    <article
      id={`post-${post.id}`}
      className={`bg-[#242526] rounded-lg min-w-0 overflow-hidden ${highlighted ? 'ring-2 ring-blue-500/70' : ''}`}
    >
      {/* Header */}
      <div className="p-4 pb-2 flex items-start justify-between">
        <div className="flex gap-3">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex-shrink-0" />
          <div>
            <h3 className="font-semibold text-white text-sm">{isOwner ? 'You' : (post.authorDisplayName || 'Member')}</h3>
            <div className="flex items-center gap-1.5 text-xs text-gray-400">
              <span title={exactTime(post.createdAt)}>{timeAgo(post.createdAt)}</span>
              <span>·</span>
              <PrivacyIcon className="w-3 h-3" />
              {post.editedAt && (
                <>
                  <span>·</span>
                  <button
                    onClick={() => setShowHistory((h) => !h)}
                    className="inline-flex items-center gap-1 hover:text-white"
                    aria-expanded={showHistory}
                    title="See what changed"
                  >
                    <History className="w-3 h-3" /> Edited
                  </button>
                </>
              )}
              {post.sharedFrom && (
                <>
                  <span>·</span>
                  <Repeat2 className="w-3 h-3 text-green-400" />
                  <span className="text-green-400">shared</span>
                </>
              )}
            </div>
          </div>
        </div>
        {isOwner && (
          <div className="flex items-center">
            <button
              onClick={startEditing}
              className="p-2 rounded-full hover:bg-[#3a3b3c] text-gray-400 hover:text-white"
              aria-label="Edit post"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <StickyDeleteConfirm
              onConfirm={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
              className="p-2 rounded-full hover:bg-[#3a3b3c] text-gray-400 hover:text-red-400"
              armLabel={<Trash2 className="w-4 h-4" />}
              armAriaLabel="Delete post"
              confirmLabel="Delete this post?"
              confirmAriaLabel="Confirm delete post"
            />
          </div>
        )}
        {/* S-TL-9: safety verbs on someone else's post (F12) */}
        {!isOwner && !confirmBlock && (
          <div className="flex items-center">
            <button
              onClick={() => setReporting(true)}
              className="p-2 rounded-full hover:bg-[#3a3b3c] text-gray-400 hover:text-amber-400"
              aria-label="Report post"
              title="Report this post"
            >
              <Flag className="w-4 h-4" />
            </button>
            <button
              onClick={() => muteMutation.mutate()}
              disabled={muteMutation.isPending}
              className="p-2 rounded-full hover:bg-[#3a3b3c] text-gray-400 hover:text-white"
              aria-label={`Mute ${authorName}`}
              title={`Mute ${authorName} — their posts leave your feed`}
            >
              <VolumeX className="w-4 h-4" />
            </button>
            <button
              onClick={() => setConfirmBlock(true)}
              className="p-2 rounded-full hover:bg-[#3a3b3c] text-gray-400 hover:text-red-400"
              aria-label={`Block ${authorName}`}
              title={`Block ${authorName}`}
            >
              <Ban className="w-4 h-4" />
            </button>
          </div>
        )}
        {!isOwner && confirmBlock && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-gray-300">
              Block {authorName}? You won&apos;t see each other&apos;s posts, and the friendship ends.
            </span>
            <button
              onClick={() => blockMutation.mutate()}
              disabled={blockMutation.isPending}
              className="px-3 py-1.5 rounded-full bg-red-600 text-white font-medium disabled:opacity-40"
            >
              Block
            </button>
            <button
              onClick={() => setConfirmBlock(false)}
              className="px-3 py-1.5 rounded-full text-gray-300 hover:bg-[#3a3b3c]"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Content — or the inline editor (S-TL-2) */}
      {editing ? (
        <div className="px-4 py-2 space-y-2">
          <textarea
            value={draftContent}
            onChange={(e) => setDraftContent(e.target.value)}
            rows={4}
            autoFocus
            className="w-full bg-[#3a3b3c] rounded-lg px-3 py-2 text-sm text-white placeholder:text-lattice-muted outline-none focus:ring-1 focus:ring-blue-500"
            placeholder="What's on your mind?"
          />
          <div className="flex items-center gap-2">
            <label className="text-xs text-gray-400" htmlFor={`privacy-${post.id}`}>Audience</label>
            <select
              id={`privacy-${post.id}`}
              value={draftPrivacy}
              onChange={(e) => setDraftPrivacy(e.target.value as Privacy)}
              className="bg-[#3a3b3c] rounded-full px-2 py-1 text-xs text-white outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Only me</option>
            </select>
            <label className="text-xs text-gray-400" htmlFor={`replygate-${post.id}`}>Replies</label>
            <select
              id={`replygate-${post.id}`}
              value={draftReplyGate}
              onChange={(e) => setDraftReplyGate(e.target.value as ReplyGate)}
              className="bg-[#3a3b3c] rounded-full px-2 py-1 text-xs text-white outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="anyone">Anyone</option>
              <option value="friends">Friends</option>
              <option value="mentioned">Mentioned</option>
              <option value="none">No one</option>
            </select>
            <div className="flex-1" />
            <button
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 rounded-full text-xs text-gray-300 hover:bg-[#3a3b3c]"
            >
              Cancel
            </button>
            <button
              onClick={() => updateMutation.mutate()}
              disabled={updateMutation.isPending || (draftContent === post.content && draftPrivacy === post.privacy && draftReplyGate === (post.replyGate ?? 'anyone'))}
              className="px-3 py-1.5 rounded-full bg-blue-600 text-white text-xs font-medium disabled:opacity-40 inline-flex items-center gap-1"
            >
              {updateMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              Save
            </button>
          </div>
          <p className="text-[11px] text-lattice-muted">The version you replace stays in the post's edit history — nothing is silently rewritten.</p>
        </div>
      ) : post.content ? (
        <div className="px-4 py-2">
          <p className="text-white text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{post.content}</p>
        </div>
      ) : null}

      {/* Edit history (S-TL-2): prior versions, most recent first */}
      {showHistory && post.editHistory && post.editHistory.length > 0 && (
        <div className="mx-4 mb-2 rounded-lg border border-gray-700 bg-[#18191a] p-3 space-y-2">
          <p className="text-xs font-semibold text-gray-300">Edit history</p>
          {[...post.editHistory].reverse().map((v, i) => (
            <div key={`${v.editedAt}-${i}`} className="border-t border-gray-800 pt-2 first:border-0 first:pt-0">
              <p className="text-[11px] text-lattice-muted">
                Replaced {new Date(v.editedAt).toLocaleString()} · audience: {v.privacy}
                {v.media?.length ? ` · ${v.media.length} media` : ''}
              </p>
              <p className="text-sm text-gray-400 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{v.content || '(no text)'}</p>
            </div>
          ))}
        </div>
      )}

      {post.citedDtuId && (
        <p className="px-4 pb-2 text-xs text-gray-400">From DTU {post.citedDtuId}</p>
      )}

      {/* Tagged users — names, not ids (S-TL-4) */}
      {post.taggedUserIds?.length > 0 && (
        <div className="px-4 pb-1 text-xs text-gray-400">
          with {(post.taggedDisplayNames && post.taggedDisplayNames.length === post.taggedUserIds.length
            ? post.taggedDisplayNames
            : post.taggedUserIds.map(() => 'Member')).join(', ')}
        </div>
      )}

      {/* Media */}
      {post.media?.length > 0 && (
        <div className={cn('grid gap-0.5', post.media.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
          {post.media.map((m, i) => (
            <div key={m.id ?? `${m.url}-${i}`} className="bg-[#18191a] aspect-video overflow-hidden relative">
              {m.kind === 'video' ? (
                <video src={m.url} controls preload="metadata" className="w-full h-full object-cover" />
              ) : (
                <img src={m.url} alt={m.caption || 'post media'} className="w-full h-full object-cover" />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Shared-from quote */}
      {post.sharedFrom && (
        <div className="mx-4 my-2 border border-gray-700 rounded-lg p-3 bg-[#18191a]">
          <p className="text-xs font-semibold text-gray-300 mb-1">{post.sharedFrom.authorDisplayName || 'Member'}</p>
          <p className="text-sm text-gray-400">{post.sharedFrom.content || '(media post)'}</p>
        </div>
      )}

      {/* S-TL-8: a limited reply gate is stated on the card, not
          discovered by failing to comment. */}
      {post.replyGate && post.replyGate !== 'anyone' && (
        <div className="px-4 pb-1 text-[11px] text-lattice-muted inline-flex items-center gap-1">
          <Lock className="w-3 h-3" />
          {post.replyGate === 'friends' && 'Replies limited to friends'}
          {post.replyGate === 'mentioned' && 'Replies limited to people mentioned in this post'}
          {post.replyGate === 'none' && 'Replies are off for this post'}
        </div>
      )}

      {/* Reaction summary bar */}
      <div className="px-4 py-2 flex items-center justify-between text-gray-400 text-xs border-b border-gray-700">
        {total > 0 ? (
          <button onClick={() => setShowBreakdown(true)} className="flex items-center gap-1 hover:underline">
            <div className="flex -space-x-1">
              {topKinds.map((r) => {
                const Icon = r.icon;
                return (
                  <div key={r.id} className={cn('w-4 h-4 rounded-full bg-[#3a3b3c] flex items-center justify-center', r.color)}>
                    <Icon className="w-2.5 h-2.5" />
                  </div>
                );
              })}
            </div>
            <span className="ml-1">{total}</span>
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          <button onClick={() => setShowComments((c) => !c)} className="hover:underline">
            {post.commentCount} comments
          </button>
          {(post.shareCount ?? 0) > 0 && (
            <span>{post.shareCount} share{post.shareCount === 1 ? '' : 's'}</span>
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="px-2 py-1 flex items-center">
        <div
          className="relative flex-1"
          onMouseEnter={() => setShowReactionPicker(true)}
          onMouseLeave={() => setShowReactionPicker(false)}
        >
          <button
            onClick={() => reactMutation.mutate(post.userReaction || 'like')}
            className={cn(
              'w-full flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#3a3b3c] transition-colors',
              currentReaction ? currentReaction.color : 'text-gray-400',
            )}
          >
            {currentReaction ? <currentReaction.icon className="w-5 h-5" /> : <ThumbsUp className="w-5 h-5" />}
            <span className="font-medium text-sm">{currentReaction?.label ?? 'Like'}</span>
          </button>
          <AnimatePresence>
            {showReactionPicker && (
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.9 }}
                className="absolute bottom-full left-0 mb-1 flex gap-1 p-2 bg-[#242526] rounded-full shadow-xl border border-gray-700 z-10"
              >
                {REACTIONS.map((r) => {
                  const Icon = r.icon;
                  return (
                    <button
                      key={r.id}
                      onClick={() => {
                        reactMutation.mutate(r.id);
                        setShowReactionPicker(false);
                      }}
                      title={r.label}
                      className="p-1.5 rounded-full hover:bg-[#3a3b3c] hover:scale-125 transition-all"
                    >
                      <Icon className={cn('w-6 h-6', r.color)} />
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          onClick={() => setShowComments((c) => !c)}
          className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#3a3b3c] text-gray-400 transition-colors"
        >
          <MessageCircle className="w-5 h-5" />
          <span className="font-medium text-sm">Comment</span>
        </button>

        <button
          onClick={() => setShowShare(true)}
          className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#3a3b3c] text-gray-400 transition-colors"
        >
          <Share2 className="w-5 h-5" />
          <span className="font-medium text-sm">Share</span>
        </button>

        <button
          type="button"
          onClick={() => setShowKeep((open) => !open)}
          aria-expanded={showKeep}
          className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-[#3a3b3c] text-gray-400 transition-colors"
        >
          <Bookmark className="w-5 h-5" />
          <span className="font-medium text-sm">Keep</span>
        </button>
      </div>

      {showKeep && <PostKeepMenu post={post} viewerId={viewerId} />}

      {/* Comments */}
      {showComments && <CommentThread postId={post.id} viewerId={viewerId} />}

      {/* Modals */}
      <AnimatePresence>
        {showBreakdown && <ReactionBreakdown postId={post.id} onClose={() => setShowBreakdown(false)} />}
        {showShare && <ShareModal post={post} onClose={() => setShowShare(false)} />}
      </AnimatePresence>
      {reporting && (
        <ReportDialog
          targetType="post"
          targetId={post.id}
          authorName={authorName}
          onClose={() => setReporting(false)}
        />
      )}
    </article>
  );
}

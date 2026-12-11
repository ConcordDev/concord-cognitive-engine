'use client';

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { BookmarkFolderPicker } from '@/components/feed/BookmarkFolderPicker';
import { WaveformPlayer, type AudioAttachment } from '@/app/lenses/feed/WaveformPlayer';
import { subscribe } from '@/lib/realtime/socket';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useFeedPosts, type FeedTab } from '@/components/feed/useFeedPosts';
import { Virtuoso } from 'react-virtuoso';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { TEXT_LIMITS } from '@/lib/bounds';
import { api, apiHelpers, lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Heart,
  MessageCircle,
  Repeat2,
  Share,
  Bookmark,
  MoreHorizontal,
  Image as ImageIcon,
  BarChart3,
  Verified,
  Search,
  Link2,
  Newspaper,
  Palette,
  Users,
  TrendingUp,
  Eye,
  Globe,
  Link,
  Trash2,
  Send,
  Flag,
  Loader2,
  X,
  Hash,
  ArrowUpDown,
  UserCog,
  Layers,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/common/EmptyState';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { useUIStore } from '@/store/ui';
import { useAuth } from '@/hooks/useAuth';
import { FeedbackWidget } from '@/components/feedback/FeedbackWidget';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { VisionAnalyzeButton } from '@/components/common/VisionAnalyzeButton';
import { ProvenanceBadge } from '@/components/dtu/ProvenanceBadge';
import { ReportButton } from '@/components/common/ReportButton';
import { StoriesBar } from '@/components/social/StoriesBar';
import { SuggestedFollows } from '@/components/social/SuggestedFollows';
import { PresenceIndicator } from '@/components/social/PresenceIndicator';
import { SocialCommerceTag } from '@/components/social/SocialCommerceTag';
import { buyTaggedListing, type TaggedListing } from '@/lib/feed/tagged-purchase';
import { CrossPostExternal } from '@/components/social/CrossPostExternal';
import { Discovery } from '@/components/social/Discovery';
import { FeedSchedulerPanel } from '@/components/feed/FeedSchedulerPanel';
import { FeedSearchResults } from '@/components/feed/FeedSearchResults';
import { TrendingTopics } from '@/components/social/TrendingTopics';
import { PullToSubstrate } from '@/components/lens/PullToSubstrate';
import { FeedBanner } from '@/components/lens/FeedBanner';
import { StreakIndicator } from '@/components/social/StreakIndicator';
import { NotificationCenter } from '@/components/social/NotificationCenter';
import { DMIndicator } from '@/components/social/DMIndicator';
import { ShoppingBag, Tag } from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────────

type PostType = 'text' | 'audio' | 'release' | 'art' | 'collab';

interface PostAuthor {
  id: string;
  name: string;
  handle: string;
  gradient: string;
  verified: boolean;
}


interface ReleaseAttachment {
  title: string;
  artist: string;
  coverGradient: string;
  trackCount: number;
  tracks: string[];
  releaseDate: string;
}

interface ArtAttachment {
  images: { gradient: string; label: string }[];
}

interface CollabAttachment {
  sessionName: string;
  participants: number;
  maxParticipants: number;
  genre: string;
}

interface FeedPost {
  id: string;
  type: PostType;
  author: PostAuthor;
  content: string;
  createdAt: string;
  likes: number;
  comments: number;
  reposts: number;
  shares: number;
  views: number;
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
  audio?: AudioAttachment;
  release?: ReleaseAttachment;
  art?: ArtAttachment;
  collab?: CollabAttachment;
  tags?: string[];
  dtuId?: string;
  dtuSource?: string;
  dtuMeta?: Record<string, unknown>;
  taggedProducts?: {
    listingId: string;
    title: string;
    price: number;
    imageUrl?: string;
    sellerId?: string;
  }[];
  linkedDTUs?: { dtuId: string; title: string; type?: string }[];
}

interface TrendingTopic {
  id: string;
  tag: string;
  category: string;
  posts: number;
}

interface MiniRelease {
  id: string;
  title: string;
  artist: string;
  gradient: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const gradients = [
  'from-neon-cyan to-blue-600',
  'from-neon-purple to-pink-600',
  'from-neon-pink to-rose-600',
  'from-neon-green to-emerald-600',
  'from-amber-400 to-orange-600',
  'from-violet-500 to-indigo-600',
  'from-teal-400 to-cyan-600',
  'from-rose-400 to-red-600',
];

const _pickGrad = (i: number) => gradients[i % gradients.length];

// Honest "no waveform data" placeholder — a flat line, not a curve shaped
// to look like real audio. Replaces a `Math.sin(...)`-generated fake
// waveform that used to be substituted whenever a post's real `audio.waveform`
// (sourced from the media DTU, which itself is honestly `null` when the
// server hasn't been given real client-computed peaks — see
// server/lib/media-dtu.js#generateWaveform) was empty. A flat placeholder
// reads as "no data" instead of fabricating a shape nobody measured.
const FLAT_WAVEFORM_PLACEHOLDER = (len = 32): number[] => Array.from({ length: len }, () => 8);

// ── Data (all from backend — no mock data) ───────────────────────────────────

const _INITIAL_AUTHORS: PostAuthor[] = [];
const TRENDING_TOPICS: TrendingTopic[] = [];

const NEW_RELEASES: MiniRelease[] = [];

// ── Subcomponents ──────────────────────────────────────────────────────────────

function ReleaseCard({ release }: { release: ReleaseAttachment }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-3 rounded-xl bg-lattice-deep border border-lattice-border overflow-hidden"
    >
      <div className="flex">
        <div
          className={cn(
            'w-28 h-28 flex-shrink-0 bg-gradient-to-br flex items-center justify-center',
            release.coverGradient
          )}
        >
          <Newspaper className="w-10 h-10 text-white/60" />
        </div>
        <div className="flex-1 p-3 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-neon-pink-bright bg-neon-pink/10 px-2 py-0.5 rounded-full">
              New Release
            </span>
          </div>
          <h4 className="font-bold text-white text-sm truncate">{release.title}</h4>
          <p className="text-xs text-gray-400">
            {release.artist} &middot; {release.trackCount} tracks
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {(release.tracks || []).slice(0, 3).map((t, i) => (
              <span key={i} className="text-[11px] text-gray-400">
                {i + 1}. {t}
                {i < 2 ? ',' : ''}
              </span>
            ))}
            {release.trackCount > 3 && (
              <span className="text-[11px] text-neon-cyan">+{release.trackCount - 3} more</span>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function ArtGallery({ images }: { images: ArtAttachment['images'] }) {
  const safeImages = images || [];
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        'mt-3 grid gap-1 rounded-xl overflow-hidden border border-lattice-border',
        safeImages.length === 1 && 'grid-cols-1',
        safeImages.length === 2 && 'grid-cols-2',
        safeImages.length === 3 && 'grid-cols-2',
        safeImages.length >= 4 && 'grid-cols-2'
      )}
    >
      {safeImages.map((img, i) => (
          <div
          key={i}
          className={cn(
            'bg-gradient-to-br flex items-center justify-center relative group',
            img.gradient,
            safeImages.length === 1
              ? 'h-64'
              : safeImages.length === 3 && i === 0
                ? 'row-span-2 h-full min-h-[200px]'
                : 'h-32'
          )}
        >
          <Palette className="w-8 h-8 text-white/30" />
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-end p-2">
            <span className="text-[10px] text-white/0 group-hover:text-white/80 transition-colors">
              {img.label}
            </span>
          </div>
        </div>
      ))}
    </motion.div>
  );
}

function CollabCard({ collab }: { collab: CollabAttachment }) {
  const spotsLeft = collab.maxParticipants - collab.participants;
  const joinMutation = useMutation({
    mutationFn: () =>
      // The server joins the signed-in account (req.user.id); sending a placeholder
      // userId made the actor-identity guard refuse it (403 not_your_account).
      apiHelpers.artistry.collab.sessions.join(collab.sessionName, {}),
    onSuccess: () =>
      useUIStore
        .getState()
        .addToast({ type: 'success', message: `Joined "${collab.sessionName}"` }),
    onError: () => {
      useUIStore
        .getState()
        .addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-3 rounded-xl bg-gradient-to-r from-neon-purple/10 to-neon-cyan/10 border border-neon-purple/30 p-4"
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Users className="w-4 h-4 text-neon-purple" />
            <span className="text-sm font-bold text-white">{collab.sessionName}</span>
          </div>
          <p className="text-xs text-gray-400">
            {collab.genre} &middot; {collab.participants}/{collab.maxParticipants} joined &middot;{' '}
            {spotsLeft} spot{spotsLeft !== 1 ? 's' : ''} left
          </p>
        </div>
        <button
          onClick={() => joinMutation.mutate()}
          disabled={joinMutation.isPending || spotsLeft <= 0}
          className="px-4 py-1.5 bg-neon-purple text-white text-sm font-bold rounded-full hover:bg-neon-purple/80 transition-colors disabled:opacity-50"
        >
          {joinMutation.isPending ? 'Joining...' : 'Join'}
        </button>
      </div>
    </motion.div>
  );
}

export const FEED_COMPOSE_EVENT = 'feed:compose';
let feedComposePending = false;

/** Focus the compose box, even when the timeline panel is not mounted yet. */
export function requestFeedCompose() {
  feedComposePending = true;
  window.dispatchEvent(new Event(FEED_COMPOSE_EVENT));
}

// ── Main Component ─────────────────────────────────────────────────────────────

function YourPosts({
  items,
  userId,
}: {
  items: Array<{ id: string; ownerId?: string; title?: string; data?: Record<string, unknown> }>;
  userId: string | null;
}) {
  const mine = userId ? items.filter((li) => li.ownerId === userId) : [];
  return (
    <div className="panel p-4 space-y-2">
      <h2 className="font-semibold text-sm text-white">Your posts</h2>
      {mine.length === 0 ? (
        <p className="text-xs text-gray-400">
          {userId
            ? 'Posts you publish show up here. Nothing of yours is in this list yet.'
            : 'Sign in to see the posts you published.'}
        </p>
      ) : (
        <ul className="space-y-1">
          {mine.slice(0, 8).map((li) => {
            const body = typeof li.data?.content === 'string' ? li.data.content : '';
            const label = li.title || body || 'Untitled post';
            return (
              <li key={li.id} className="text-sm text-gray-200 truncate">
                {label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function FeedTimelinePanel({
  tab,
  onDiscover,
  onNavigateToUser,
}: {
  tab: FeedTab;
  onDiscover?: () => void;
  onNavigateToUser?: (uid: string) => void;
}) {
  const {
    latestData: realtimeData,
    alerts: realtimeAlerts,
    insights: realtimeInsights,
    isLive,
    lastUpdated,
  } = useRealtimeLens('feed');
  const { user: feedUser } = useAuth();

  // ── Feed presence ──────────────────────────────────────────
  // Who's on the feed right now. 30s poll against /api/presence/active
  // which is fed by the per-user activity tracker in makeCtx().
  const { data: presenceResp } = useQuery({
    queryKey: ['feed-presence'],
    queryFn: () =>
      api
        .get<{
          ok: boolean;
          users: Array<{ userId: string; displayName: string; status: 'active' | 'idle' }>;
        }>('/api/presence/active?lens=feed&windowMs=300000&limit=20')
        .then((r) => r.data),
    refetchInterval: 30_000,
  });
  const presenceUsers = presenceResp?.users || [];
  const { user: authUser } = useAuth();

  const queryClient = useQueryClient();

  // ── Live timeline-post arrival pill ────────────────────────
  // Real, non-throttled backend broadcast: server.js emits 'timeline:post'
  // for every DTU tagged 'timeline' with privacy:'public' the instant it's
  // created, so peers see it without waiting for a poll. Until now nothing
  // subscribed to it (dead_socket_emit, DET-C backlog). Rather than
  // auto-invalidating the infinite-scroll query (which would yank the
  // reader's scroll position), this surfaces a dismissible "N new" pill —
  // the reader opts into the refresh, same pattern as Twitter/Bluesky-style
  // feeds. Count-only; doesn't matter if the arrival is the viewer's own
  // post echoed back.
  const [newPostCount, setNewPostCount] = useState(0);
  useEffect(() => {
    const off = subscribe<{ dtuId?: string }>('timeline:post', () => {
      setNewPostCount((n) => n + 1);
    });
    return off;
  }, []);
  const showNewPosts = useCallback(() => {
    setNewPostCount(0);
    queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
  }, [queryClient]);

  // Backend action wiring
  const runFeedAction = useRunArtifact('feed');
  const [feedActionResult, setFeedActionResult] = useState<Record<string, unknown> | null>(null);
  const [feedRunning, setFeedRunning] = useState<string | null>(null);

  const handleFeedAction = async (action: string) => {
    const targetId = postLensItems?.[0]?.id;
    if (!targetId) return;
    setFeedRunning(action);
    try {
      const res = await runFeedAction.mutateAsync({ id: targetId, action });
      if (res.ok === false) {
        setFeedActionResult({
          _action: action,
          message: `Action failed: ${(res as Record<string, unknown>).error || 'Unknown error'}`,
        });
      } else {
        setFeedActionResult({ _action: action, ...(res.result as Record<string, unknown>) });
      }
    } catch (e) {
      console.error(`Feed action ${action} failed:`, e);
      setFeedActionResult({
        message: `Action failed: ${e instanceof Error ? e.message : 'Unknown error'}`,
      });
    }
    setFeedRunning(null);
  };

  const [newPost, setNewPost] = useState('');
  const [postPrivacy, setPostPrivacy] = useState<'public' | 'private'>('public');
  // FIX-feed-008 (composer leg): this composer carried no counter and
  // no limit at all — a post of any length typed and published with
  // zero feedback. The platform convention (QuickPostComposer, on the
  // same createPost path) is the TEXT_LIMITS.post ceiling with a live
  // remaining counter, an over-limit alert, and Post disabled while
  // over. Mirror that idiom here.
  const postRemaining = TEXT_LIMITS.post - newPost.length;
  const postOverLimit = postRemaining < 0;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const composeRef = useRef<HTMLTextAreaElement>(null);

  // Product tagging state for compose
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [taggedProducts, setTaggedProducts] = useState<
    TaggedListing[]
  >([]);
  const [purchaseLoading, setPurchaseLoading] = useState<string | null>(null);
  const [purchaseSuccess, setPurchaseSuccess] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<{ listingId: string; message: string } | null>(null);

  // Real, active marketplace listings for product tagging. A tag stores the
  // listing's own id, title and price (display only); the price charged is
  // always read from the listing at purchase time.
  const { data: marketplaceListings } = useQuery({
    queryKey: ['marketplace-listings-picker', productSearch],
    queryFn: async () => {
      const res = await api
        .get('/api/economy/marketplace/listings', {
          params: { q: productSearch.trim() || undefined, limit: 20 },
        })
        .catch(() => null);
      return (res?.data?.items || []) as { id: string; title: string; price: number; sellerId?: string }[];
    },
    enabled: showProductPicker,
  });

  // Buying a tagged product is a real marketplace purchase: only the listing
  // id is sent; the server reads price and seller from the listing, records
  // the purchase and delivers the buyer's entitlement.
  const handleInlinePurchase = async (product: TaggedListing) => {
    setPurchaseLoading(product.listingId);
    setPurchaseSuccess(null);
    setPurchaseError(null);
    const result = await buyTaggedListing((url, body) => api.post(url, body), product.listingId);
    if (result.ok) {
      setPurchaseSuccess(product.listingId);
      setTimeout(() => setPurchaseSuccess(null), 3000);
    } else {
      setPurchaseError({ listingId: product.listingId, message: result.message });
    }
    setPurchaseLoading(null);
  };

  const {
    isError: isError,
    error: error,
    refetch: refetch,
    items: postLensItems,
    create: createLensPost,
    remove: removeLensPost,
  } = useLensData<Record<string, unknown>>('feed', 'post', {
    seed: [],
  });

  const fallbackPosts: FeedPost[] =
    postLensItems.length > 0
      ? postLensItems.map(
          (li) =>
            ({ id: li.id, ...(li.data as Record<string, unknown>) }) as unknown as FeedPost,
        )
      : [];
  const {
    feedPosts,
    isLoading,
    isError: isError2,
    error: error2,
    refetch: refetch2,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useFeedPosts(tab, fallbackPosts);

  const {
    data: trending,
    isError: isError3,
    error: error3,
    refetch: refetch3,
  } = useQuery<TrendingTopic[]>({
    // Own cache key: the shared TrendingTopics component reads the same
    // endpoint under 'trending-topics' but caches the raw envelope topics
    // ({tag, count}) — one cache entry serving two shapes meant mount
    // order decided which panel saw which, and the two Trending panels
    // contradicted each other in one settled view (R4 Feed F6). This
    // panel maps the endpoint's rows directly under its own key and
    // never falls back to tag counts over the DTU corpus, a different
    // store (D6: one trending store for both panels).
    queryKey: ['feed-trending-topics'],
    queryFn: async () => {
      try {
        const r = await api
          .get('/api/social/topics/trending', { params: { limit: 10 } })
          .catch(() => null);
        const topics = r?.data?.topics || [];
        if (!Array.isArray(topics)) return [];
        return topics.map((t: Record<string, unknown>, i: number) => ({
          id: `t-${i}`,
          tag: `#${(t.tag as string) || (t.topic as string) || ''}`,
          category:
            (t.category as string) || ['News', 'Tech', 'Community', 'Creative', 'Science'][i % 5],
          posts: (t.count as number) ?? (t.posts as number) ?? 0,
        }));
      } catch {
        return [];
      }
    },
  });

  const postMutation = useMutation({
    mutationFn: ({ content, privacy }: { content: string; privacy: 'public' | 'private' }) =>
      api.post('/api/social/post', {
        content,
        mediaType: 'text',
        tags: [],
        privacy,
        taggedProducts: taggedProducts.length > 0 ? taggedProducts : undefined,
      }),
    onSuccess: (response, { content }) => {
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      // FIX-feed-008 (analytics leg): this mirror is what the 'Your
      // posts' panel lists. It carries the social post's id from now
      // on so deleting the post can take its mirror with it (below) —
      // a deleted post's record used to persist here with no surface
      // control that could remove it.
      const socialPostId = (response as { data?: { post?: { id?: string } } })?.data?.post?.id;
      createLensPost({
        title: content.slice(0, 80),
        data: {
          content,
          ...(socialPostId ? { socialPostId } : {}),
          type: 'text',
          taggedProducts,
          createdAt: new Date().toISOString(),
          likes: 0,
          comments: 0,
          reposts: 0,
          shares: 0,
          views: 0,
          liked: false,
          reposted: false,
          bookmarked: false,
        },
      });
      setTaggedProducts([]);
      setNewPost('');
    },
    onError: (err) => {
      console.error('Failed to create post:', err instanceof Error ? err.message : err);
    },
  });

  // Fire-and-forget training signal for the feed domain's real "For You"
  // affinity model (feed.record-interaction — see FeedToolsPanel's
  // ForYouTool). Best-effort: a failure here never blocks the real
  // like/repost/bookmark action, it only means one signal doesn't land.
  const recordFeedInteraction = useCallback((authorId: string | undefined, kind: 'like' | 'reply' | 'repost' | 'bookmark') => {
    if (!authorId) return;
    void lensRun('feed', 'record-interaction', { authorId, kind }).catch(() => { /* best-effort */ });
  }, []);

  const likeMutation = useMutation({
    mutationFn: ({ postId }: { postId: string; authorId?: string }) => api.post('/api/social/react', { postId, type: 'like' }),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      recordFeedInteraction(vars.authorId, 'like');
    },
    onError: () => {
      useUIStore
        .getState()
        .addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });

  const repostMutation = useMutation({
    mutationFn: ({ postId }: { postId: string; authorId?: string }) => api.post('/api/social/share', { postId }),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      useUIStore.getState().addToast({ type: 'success', message: 'Reposted!' });
      recordFeedInteraction(vars.authorId, 'repost');
    },
    onError: () => {
      useUIStore
        .getState()
        .addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });

  // Shelve a plain bookmark into the caller's default "Saved" folder in
  // the same act (R4 Feed F4 / D4's one store-write). The affinity signal
  // already fired on every bookmark, but a folder-less bookmark landed
  // nowhere shelved, so the Saved view read "0 saved" while Tools
  // counted the bookmark. Best-effort: a shelving failure never blocks
  // or reports over the bookmark itself.
  const shelveBookmark = useCallback(async (postId: string, bookmarked: boolean) => {
    try {
      const listed = await lensRun<{ folders: Array<{ id: string; name: string }> }>('feed', 'folder-list', {});
      let folders = listed.data?.result?.folders || [];
      let saved = folders.find((f) => f.name === 'Saved');
      if (!saved && bookmarked) {
        const created = await lensRun<{ folder: { id: string; name: string } }>('feed', 'folder-create', { name: 'Saved' });
        saved = created.data?.result?.folder;
        if (!saved) return;
        folders = [...folders, saved];
      }
      if (!saved) return;
      await lensRun('feed', 'folder-add-item', {
        folderId: saved.id,
        postId,
        op: bookmarked ? 'add' : 'remove',
      });
    } catch {
      /* best-effort — the bookmark itself already landed */
    }
  }, []);

  const bookmarkMutation = useMutation({
    mutationFn: ({ postId }: { postId: string; authorId?: string }) => api.post('/api/social/bookmark', { postId }),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      queryClient.invalidateQueries({ queryKey: ['feed-my-bookmarks'] });
      recordFeedInteraction(vars.authorId, 'bookmark');
      const body = (res?.data || {}) as { bookmarked?: boolean };
      if (typeof body.bookmarked === 'boolean') {
        void shelveBookmark(vars.postId, body.bookmarked);
      }
    },
    onError: () => {
      useUIStore
        .getState()
        .addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });

  const shareMutation = useMutation({
    mutationFn: async (postId: string) => {
      if (navigator.share) {
        await navigator.share({
          title: 'Concord Post',
          url: `${window.location.origin}/lenses/feed?post=${postId}`,
        });
      } else {
        await navigator.clipboard.writeText(`${window.location.origin}/lenses/feed?post=${postId}`);
        useUIStore.getState().addToast({ type: 'success', message: 'Link copied to clipboard' });
      }
    },
    onError: () => {
      useUIStore
        .getState()
        .addToast({ type: 'error', message: 'Operation failed. Please try again.' });
    },
  });

  // Comment & post options state
  const [expandedComments, setExpandedComments] = useState<string | null>(null);
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [postComments, setPostComments] = useState<
    Record<
      string,
      { id: string; userId: string; content: string; createdAt: string; replies?: unknown[] }[]
    >
  >({});
  const [postMenuOpen, setPostMenuOpen] = useState<string | null>(null);

  const commentMutation = useMutation({
    mutationFn: ({ postId, content }: { postId: string; content: string }) =>
      api.post('/api/social/comment', { postId, content }),
    onSuccess: (_data, { postId }) => {
      setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      // Refetch comments for this post
      api
        .get(`/api/social/comments/${postId}`)
        .then((res) => {
          setPostComments((prev) => ({ ...prev, [postId]: res.data?.comments || [] }));
        })
        .catch((e) => {
          console.warn('Failed to refetch comments:', e);
        });
    },
    onError: () => {
      useUIStore.getState().addToast({ type: 'error', message: 'Failed to add comment' });
    },
  });

  const deletePostMutation = useMutation({
    mutationFn: ({ postId }: { postId: string; content?: string }) => api.delete(`/api/social/post/${postId}`),
    onSuccess: (_data, { postId, content }) => {
      queryClient.invalidateQueries({ queryKey: ['feed-posts'] });
      // FIX-feed-008 (analytics leg): deleting a post also removes its
      // 'Your posts' mirror artifact — matched by the socialPostId the
      // composer now stamps, or, for mirrors created before that
      // stamp existed, by identical content from the same author.
      for (const li of postLensItems) {
        const d = (li.data || {}) as Record<string, unknown>;
        const stamped = typeof d.socialPostId === 'string' && d.socialPostId === postId;
        const legacy = !d.socialPostId && !!content && d.content === content && li.ownerId === authUser?.id;
        if (stamped || legacy) void removeLensPost(li.id);
      }
      useUIStore.getState().addToast({ type: 'success', message: 'Post deleted' });
      setPostMenuOpen(null);
    },
    onError: () => {
      useUIStore.getState().addToast({ type: 'error', message: 'Failed to delete post' });
    },
  });

  const toggleComments = useCallback(
    (postId: string) => {
      if (expandedComments === postId) {
        setExpandedComments(null);
        return;
      }
      setExpandedComments(postId);
      // Fetch comments from backend
      api
        .get(`/api/social/comments/${postId}`)
        .then((res) => {
          setPostComments((prev) => ({ ...prev, [postId]: res.data?.comments || [] }));
        })
        .catch((e) => {
          console.warn('Failed to fetch comments:', e);
        });
    },
    [expandedComments]
  );

  const handleComposeHint = useCallback((hint: string) => {
    setNewPost((prev) => (prev ? `${prev}\n[${hint}]` : `[${hint}]`));
    composeRef.current?.focus();
  }, []);

  useEffect(() => {
    const focusCompose = () => {
      if (!composeRef.current) return;
      feedComposePending = false;
      composeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      composeRef.current?.focus();
    };
    if (feedComposePending) {
      feedComposePending = false;
      requestAnimationFrame(focusCompose);
    }
    window.addEventListener(FEED_COMPOSE_EVENT, focusCompose);
    return () => window.removeEventListener(FEED_COMPOSE_EVENT, focusCompose);
  }, []);

  const formatTime = useCallback((dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'now';
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(diff / 3600000);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(diff / 86400000);
    if (days < 7) return `${days}d`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }, []);

  const formatNumber = useCallback((num?: number | null) => {
    // Guard: post counts (comments/reposts/likes/views) can be undefined before the
    // backend hydrates them — calling .toString() on undefined crashed the whole lens.
    if (num == null || Number.isNaN(num)) return '0';
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
    return num.toString();
  }, []);

  const filteredPosts = useMemo(() => {
    if (!feedPosts) return [];
    let posts = feedPosts;
    if (tab === 'releases') posts = posts.filter((p) => p.type === 'release');
    if (tab === 'trending') posts = [...posts].sort((a, b) => b.views - a.views);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      posts = posts.filter(
        (p) =>
          p.content.toLowerCase().includes(q) ||
          p.author.name.toLowerCase().includes(q) ||
          p.author.handle.toLowerCase().includes(q) ||
          p.tags?.some((t) => t.toLowerCase().includes(q))
      );
    }
    return posts;
  }, [feedPosts, tab, searchQuery]);

  if (isError || isError2 || isError3) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState
          error={error?.message || error2?.message || error3?.message}
          onRetry={() => {
            refetch();
            refetch2();
            refetch3();
          }}
        />
      </div>
    );
  }
  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <div className="flex">
      {/* ── Main Feed ─────────────────────────────────────────────────────── */}
      <main className="flex-1 max-w-2xl border-r border-lattice-border">
        <header className="sticky top-0 z-10 bg-lattice-bg/80 backdrop-blur-md border-b border-lattice-border px-4 py-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white capitalize">{tab.replace('-', ' ')}</h2>
            <div className="flex items-center gap-2">
              <StreakIndicator userId="current-user" className="mr-1" />
              <DMIndicator userId="current-user" />
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-2">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="feed" data={realtimeData || {}} compact />
            {realtimeAlerts.length > 0 && (
              <span className="text-xs px-2 py-0.5 rounded bg-yellow-500/10 text-yellow-400">
                {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>
        </header>

        {/* Feed Banner */}
        <div className="px-4 py-2 border-b border-lattice-border">
          <FeedBanner domain="feed" />
        </div>

        {/* Stories Bar — prominent with gradient border */}
        <StoriesBar
          currentUserId="current-user"
          className="border-b border-lattice-border bg-gradient-to-r from-blue-500/5 via-transparent to-pink-500/5 py-1"
        />

        {/* Compose Box */}
        <div className="p-4 border-b border-lattice-border">
          <div className="flex gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-neon-cyan to-neon-purple flex-shrink-0" />
            <div className="flex-1">
              <textarea
                ref={composeRef}
                value={newPost}
                onChange={(e) => setNewPost(e.target.value)}
                placeholder="Share a thought, link, or start a discussion..."
                className="w-full bg-transparent text-base text-white placeholder-gray-600 resize-none focus:outline-none min-h-[60px]"
                rows={2}
              />
              <div className="flex items-center justify-between pt-3 border-t border-lattice-border">
                <div className="flex items-center gap-0.5 text-neon-cyan">
                  <button
                    onClick={() => handleComposeHint('Link')}
                    className="p-2 rounded-full hover:bg-neon-cyan/10 transition-colors"
                    title="Attach link"
                  >
                    <Link className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => handleComposeHint('Audio')}
                    className="p-2 rounded-full hover:bg-neon-cyan/10 transition-colors"
                    title="Attach audio"
                  >
                    <Globe className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => handleComposeHint('Image')}
                    className="p-2 rounded-full hover:bg-neon-cyan/10 transition-colors"
                    title="Attach image"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => handleComposeHint('DTU Link')}
                    className="p-2 rounded-full hover:bg-neon-cyan/10 transition-colors"
                    title="Link DTU"
                  >
                    <Link2 className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => handleComposeHint('Poll')}
                    className="p-2 rounded-full hover:bg-neon-cyan/10 transition-colors"
                    title="Add poll"
                  >
                    <BarChart3 className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => setShowProductPicker(!showProductPicker)}
                    className={cn(
                      'p-2 rounded-full hover:bg-neon-green/10 transition-colors',
                      showProductPicker && 'bg-neon-green/10 text-neon-green'
                    )}
                    title="Tag Product"
                  >
                    <ShoppingBag className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => handleComposeHint('Link DTU')}
                    className="p-2 rounded-full hover:bg-neon-purple/10 transition-colors text-neon-purple-bright"
                    title="Link DTU"
                  >
                    <Tag className="w-5 h-5" />
                  </button>
                  <VisionAnalyzeButton
                    domain="feed"
                    prompt="Describe this image for use as alt text in a social media post. Be concise but descriptive. Also suggest relevant hashtags."
                    onResult={(res) => {
                      setNewPost((prev) =>
                        prev ? `${prev}\n\n[Alt: ${res.analysis}]` : `[Alt: ${res.analysis}]`
                      );
                    }}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-full border border-lattice-border overflow-hidden text-xs" role="group" aria-label="Post audience">
                    <button
                      type="button"
                      onClick={() => setPostPrivacy('public')}
                      aria-pressed={postPrivacy === 'public'}
                      className={cn(
                        'px-3 py-1',
                        postPrivacy === 'public' ? 'bg-neon-cyan text-black font-bold' : 'text-gray-400 hover:text-white',
                      )}
                    >
                      Public
                    </button>
                    <button
                      type="button"
                      onClick={() => setPostPrivacy('private')}
                      aria-pressed={postPrivacy === 'private'}
                      className={cn(
                        'px-3 py-1',
                        postPrivacy === 'private' ? 'bg-white text-black font-bold' : 'text-gray-400 hover:text-white',
                      )}
                    >
                      Private
                    </button>
                  </div>
                  <span className={cn('text-xs tabular-nums', postOverLimit ? 'text-rose-400' : 'text-gray-500')} aria-label={`${newPost.length} of ${TEXT_LIMITS.post} characters`}>
                    {postRemaining}
                  </span>
                  {postOverLimit && (
                    <span role="alert" className="text-xs text-rose-300">
                      {`${-postRemaining} over the ${TEXT_LIMITS.post}-character limit — trim to post.`}
                    </span>
                  )}
                  <button
                    onClick={() => postMutation.mutate({ content: newPost, privacy: postPrivacy })}
                    disabled={!newPost.trim() || postMutation.isPending || postOverLimit}
                    className="px-5 py-1.5 bg-neon-cyan text-black font-bold rounded-full hover:bg-neon-cyan/90 disabled:opacity-40 transition-colors text-sm"
                  >
                    {postMutation.isPending ? 'Posting...' : 'Post'}
                  </button>
                </div>
              </div>

              {/* Tagged Products Display */}
              {taggedProducts.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {taggedProducts.map((p) => (
                    <span
                      key={p.listingId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neon-green/10 text-neon-green text-xs font-medium border border-neon-green/20"
                    >
                      <ShoppingBag className="w-3 h-3" />
                      {p.title} ({p.price} CC)
                      <button
                        onClick={() =>
                          setTaggedProducts((prev) =>
                            prev.filter((tp) => tp.listingId !== p.listingId)
                          )
                        }
                        className="ml-0.5 hover:text-red-400"
                      >
                        <span className="text-xs">x</span>
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Product Picker */}
              {showProductPicker && (
                <div className="mt-2 p-3 rounded-xl bg-lattice-deep border border-neon-green/20">
                  <div className="flex items-center gap-2 mb-2">
                    <ShoppingBag className="w-4 h-4 text-neon-green" />
                    <span className="text-sm font-medium text-neon-green">Tag Product</span>
                  </div>
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search marketplace listings..."
                    className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-neon-green mb-2"
                  />
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {(marketplaceListings || [])
                      .slice(0, 8)
                      .map(
                        (item) => {
                          const alreadyTagged = taggedProducts.some((t) => t.listingId === item.id);
                          return (
                            <button
                              key={item.id}
                              disabled={alreadyTagged}
                              onClick={() => {
                                setTaggedProducts((prev) => [
                                  ...prev,
                                  {
                                    listingId: item.id,
                                    title: item.title,
                                    price: item.price,
                                    sellerId: item.sellerId,
                                  },
                                ]);
                              }}
                              className={cn(
                                'w-full flex items-center justify-between p-2 rounded-lg text-left text-sm transition-colors',
                                alreadyTagged
                                  ? 'opacity-50 cursor-not-allowed bg-lattice-surface'
                                  : 'hover:bg-lattice-surface'
                              )}
                            >
                              <div className="flex-1 min-w-0">
                                <p className="text-white font-medium truncate">{item.title}</p>
                                <p className="text-xs text-gray-400 truncate">{item.price} CC</p>
                              </div>
                              {alreadyTagged ? (
                                <span className="text-xs text-neon-green ml-2">Tagged</span>
                              ) : (
                                <span className="text-xs text-gray-400 ml-2">+ Tag</span>
                              )}
                            </button>
                          );
                        }
                      )}
                    {(marketplaceListings || []).length === 0 && (
                      <p className="text-xs text-gray-400 text-center py-2">
                        No active listings match
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => setShowProductPicker(false)}
                    className="mt-2 text-xs text-gray-400 hover:text-white"
                  >
                    Close picker
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {tab === 'trending' && (
          <div className="p-4 border-b border-lattice-border">
            <Discovery
              currentUserId="current-user"
              onNavigateToUser={(uid) => (onNavigateToUser ? onNavigateToUser(uid) : setSearchQuery(uid))}
              onNavigateToContent={(cid) => setSearchQuery(cid)}
            />
          </div>
        )}

        {/* Post Feed */}
        <div>
          {newPostCount > 0 && (
            <div className="sticky top-0 z-10 flex justify-center py-2">
              <button
                onClick={showNewPosts}
                className="rounded-full bg-neon-cyan/90 px-4 py-1.5 text-xs font-medium text-black shadow-lg hover:bg-neon-cyan transition-colors"
              >
                {newPostCount} new post{newPostCount !== 1 ? 's' : ''} — tap to show
              </button>
            </div>
          )}
          {isLoading ? (
            <div className="p-4 space-y-6">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="animate-pulse flex gap-3">
                  <div className="w-10 h-10 rounded-full bg-lattice-surface" />
                  <div className="flex-1 space-y-3">
                    <div className="h-4 bg-lattice-surface rounded w-1/3" />
                    <div className="h-4 bg-lattice-surface rounded w-4/5" />
                    <div className="h-4 bg-lattice-surface rounded w-1/2" />
                    {i % 2 === 0 && <div className="h-20 bg-lattice-surface rounded-xl" />}
                  </div>
                </div>
              ))}
            </div>
          ) : searchQuery.trim().length >= 2 ? (
            <FeedSearchResults query={searchQuery} onNavigateToUser={(uid) => (onNavigateToUser ? onNavigateToUser(uid) : setSearchQuery(uid))} />
          ) : filteredPosts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-gray-400">
              <MessageCircle className="w-16 h-16 mb-4 opacity-40" />
              <h3 className="text-lg font-medium mb-2 text-white">Nothing in your feed yet</h3>
              <p className="text-sm mb-6">
                Follow topics and sources to populate your feed, or create the first post.
              </p>
              <button
                onClick={() => onDiscover?.()}
                className="px-5 py-2 bg-neon-cyan/20 text-neon-cyan rounded-lg text-sm hover:bg-neon-cyan/30 transition-colors"
              >
                Discover sources
              </button>
            </div>
          ) : (
            <Virtuoso
              data={filteredPosts}
              useWindowScroll
              endReached={() => {
                if (hasNextPage && !isFetchingNextPage) fetchNextPage();
              }}
              overscan={400}
              itemContent={(idx, post) => (
                <motion.article
                  key={post.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(idx, 5) * 0.03, duration: 0.25 }}
                  className="p-4 border-b border-lattice-border hover:bg-lattice-surface/30 transition-colors"
                >
                  <div className="flex gap-3">
                    {/* Avatar — a profile link: opens the author's profile
                        in the feed's profile view (FIX-feed-profile-links). */}
                    <button
                      type="button"
                      onClick={() => onNavigateToUser?.(post.author.id)}
                      aria-label={`View ${post.author.name}'s profile`}
                      className={cn(
                        'w-10 h-10 rounded-full bg-gradient-to-br flex-shrink-0',
                        post.author.gradient
                      )}
                    />

                    <div className="flex-1 min-w-0">
                      {/* Post Header */}
                      <div className="flex items-center gap-1 text-sm">
                        <button
                          type="button"
                          onClick={() => onNavigateToUser?.(post.author.id)}
                          className="font-bold text-white hover:underline cursor-pointer truncate text-left"
                        >
                          {post.author.name}
                        </button>
                        {post.author.verified && (
                          <Verified className="w-4 h-4 text-neon-cyan fill-neon-cyan flex-shrink-0" />
                        )}
                        <span className="text-gray-400 truncate">@{post.author.handle}</span>
                        <span className="text-gray-600 flex-shrink-0">&middot;</span>
                        <span className="text-gray-400 hover:underline cursor-pointer flex-shrink-0">
                          {formatTime(post.createdAt)}
                        </span>
                        {post.dtuSource && (
                          <ProvenanceBadge
                            source={post.dtuSource}
                            model={post.dtuMeta?.model as string}
                            authority={post.dtuMeta?.authority as string}
                          />
                        )}
                        <div className="ml-auto relative flex-shrink-0">
                          <button
                            onClick={() =>
                              setPostMenuOpen(postMenuOpen === post.id ? null : post.id)
                            }
                            className="p-1 text-gray-600 hover:text-neon-cyan hover:bg-neon-cyan/10 rounded-full transition-colors"
                          aria-label="More options">
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                          <AnimatePresence>
                            {postMenuOpen === post.id && (
                              <motion.div
                                initial={{ opacity: 0, scale: 0.95, y: -4 }}
                                animate={{ opacity: 1, scale: 1, y: 0 }}
                                exit={{ opacity: 0, scale: 0.95, y: -4 }}
                                className="absolute right-0 top-8 z-20 w-44 bg-lattice-surface border border-lattice-border rounded-xl shadow-lg overflow-hidden"
                              >
                                {feedUser?.id && post.author?.id === feedUser.id && (
                                <StickyDeleteConfirm
                                  onConfirm={() => { deletePostMutation.mutate({ postId: post.id, content: post.content }); setPostMenuOpen(null); }}
                                  armLabel={<><Trash2 className="w-4 h-4" /> Delete Post</>}
                                  armAriaLabel="Delete post"
                                  confirmAriaLabel="Confirm delete post"
                                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-red-400 hover:bg-red-500/10 transition-colors"
                                />
                                )}
                                <button
                                  onClick={() => {
                                    bookmarkMutation.mutate({ postId: post.id, authorId: post.author?.id });
                                    setPostMenuOpen(null);
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-gray-300 hover:bg-lattice-deep transition-colors"
                                >
                                  <Bookmark className="w-4 h-4" />{' '}
                                  {post.bookmarked ? 'Remove Bookmark' : 'Bookmark'}
                                </button>
                                <button
                                  onClick={() => {
                                    shareMutation.mutate(post.id);
                                    setPostMenuOpen(null);
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-gray-300 hover:bg-lattice-deep transition-colors"
                                >
                                  <Share className="w-4 h-4" /> Copy Link
                                </button>
                                <button
                                  onClick={() => {
                                    useUIStore
                                      .getState()
                                      .addToast({ type: 'info', message: 'Post reported' });
                                    setPostMenuOpen(null);
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-gray-300 hover:bg-lattice-deep transition-colors"
                                >
                                  <Flag className="w-4 h-4" /> Report
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>

                      {/* Content */}
                      <p className="text-[15px] text-gray-200 mt-1 leading-relaxed whitespace-pre-wrap">
                        {post.content}
                      </p>

                      {/* Tags */}
                      {post.tags && post.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {post.tags.map((tag) => (
                            <span
                              key={tag}
                              className="text-xs text-neon-cyan hover:underline cursor-pointer"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Type-specific Content */}
                      {post.type === 'audio' && post.audio && (
                        <WaveformPlayer
                          {...post.audio}
                          waveform={
                            post.audio.waveform?.length ? post.audio.waveform : FLAT_WAVEFORM_PLACEHOLDER()
                          }
                        />
                      )}

                      {post.type === 'release' && post.release && (
                        <ReleaseCard release={post.release} />
                      )}

                      {post.type === 'art' && post.art && <ArtGallery images={post.art.images} />}

                      {post.type === 'collab' && post.collab && <CollabCard collab={post.collab} />}

                      {/* Inline Social Commerce: Tagged Products */}
                      {post.taggedProducts && post.taggedProducts.length > 0 && (
                        <div className="mt-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-xs text-neon-green/70">
                            <ShoppingBag className="w-3 h-3" />
                            <span>Tagged Products</span>
                          </div>
                          {post.taggedProducts.map((product) => (
                            <SocialCommerceTag
                              key={product.listingId}
                              listing={{
                                listingId: product.listingId,
                                title: product.title,
                                imageUrl: product.imageUrl,
                                price: product.price,
                                currency: 'CC',
                              }}
                              onBuy={(listingId) => {
                                const p = post.taggedProducts?.find(
                                  (tp) => tp.listingId === listingId
                                );
                                if (p) handleInlinePurchase(p);
                              }}
                              onNavigateToListing={(listingId) => {
                                window.open(`/lenses/marketplace?listing=${listingId}`, '_blank');
                              }}
                              className={cn(
                                purchaseLoading === product.listingId &&
                                  'opacity-60 pointer-events-none',
                                purchaseSuccess === product.listingId &&
                                  'border-green-500/50 bg-green-500/5'
                              )}
                            />
                          ))}
                          {purchaseSuccess &&
                            post.taggedProducts.some((p) => p.listingId === purchaseSuccess) && (
                              <p className="text-xs text-green-400 flex items-center gap-1">
                                <span>Purchase complete!</span>
                              </p>
                            )}
                          {purchaseError &&
                            post.taggedProducts.some((p) => p.listingId === purchaseError.listingId) && (
                              <p role="alert" className="text-xs text-red-400">
                                {purchaseError.message}
                              </p>
                            )}
                        </div>
                      )}

                      {/* Engagement Bar */}
                      <div className="flex items-center justify-between mt-3 max-w-md text-gray-400">
                        <button
                          onClick={() => toggleComments(post.id)}
                          className={cn(
                            'flex items-center gap-1.5 group',
                            expandedComments === post.id && 'text-blue-400'
                          )}
                        >
                          <div className="p-1.5 rounded-full group-hover:bg-blue-500/15 group-hover:text-blue-400 group-hover:scale-110 transition-all duration-200">
                            <MessageCircle
                              className={cn(
                                'w-4 h-4',
                                expandedComments === post.id && 'fill-current'
                              )}
                            />
                          </div>
                          <span className="text-xs group-hover:text-blue-400 transition-colors">
                            {formatNumber(post.comments)}
                          </span>
                        </button>

                        <button
                          onClick={() => repostMutation.mutate({ postId: post.id, authorId: post.author?.id })}
                          className={cn(
                            'flex items-center gap-1.5 group',
                            post.reposted && 'text-neon-green'
                          )}
                        >
                          <div className="p-1.5 rounded-full group-hover:bg-neon-green/15 group-hover:text-neon-green group-hover:scale-110 transition-all duration-200">
                            <Repeat2 className="w-4 h-4" />
                          </div>
                          <span className="text-xs group-hover:text-neon-green transition-colors">
                            {formatNumber(post.reposts)}
                          </span>
                        </button>

                        <button
                          onClick={() => likeMutation.mutate({ postId: post.id, authorId: post.author?.id })}
                          className={cn(
                            'flex items-center gap-1.5 group',
                            post.liked && 'text-neon-pink'
                          )}
                        >
                          <div className="p-1.5 rounded-full group-hover:bg-gradient-to-r group-hover:from-pink-500/15 group-hover:to-rose-500/15 group-hover:text-neon-pink group-hover:scale-110 transition-all duration-200">
                            <Heart className={cn('w-4 h-4', post.liked && 'fill-current')} />
                          </div>
                          <span className="text-xs group-hover:text-neon-pink transition-colors">
                            {formatNumber(post.likes)}
                          </span>
                        </button>

                        <div className="flex items-center gap-1.5 group" title="Views">
                          <div className="p-1.5 rounded-full group-hover:bg-neon-cyan/15 group-hover:text-neon-cyan group-hover:scale-110 transition-all duration-200">
                            <Eye className="w-4 h-4" />
                          </div>
                          <span className="text-xs group-hover:text-neon-cyan transition-colors">
                            {formatNumber(post.views)}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5">
                          <PullToSubstrate domain="feed" artifactId={post.id} compact />
                          <button
                            onClick={() => bookmarkMutation.mutate({ postId: post.id, authorId: post.author?.id })}
                            className="p-1.5 rounded-full hover:bg-neon-cyan/15 hover:text-neon-cyan hover:scale-110 transition-all duration-200"
                          aria-label="Bookmark">
                            <Bookmark
                              className={cn(
                                'w-4 h-4',
                                post.bookmarked && 'fill-current text-neon-cyan'
                              )}
                            />
                          </button>
                          <BookmarkFolderPicker postId={post.id} />
                          <button
                            onClick={() => shareMutation.mutate(post.id)}
                            className="p-1.5 rounded-full hover:bg-neon-cyan/15 hover:text-neon-cyan hover:scale-110 transition-all duration-200"
                          aria-label="Share">
                            <Share className="w-4 h-4" />
                          </button>
                          <CrossPostExternal
                            postId={post.id}
                            title={post.content.slice(0, 80)}
                            content={post.content}
                            tags={post.tags}
                            authorName={post.author.name}
                          />
                          <ReportButton contentId={post.id} contentType="post" compact />
                        </div>
                      </div>

                      {/* Expandable Comments Section */}
                      <AnimatePresence>
                        {expandedComments === post.id && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="mt-3 overflow-hidden"
                          >
                            <div className="border-t border-lattice-border pt-3 space-y-3">
                              {/* Comment input */}
                              <div className="flex gap-2">
                                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-neon-cyan to-neon-purple flex-shrink-0" />
                                <div className="flex-1 flex gap-2">
                                  <input
                                    type="text"
                                    value={commentInputs[post.id] || ''}
                                    onChange={(e) =>
                                      setCommentInputs((prev) => ({
                                        ...prev,
                                        [post.id]: e.target.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (
                                        e.key === 'Enter' &&
                                        (commentInputs[post.id] || '').trim()
                                      ) {
                                        commentMutation.mutate({
                                          postId: post.id,
                                          content: commentInputs[post.id],
                                        });
                                      }
                                    }}
                                    placeholder="Write a comment..."
                                    className="flex-1 bg-lattice-surface border border-lattice-border rounded-full px-3 py-1.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan transition-colors"
                                  />
                                  <button
                                    onClick={() => {
                                      if ((commentInputs[post.id] || '').trim()) {
                                        commentMutation.mutate({
                                          postId: post.id,
                                          content: commentInputs[post.id],
                                        });
                                      }
                                    }}
                                    disabled={
                                      !(commentInputs[post.id] || '').trim() ||
                                      commentMutation.isPending
                                    }
                                    className="p-1.5 rounded-full bg-neon-cyan/20 text-neon-cyan hover:bg-neon-cyan/30 disabled:opacity-40 transition-colors"
                                  aria-label="Send">
                                    <Send className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {/* Comment list */}
                              {(postComments[post.id] || []).length === 0 ? (
                                <p className="text-xs text-gray-400 text-center py-2">
                                  No comments yet. Be the first!
                                </p>
                              ) : (
                                <div className="space-y-2 max-h-60 overflow-y-auto">
                                  {(postComments[post.id] || []).map((comment) => (
                                    <div key={comment.id} className="flex gap-2">
                                      <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex-shrink-0" />
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="text-xs font-semibold text-white">
                                            {comment.userId}
                                          </span>
                                          <span className="text-[10px] text-gray-400">
                                            {formatTime(comment.createdAt)}
                                          </span>
                                        </div>
                                        <p className="text-sm text-gray-300 leading-snug">
                                          {comment.content}
                                        </p>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                </motion.article>
              )}
              components={{
                Footer: () => (
                  <div className="p-8 text-center text-gray-600 text-sm">
                    {isFetchingNextPage ? (
                      <div className="animate-pulse flex justify-center gap-2">
                        <div className="w-2 h-2 bg-neon-cyan rounded-full animate-bounce" />
                        <div
                          className="w-2 h-2 bg-neon-cyan rounded-full animate-bounce"
                          style={{ animationDelay: '0.15s' }}
                        />
                        <div
                          className="w-2 h-2 bg-neon-cyan rounded-full animate-bounce"
                          style={{ animationDelay: '0.3s' }}
                        />
                      </div>
                    ) : !hasNextPage && filteredPosts.length > 0 ? (
                      <>
                        <Newspaper className="w-6 h-6 mx-auto mb-2 opacity-40" />
                        You are all caught up
                      </>
                    ) : null}
                  </div>
                ),
              }}
            />
          )}
        </div>
      </main>

      {/* ── Right Sidebar ─────────────────────────────────────────────────── */}
      <aside className="w-80 p-4 hidden lg:flex flex-col gap-4 sticky top-0 h-screen overflow-y-auto">
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            ref={searchInputRef}
              type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search posts, topics, DTUs..."
            className="w-full pl-10 pr-4 py-2.5 bg-lattice-surface border border-lattice-border rounded-xl text-sm text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan transition-colors"
          />
        </div>

        {/* Trending Now */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden">
          <div className="flex items-center gap-2 p-4 pb-2">
            <TrendingUp className="w-4 h-4 text-neon-cyan" />
            <h2 className="text-base font-bold text-white">Trending Now</h2>
          </div>
          {(trending || TRENDING_TOPICS).map((topic) => (
            <button
              key={topic.id}
              onClick={() => setSearchQuery(topic.tag.replace('#', ''))}
              className="w-full px-4 py-2.5 hover:bg-lattice-deep transition-colors text-left"
            >
              <p className="text-[11px] text-gray-400 uppercase tracking-wider">{topic.category}</p>
              <p className="font-semibold text-white text-sm">{topic.tag}</p>
              <p className="text-[11px] text-gray-400">{formatNumber(topic.posts)} posts</p>
            </button>
          ))}
          <button
            onClick={() => onDiscover?.()}
            className="w-full px-4 py-3 text-neon-cyan hover:bg-lattice-deep transition-colors text-left text-sm"
          >
            Show more
          </button>
        </div>

        {/* Trending Topics — live animated widget */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden p-4">
          <TrendingTopics onTopicClick={(tag) => setSearchQuery(tag)} />
        </div>

        {/* Presence — who's currently browsing the feed. Sourced
            from the realtime lens hook so the avatar stack updates
            when people join / leave. */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden px-4 py-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              On Feed Now
            </span>
          </div>
          <PresenceIndicator
            users={(Array.isArray(presenceUsers) ? presenceUsers : []).map(
              (
                u: {
                  id?: string;
                  userId?: string;
                  name?: string;
                  displayName?: string;
                  avatar?: string;
                  status?: 'active' | 'idle' | 'viewing';
                  location?: string;
                },
                i: number
              ) => ({
                id: u.id || u.userId || `p-${i}`,
                name: u.name || u.displayName || 'Citizen',
                avatar: u.avatar,
                color: ['#06b6d4', '#8b5cf6', '#22c55e', '#f59e0b', '#ec4899'][i % 5],
                status: (u.status || 'active') as 'active' | 'idle' | 'viewing',
                location: u.location || 'feed',
              })
            )}
            maxVisible={5}
          />
        </div>

        {/* Rising Creators */}
        <RisingCreatorsSidebar />

        {/* Who to Follow — wired to real discovery data */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden p-4">
          <SuggestedFollows currentUserId="current-user" />
        </div>

        {/* Post Scheduler — feed-local working panel (F2 fix). The shared
            PostScheduler's Schedule button fired an onSchedulePost prop no
            parent ever passed and read its queue from the wrong shape;
            this panel talks to the real schedule endpoints directly. */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden p-4">
          <FeedSchedulerPanel />
        </div>

        {/* Notifications */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden p-4">
          <NotificationCenter userId="current-user" mode="panel" />
        </div>

        {/* New Releases Mini */}
        <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden">
          <div className="flex items-center gap-2 p-4 pb-2">
            <Newspaper className="w-4 h-4 text-neon-pink" />
            <h2 className="text-base font-bold text-white">New Releases</h2>
          </div>
          {NEW_RELEASES.map((rel) => (
            <button
              key={rel.id}
              onClick={() => setSearchQuery(rel.title)}
              className="w-full px-4 py-2.5 hover:bg-lattice-deep transition-colors flex items-center gap-3 text-left"
            >
              <div
                className={cn(
                  'w-10 h-10 rounded-lg bg-gradient-to-br flex items-center justify-center flex-shrink-0',
                  rel.gradient
                )}
              >
                <Newspaper className="w-5 h-5 text-white/50" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">{rel.title}</p>
                <p className="text-xs text-gray-400 truncate">{rel.artist}</p>
              </div>
            </button>
          ))}
          <button
            onClick={() => onDiscover?.()}
            className="w-full px-4 py-3 text-neon-cyan hover:bg-lattice-deep transition-colors text-left text-sm"
          >
            View all releases
          </button>
        </div>

        {/* Footer links */}
        <div className="px-4 text-[11px] text-gray-400 leading-relaxed">
          Terms &middot; Privacy &middot; Cookies &middot; Accessibility &middot; About &middot;
          Concord &copy; 2026
        </div>
      </aside>
      </div>

      <div className="mt-6 space-y-3">
        <YourPosts items={postLensItems} userId={authUser?.id || null} />
        <FeedbackWidget targetType="lens" targetId="feed" />

        {/* Real-time Data Panel */}

        {/* Feed Analytics Actions */}
        <div className="panel p-4 space-y-3">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-neon-cyan" />
            Feed Analytics
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[
              {
                action: 'engagementScore',
                label: 'Engagement Score',
                icon: TrendingUp,
                color: 'text-neon-green',
              },
              {
                action: 'contentCalendar',
                label: 'Content Calendar',
                icon: Eye,
                color: 'text-neon-cyan',
              },
              {
                action: 'audienceInsights',
                label: 'Audience Insights',
                icon: Users,
                color: 'text-neon-purple',
              },
              {
                action: 'hashtagAnalysis',
                label: 'Hashtag Analysis',
                icon: Hash,
                color: 'text-yellow-400',
              },
              {
                action: 'rank',
                label: 'Rank This Post',
                icon: ArrowUpDown,
                color: 'text-orange-400',
              },
              {
                action: 'personalize',
                label: 'Personalize Score',
                icon: UserCog,
                color: 'text-pink-400',
              },
              {
                action: 'cluster_topics',
                label: 'Topic Clusters',
                icon: Layers,
                color: 'text-teal-400',
              },
            ].map(({ action, label, icon: Icon, color }) => (
              <button
                key={action}
                onClick={() => handleFeedAction(action)}
                disabled={!!feedRunning || !postLensItems?.[0]?.id}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-lattice-deep border border-lattice-border text-sm hover:border-white/20 disabled:opacity-40 transition-colors"
              >
                {feedRunning === action ? (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                ) : (
                  <Icon className={`w-4 h-4 ${color}`} />
                )}
                <span className="truncate text-xs">{label}</span>
              </button>
            ))}
          </div>

          {feedActionResult && (
            <div className="mt-3 rounded-lg bg-black/30 border border-white/10 p-4 relative">
              <button
                onClick={() => setFeedActionResult(null)}
                className="absolute top-3 right-3 text-gray-400 hover:text-white"
              aria-label="Close">
                <X className="w-4 h-4" />
              </button>

              {/* engagementScore */}
              {feedActionResult._action === 'engagementScore' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Engagement Report
                  </p>
                  {(feedActionResult.message as string) ? (
                    <p className="text-sm text-gray-400">{feedActionResult.message as string}</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {[
                          {
                            label: 'Posts',
                            value: String(feedActionResult.totalPosts ?? 0),
                            color: 'text-white',
                          },
                          {
                            label: 'Avg Engagement',
                            value: `${feedActionResult.avgEngagement ?? 0}%`,
                            color: 'text-neon-green',
                          },
                          {
                            label: 'Top Post',
                            value: String(feedActionResult.topPost ?? '—'),
                            color: 'text-neon-cyan',
                          },
                          {
                            label: 'Total Reach',
                            value: String(
                              ((feedActionResult.totalReach as number) || 0).toLocaleString()
                            ),
                            color: 'text-neon-purple',
                          },
                        ].map(({ label, value, color }) => (
                          <div key={label} className="bg-white/5 rounded-lg p-3 text-center">
                            <p className={`text-sm font-bold ${color} truncate`}>{value}</p>
                            <p className="text-xs text-gray-400">{label}</p>
                          </div>
                        ))}
                      </div>
                      {Array.isArray(feedActionResult.posts) &&
                        (
                          feedActionResult.posts as {
                            title: string;
                            engagementRate: number;
                            performance: string;
                            likes: number;
                            comments: number;
                            shares: number;
                          }[]
                        )
                          .slice(0, 5)
                          .map((p) => (
                            <div
                              key={p.title}
                              className="flex items-center gap-3 text-xs px-2 py-1 rounded bg-white/5"
                            >
                              <span className="flex-1 text-white truncate">{p.title}</span>
                              <span className="text-gray-400">
                                {p.likes}♥ {p.comments}💬 {p.shares}↗
                              </span>
                              <span
                                className={`text-xs font-mono ${p.engagementRate > 5 ? 'text-neon-green' : p.engagementRate > 2 ? 'text-yellow-400' : 'text-gray-400'}`}
                              >
                                {p.engagementRate}%
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] ${p.performance === 'viral' ? 'bg-neon-green/20 text-neon-green' : p.performance === 'above-average' ? 'bg-neon-cyan/20 text-neon-cyan' : 'bg-white/5 text-gray-400'}`}
                              >
                                {p.performance}
                              </span>
                            </div>
                          ))}
                    </>
                  )}
                </div>
              )}

              {/* contentCalendar */}
              {feedActionResult._action === 'contentCalendar' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Content Calendar
                  </p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      {
                        label: 'Planned',
                        value: String(feedActionResult.planedPosts ?? 0),
                        color: 'text-neon-green',
                      },
                      {
                        label: 'Target',
                        value: String(feedActionResult.targetPosts ?? 0),
                        color: 'text-neon-cyan',
                      },
                      {
                        label: 'Coverage',
                        value: `${feedActionResult.coveragePercent ?? 0}%`,
                        color:
                          (feedActionResult.coveragePercent as number) >= 80
                            ? 'text-neon-green'
                            : 'text-yellow-400',
                      },
                      {
                        label: 'Gaps',
                        value: String(((feedActionResult.gaps as string[]) || []).length),
                        color: 'text-red-400',
                      },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="bg-white/5 rounded-lg p-3 text-center">
                        <p className={`text-lg font-bold ${color}`}>{value}</p>
                        <p className="text-xs text-gray-400">{label}</p>
                      </div>
                    ))}
                  </div>
                  {Array.isArray(feedActionResult.upcoming) && (
                    <div className="grid grid-cols-7 gap-1">
                      {(
                        feedActionResult.upcoming as {
                          date: string;
                          day: string;
                          planned: boolean;
                          type: string | null;
                        }[]
                      )
                        .slice(0, 14)
                        .map((d) => (
                          <div
                            key={d.date}
                            className={`rounded p-1 text-center text-[10px] ${d.planned ? 'bg-neon-green/20 border border-neon-green/30 text-neon-green' : 'bg-white/5 text-gray-600'}`}
                          >
                            <p>{d.day}</p>
                            {d.type && <p className="truncate text-[9px]">{d.type}</p>}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* audienceInsights */}
              {feedActionResult._action === 'audienceInsights' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Audience Insights
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white/5 rounded-lg p-3">
                      <p className="text-xs text-gray-400">Total Followers</p>
                      <p className="text-xl font-bold text-neon-purple">
                        {((feedActionResult.totalFollowers as number) || 0).toLocaleString()}
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        Growth: {feedActionResult.growthRate as string}
                      </p>
                    </div>
                    <div className="bg-white/5 rounded-lg p-3">
                      <p className="text-xs text-gray-400">Best Posting Times</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {((feedActionResult.bestPostingTimes as string[]) || []).map((t) => (
                          <span
                            key={t}
                            className="text-xs px-2 py-0.5 rounded bg-neon-cyan/20 text-neon-cyan"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  {Array.isArray(feedActionResult.demographics) &&
                    (
                      feedActionResult.demographics as {
                        group: string;
                        percent: number;
                        count: number;
                      }[]
                    ).length > 0 && (
                      <div className="space-y-1">
                        {(
                          feedActionResult.demographics as {
                            group: string;
                            percent: number;
                            count: number;
                          }[]
                        ).map((d) => (
                          <div key={d.group} className="flex items-center gap-3 text-xs">
                            <span className="text-gray-400 w-24 capitalize">{d.group}</span>
                            <div className="flex-1 h-2 bg-white/5 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-neon-purple/60 rounded-full"
                                style={{ width: `${d.percent}%` }}
                              />
                            </div>
                            <span className="text-white w-10 text-right">{d.percent}%</span>
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              )}

              {/* hashtagAnalysis */}
              {feedActionResult._action === 'hashtagAnalysis' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Hashtag Analysis
                  </p>
                  {(feedActionResult.message as string) ? (
                    <p className="text-sm text-gray-400">{feedActionResult.message as string}</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {[
                          {
                            label: 'Unique Tags',
                            value: String(feedActionResult.totalUniqueTags ?? 0),
                            color: 'text-neon-cyan',
                          },
                          {
                            label: 'Posts Analyzed',
                            value: String(feedActionResult.postsAnalyzed ?? 0),
                            color: 'text-white',
                          },
                          {
                            label: 'Top Tag',
                            value: (feedActionResult.topTags as { tag: string }[])?.[0]?.tag
                              ? `#${(feedActionResult.topTags as { tag: string }[])[0].tag}`
                              : '—',
                            color: 'text-neon-green',
                          },
                        ].map(({ label, value, color }) => (
                          <div key={label} className="bg-white/5 rounded-lg p-3 text-center">
                            <p className={`text-sm font-bold ${color}`}>{value}</p>
                            <p className="text-xs text-gray-400">{label}</p>
                          </div>
                        ))}
                      </div>
                      {Array.isArray(feedActionResult.topTags) && (
                        <div className="flex flex-wrap gap-2">
                          {(feedActionResult.topTags as { tag: string; uses: number }[]).map(
                            (t) => (
                              <span
                                key={t.tag}
                                className="text-xs px-2 py-1 rounded bg-neon-cyan/10 border border-neon-cyan/20 text-neon-cyan"
                              >
                                #{t.tag} <span className="text-gray-400">×{t.uses}</span>
                              </span>
                            )
                          )}
                        </div>
                      )}
                      {feedActionResult.recommendation && (
                        <p className="text-xs text-gray-400 italic">
                          {feedActionResult.recommendation as string}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* rank — feed.rank (a real macro registered directly in server.js,
                  distinct from server/domains/feed.js's analytics macros above) */}
              {feedActionResult._action === 'rank' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Rank — {String((feedActionResult.rank as Record<string, unknown> | undefined)?.postId ?? '')}
                  </p>
                  {(() => {
                    const rank = feedActionResult.rank as
                      | { score: number; factors: Record<string, number> }
                      | undefined;
                    if (!rank) return <p className="text-sm text-gray-400">No rank computed.</p>;
                    return (
                      <>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                          <div className="bg-white/5 rounded-lg p-3 text-center">
                            <p className="text-lg font-bold text-orange-400">{rank.score}</p>
                            <p className="text-xs text-gray-400">Final Score</p>
                          </div>
                          {Object.entries(rank.factors).map(([k, v]) => (
                            <div key={k} className="bg-white/5 rounded-lg p-3 text-center">
                              <p className="text-sm font-bold text-white">{String(v)}</p>
                              <p className="text-xs text-gray-400">{k}</p>
                            </div>
                          ))}
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* personalize — feed.personalize */}
              {feedActionResult._action === 'personalize' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Personalization score
                  </p>
                  {(() => {
                    const p = feedActionResult.personalized as
                      | { relevanceScore: number; recencyBoost: number; finalScore: number; matchedTags: number; totalInteractionsAnalyzed: number }
                      | undefined;
                    if (!p) return <p className="text-sm text-gray-400">No personalization computed.</p>;
                    return (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="bg-white/5 rounded-lg p-3 text-center">
                          <p className="text-lg font-bold text-pink-400">{p.finalScore}</p>
                          <p className="text-xs text-gray-400">Final Score</p>
                        </div>
                        <div className="bg-white/5 rounded-lg p-3 text-center">
                          <p className="text-sm font-bold text-white">{p.relevanceScore}</p>
                          <p className="text-xs text-gray-400">Relevance</p>
                        </div>
                        <div className="bg-white/5 rounded-lg p-3 text-center">
                          <p className="text-sm font-bold text-white">{p.recencyBoost}</p>
                          <p className="text-xs text-gray-400">Recency Boost</p>
                        </div>
                        <div className="bg-white/5 rounded-lg p-3 text-center">
                          <p className="text-sm font-bold text-white">{p.matchedTags} / {p.totalInteractionsAnalyzed}</p>
                          <p className="text-xs text-gray-400">Matched Tags / Interactions</p>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* cluster_topics — feed.cluster_topics */}
              {feedActionResult._action === 'cluster_topics' && (
                <div className="space-y-3">
                  <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">
                    Topic clusters — {String(feedActionResult.totalTopics ?? 0)} topics
                  </p>
                  {Array.isArray(feedActionResult.clusters) && (feedActionResult.clusters as unknown[]).length === 0 ? (
                    <p className="text-sm text-gray-400">No tagged posts yet to cluster.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {(feedActionResult.clusters as { topic: string; postCount: number; related: { tag: string; cooccurrences: number }[] }[])
                        .slice(0, 8)
                        .map((c) => (
                          <li key={c.topic} className="flex items-center gap-2 text-xs px-2 py-1 rounded bg-white/5">
                            <span className="text-teal-400 font-mono">#{c.topic}</span>
                            <span className="text-gray-400">×{c.postCount}</span>
                            {c.related.length > 0 && (
                              <span className="text-gray-400 truncate">
                                related: {c.related.map((r) => `#${r.tag}`).join(', ')}
                              </span>
                            )}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {realtimeData && (
          <RealtimeDataPanel
            domain="feed"
            data={realtimeData}
            isLive={isLive}
            lastUpdated={lastUpdated}
            insights={realtimeInsights}
            compact
          />
        )}
      </div>
    </div>
  );
}

function RisingCreatorsSidebar() {
  const { data: creatorsData } = useQuery({
    queryKey: ['trending-creators'],
    queryFn: async () => {
      const res = await api
        .get('/api/social/trending/creators', { params: { limit: 5, days: 7 } })
        .catch(() => null);
      return (res?.data?.creators || []) as Array<{
        userId: string;
        displayName: string;
        followerCount: number;
        followerGrowth: number;
        postCount: number;
        score: number;
      }>;
    },
    staleTime: 60000,
    retry: false,
  });

  if (!creatorsData || creatorsData.length === 0) return null;

  return (
    <div className="bg-lattice-surface rounded-xl border border-lattice-border overflow-hidden">
      <div className="flex items-center gap-2 p-4 pb-2">
        <TrendingUp className="w-4 h-4 text-neon-purple" />
        <h2 className="text-base font-bold text-white">Rising Creators</h2>
      </div>
      {creatorsData.slice(0, 5).map((creator) => (
        <div
          key={creator.userId}
          className="px-4 py-2.5 hover:bg-lattice-deep transition-colors flex items-center gap-3"
        >
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-neon-purple to-neon-cyan flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
            {creator.displayName?.charAt(0)?.toUpperCase() || '?'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white truncate">{creator.displayName}</p>
            <div className="flex items-center gap-2 text-[11px] text-gray-400">
              <span>
                <Users className="w-3 h-3 inline" /> {creator.followerCount}
              </span>
              {creator.followerGrowth > 0 && (
                <span className="text-green-400">+{creator.followerGrowth}</span>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

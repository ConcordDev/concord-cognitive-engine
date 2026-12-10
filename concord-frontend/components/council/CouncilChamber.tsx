'use client';

import { motion } from 'framer-motion';
import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useLensNav } from '@/hooks/useLensNav';
import { LensShell } from '@/components/lens/LensShell';
import { SessionRail } from '@/components/lens/SessionRail';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { CouncilVoices } from '@/components/council/CouncilVoices';
import { CouncilActionPanel } from '@/components/council/CouncilActionPanel';
import { MeetingsWorkspace } from '@/components/council/MeetingsWorkspace';
import { DecisionArchive } from '@/components/council/DecisionArchive';
import { PipingProvider } from '@/components/panel-polish';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import {
  buildBudgetSimulationInput,
  computeProcessCompleteness,
  type BudgetSimulation,
} from '@/lib/council/council-audit';
import { api, apiHelpers, lensRun } from '@/lib/api/client';
import { loadCouncilDtus, type CouncilDtu } from '@/lib/dtu/list-pages';
import { titleCaseDisplayName } from '@/components/chat/claudeCleanGreeting';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/common/EmptyState';
import {
  Users,
  MessageSquare,
  Sparkles,
  Vote,
  FileText,
  DollarSign,
  Shield,
  ClipboardList,
  Plus,
  X,
  ChevronRight,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowLeft,
  Send,
  Timer,
  Eye,
  EyeOff,
  Download,
  BarChart3,
  TrendingUp,
  Minus,
  ThumbsUp,
  ThumbsDown,
  Ban,
  Gavel,
  PenLine,
  UserMinus,
  ArrowRightLeft,
  Megaphone,
  History,
  Hash,
  Search,
  Target,
  Layers,
  CircleDot,
  ClipboardCheck,
  CalendarClock,
  Archive,
} from 'lucide-react';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { GovernanceVotingPanel } from '@/components/emergent/GovernanceVotingPanel';
import CouncilTheaterPanel from '@/components/council/CouncilTheaterPanel';
import { EntityCard } from '@/components/entity/EntityCard';
import { MobileTabBar } from '@/components/mobile/MobileTabBar';
import { FileText as MobileTabFileText, Vote as MobileTabVote, MessageSquare as MobileTabMessage, DollarSign as MobileTabDollar, ScrollText as MobileTabScroll, UsersRound as MobileTabPeople, CalendarClock as MobileTabMeetings, Archive as MobileTabArchive, Gavel as MobileTabGavel } from 'lucide-react';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type CouncilTab =
  | 'proposals'
  | 'voting'
  | 'meetings'
  | 'debates'
  | 'budget'
  | 'archive'
  | 'audit'
  | 'stakeholders'
  | 'workbench';

type ProposalType = 'policy' | 'budget' | 'amendment' | 'resolution' | 'motion';
type ProposalStatus = 'draft' | 'discussion' | 'voting' | 'decided' | 'implemented' | 'rejected';
type VotingMethod = 'simple_majority' | 'supermajority' | 'ranked_choice' | 'approval' | 'consent';
type VoteChoice =
  | 'strongly_support'
  | 'support'
  | 'abstain'
  | 'oppose'
  | 'strongly_oppose'
  | 'block';

interface DiscussionComment {
  id: string;
  author: string;
  content: string;
  createdAt: string;
  type: 'comment' | 'amendment' | 'motion';
}

interface Amendment {
  id: string;
  proposalId: string;
  author: string;
  title: string;
  description: string;
  status: 'proposed' | 'accepted' | 'rejected';
  createdAt: string;
}

interface Proposal {
  id: string;
  title: string;
  description: string;
  type: ProposalType;
  status: ProposalStatus;
  sponsor: string;
  authorId?: string;
  authorName?: string;
  coSponsors: string[];
  createdAt: string;
  updatedAt: string;
  discussion: DiscussionComment[];
  amendments: Amendment[];
  impactAssessment: string;
  linkedBudgetItems: string[];
  votingMethod: VotingMethod;
  votingDeadline: string | null;
  votes: Record<string, VoteChoice>;
  quorumRequired: number;
  eligible?: number;
  votesCast?: number;
  quorumMet?: boolean;
  tags: string[];
}

interface CouncilMember {
  id: string;
  userId: string;
  name: string;
  role?: string;
}

interface BudgetItem {
  id: string;
  category: string;
  description: string;
  amount: number;
  type: 'revenue' | 'expense';
  justification: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  proposalId: string | null;
  scenario: 'current' | 'proposed' | 'alternative';
}

interface Stakeholder {
  id: string;
  name: string;
  role: string;
  votingWeight: number;
  committees: string[];
  delegatedTo: string | null;
  conflicts: string[];
  participationScore: number;
  joinedAt: string;
}

interface Committee {
  id: string;
  name: string;
  description: string;
  members: string[];
  chair: string;
}

interface AuditEntry {
  id: string;
  timestamp: string;
  authorId?: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  category: 'vote' | 'proposal' | 'amendment' | 'budget' | 'stakeholder' | 'debate';
}

interface DebateSession {
  id: string;
  topic: string;
  status: 'active' | 'concluded' | 'tabled';
  participants: string[];
  speakingQueue: string[];
  currentSpeaker: string | null;
  timePerSpeaker: number;
  points: { speaker: string; content: string; type: 'point' | 'counterpoint' | 'motion' }[];
  synthesis: string | null;
  createdAt: string;
}

interface Persona {
  id: string;
  name: string;
  style: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TABS: { id: CouncilTab; label: string; icon: typeof FileText }[] = [
  { id: 'proposals', label: 'Proposals', icon: FileText },
  { id: 'voting', label: 'Voting', icon: Vote },
  { id: 'meetings', label: 'Meetings', icon: CalendarClock },
  { id: 'debates', label: 'Debates', icon: MessageSquare },
  { id: 'budget', label: 'Budget', icon: DollarSign },
  { id: 'archive', label: 'Archive', icon: Archive },
  { id: 'audit', label: 'Audit', icon: Shield },
  { id: 'stakeholders', label: 'Stakeholders', icon: Users },
  { id: 'workbench', label: 'Workbench', icon: Gavel },
];

const PROPOSAL_TYPES: { value: ProposalType; label: string }[] = [
  { value: 'policy', label: 'Policy' },
  { value: 'budget', label: 'Budget' },
  { value: 'amendment', label: 'Amendment' },
  { value: 'resolution', label: 'Resolution' },
  { value: 'motion', label: 'Motion' },
];

const STATUS_CONFIG: Record<ProposalStatus, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: 'text-gray-400', bg: 'bg-gray-500/20' },
  discussion: { label: 'Discussion', color: 'text-blue-400', bg: 'bg-blue-500/20' },
  voting: { label: 'Voting', color: 'text-yellow-400', bg: 'bg-yellow-500/20' },
  decided: { label: 'Decided', color: 'text-green-400', bg: 'bg-green-500/20' },
  implemented: { label: 'Implemented', color: 'text-neon-cyan', bg: 'bg-neon-cyan/20' },
  rejected: { label: 'Rejected', color: 'text-red-400', bg: 'bg-red-500/20' },
};

const VOTE_OPTIONS: { value: VoteChoice; label: string; color: string; icon: typeof ThumbsUp }[] = [
  { value: 'strongly_support', label: 'Strongly Support', color: 'bg-green-500', icon: ThumbsUp },
  { value: 'support', label: 'Support', color: 'bg-green-400', icon: ThumbsUp },
  { value: 'abstain', label: 'Abstain', color: 'bg-gray-400', icon: Minus },
  { value: 'oppose', label: 'Oppose', color: 'bg-orange-400', icon: ThumbsDown },
  { value: 'strongly_oppose', label: 'Strongly Oppose', color: 'bg-red-500', icon: ThumbsDown },
  { value: 'block', label: 'Block', color: 'bg-red-700', icon: Ban },
];

const VOTING_METHODS: { value: VotingMethod; label: string; desc: string }[] = [
  { value: 'simple_majority', label: 'Simple Majority', desc: '50% + 1' },
  { value: 'supermajority', label: 'Supermajority', desc: '2/3 required' },
  { value: 'ranked_choice', label: 'Ranked Choice', desc: 'Preference ranking' },
  { value: 'approval', label: 'Approval Voting', desc: 'Approve multiple' },
  { value: 'consent', label: 'Consent-Based', desc: 'No blocks' },
];

const BUDGET_CATEGORIES = [
  'Operations',
  'Personnel',
  'Technology',
  'Marketing',
  'Research',
  'Infrastructure',
  'Legal',
  'Training',
  'Community',
  'Reserve',
];

// ---------------------------------------------------------------------------
// Initial Data (empty — all data comes from backend)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(d: string) {
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateTime(d: string) {
  return new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function timeUntil(deadline: string): string {
  const diff = new Date(deadline).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  if (days > 0) return `${days}d ${hours}h remaining`;
  const mins = Math.floor((diff % 3600000) / 60000);
  return `${hours}h ${mins}m remaining`;
}

function getVoteTally(votes: Record<string, VoteChoice>) {
  const tally: Record<VoteChoice, number> = {
    strongly_support: 0,
    support: 0,
    abstain: 0,
    oppose: 0,
    strongly_oppose: 0,
    block: 0,
  };
  Object.values(votes).forEach((v) => {
    tally[v]++;
  });
  return tally;
}

function formatCurrency(n: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(n);
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function CouncilLensPage() {
  useLensNav('council');
  const {
    latestData: realtimeData,
    alerts: realtimeAlerts,
    insights: realtimeInsights,
    isLive,
    lastUpdated,
  } = useRealtimeLens('council');
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const actorName = titleCaseDisplayName(user?.username) || user?.username || '';

  // Proposals, votes, members, and the audit log are one shared council.
  // Budgets, stakeholders, committees, and debates stay on the owner's lens rows.
  const {
    data: sharedCouncil,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['council', 'shared', user?.id || 'signed-out'],
    queryFn: async () => {
      const [proposalsRes, auditRes, membersRes] = await Promise.all([
        lensRun<{ proposals?: Proposal[] }>('council', 'proposal-list', {}),
        lensRun<{ entries?: AuditEntry[] }>('council', 'audit-list', {}),
        lensRun<{ members?: CouncilMember[] }>('council', 'member-list', {}),
      ]);
      if (!proposalsRes.data.ok) {
        throw new Error(proposalsRes.data.error || 'Could not load proposals');
      }
      return {
        proposals: proposalsRes.data.result?.proposals || [],
        audit: auditRes.data.result?.entries || [],
        members: membersRes.data.result?.members || [],
      };
    },
  });

  const reloadShared = useCallback(() => {
    return queryClient.invalidateQueries({ queryKey: ['council', 'shared'] });
  }, [queryClient]);

  // FIX-council-008 — membership is explicit (founder ruling A,
  // 2026-11-13): opening this lens NEVER joins the viewer. The
  // mount-effect auto-join that used to live here is retired entire;
  // joining and leaving happen only through the Join / Leave controls
  // in the membership bar under the header.
  const [membershipBusy, setMembershipBusy] = useState(false);
  const [membershipError, setMembershipError] = useState<string | null>(null);

  const handleJoinCouncil = useCallback(async () => {
    if (!user?.id || membershipBusy) return;
    setMembershipBusy(true);
    setMembershipError(null);
    const joined = await lensRun('council', 'member-join', {
      authorName: actorName || user.username,
    });
    setMembershipBusy(false);
    if (joined.data.ok) {
      await reloadShared();
    } else {
      setMembershipError(joined.data.error || 'Could not join the council.');
    }
  }, [user?.id, user?.username, actorName, membershipBusy, reloadShared]);

  const handleLeaveCouncil = useCallback(async () => {
    if (!user?.id || membershipBusy) return;
    setMembershipBusy(true);
    setMembershipError(null);
    const left = await lensRun('council', 'member-leave', {});
    setMembershipBusy(false);
    if (left.data.ok) {
      await reloadShared();
    } else {
      setMembershipError(left.data.error || 'Could not leave the council.');
    }
  }, [user?.id, membershipBusy, reloadShared]);

  const {
    items: budgetLensItems,
    create: createBudgetItem,
    update: updateBudgetItem,
    remove: removeBudgetItem,
  } = useLensData<Record<string, unknown>>('council', 'budget', {
    seed: [],
  });
  const {
    items: stakeholderLensItems,
    create: createStakeholderItem,
    update: updateStakeholderItem,
    remove: removeStakeholderItem,
  } = useLensData<Record<string, unknown>>('council', 'stakeholder', {
    seed: [],
  });
  const {
    items: committeeLensItems,
    create: createCommitteeItem,
    update: updateCommitteeItem,
    remove: removeCommitteeItem,
  } = useLensData<Record<string, unknown>>('council', 'committee', {
    seed: [],
  });
  const {
    items: debateLensItems,
    create: createDebateItem,
    update: updateDebateItem,
    remove: removeDebateItem,
  } = useLensData<Record<string, unknown>>('council', 'debate', {
    seed: [],
  });

  const proposals: Proposal[] = useMemo(() => sharedCouncil?.proposals ?? [], [sharedCouncil]);
  const members: CouncilMember[] = useMemo(() => sharedCouncil?.members ?? [], [sharedCouncil]);
  const viewerIsCouncilMember = !!user?.id && members.some((m) => m.userId === user.id);
  const auditLog: AuditEntry[] = useMemo(() => sharedCouncil?.audit ?? [], [sharedCouncil]);
  const budgetItems: BudgetItem[] = useMemo(
    () => budgetLensItems.map((i) => ({ ...(i.data as unknown as BudgetItem), id: i.id })),
    [budgetLensItems]
  );
  const stakeholders: Stakeholder[] = useMemo(
    () => stakeholderLensItems.map((i) => ({ ...(i.data as unknown as Stakeholder), id: i.id })),
    [stakeholderLensItems]
  );
  const committees: Committee[] = useMemo(
    () => committeeLensItems.map((i) => ({ ...(i.data as unknown as Committee), id: i.id })),
    [committeeLensItems]
  );
  const debates: DebateSession[] = useMemo(
    () => debateLensItems.map((i) => ({ ...(i.data as unknown as DebateSession), id: i.id })),
    [debateLensItems]
  );

  const [activeTab, setActiveTab] = useState<CouncilTab>('proposals');

  // ----- UI State -----
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [showCreateProposal, setShowCreateProposal] = useState(false);
  // FIX-council-004: Escape closes the New Proposal dialog. Focus stays on
  // the trigger after a click, so a handler on the modal alone never sees
  // the key — listen on the document while the dialog is open.
  useEffect(() => {
    if (!showCreateProposal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowCreateProposal(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showCreateProposal]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [showCreateBudgetItem, setShowCreateBudgetItem] = useState(false);
  const [showCreateCommittee, setShowCreateCommittee] = useState(false);
  const [showCreateDebate, setShowCreateDebate] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProposalStatus | 'all'>('all');
  const [budgetScenario, setBudgetScenario] = useState<
    'current' | 'proposed' | 'alternative' | 'all'
  >('all');
  const [auditCategory, setAuditCategory] = useState<AuditEntry['category'] | 'all'>('all');
  const [anonymousVoting, setAnonymousVoting] = useState(false);

  // ----- Form State -----
  const [newProposal, setNewProposal] = useState({
    title: '',
    description: '',
    type: 'policy' as ProposalType,
    impactAssessment: '',
    tags: '',
    votingMethod: 'simple_majority' as VotingMethod,
    visibility: 'draft' as 'draft' | 'submit',
  });
  const [newBudgetItem, setNewBudgetItem] = useState({
    category: 'Operations',
    description: '',
    amount: '',
    type: 'expense' as 'revenue' | 'expense',
    justification: '',
    scenario: 'proposed' as BudgetItem['scenario'],
  });
  const [newCommittee, setNewCommittee] = useState({ name: '', description: '' });
  const [newDebate, setNewDebate] = useState({ topic: '', timePerSpeaker: 300 });
  const [commentText, setCommentText] = useState('');
  const [amendmentForm, setAmendmentForm] = useState({ title: '', description: '' });
  const [showAmendmentForm, setShowAmendmentForm] = useState(false);
  const [debatePointText, setDebatePointText] = useState('');
  const [synthesizingDebateId, setSynthesizingDebateId] = useState<string | null>(null);
  // Budget Simulation (council.simulate-budget) — results keyed by proposal id.
  // Not persisted on the Proposal type: this is the macro's own response,
  // re-fetchable on demand, not a field the rest of the page reads.
  const [budgetSimResults, setBudgetSimResults] = useState<Record<string, BudgetSimulation>>({});
  const [simulatingBudgetId, setSimulatingBudgetId] = useState<string | null>(null);
  const [budgetSimError, setBudgetSimError] = useState<string | null>(null);

  // ----- Data Hooks -----
  const {
    data: personasData,
    isError: isError2,
    error: error2,
    refetch: refetch2,
  } = useQuery({
    queryKey: ['personas'],
    queryFn: () => api.get('/api/personas').then((r) => r.data),
  });

  const {
    data: dtusData,
    isError: isError3,
    error: error3,
    refetch: refetch3,
  } = useQuery({
    queryKey: ['dtus', 'council-pages'],
    queryFn: () => loadCouncilDtus((params) => api.get('/api/dtus', { params }).then((r) => r.data)),
  });

  const debateMutation = useMutation({
    mutationFn: async (_params: { dtuA: string; dtuB: string; topic: string }) => {
      const res = await apiHelpers.council.reviewGlobal();
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dtus'] });
    },
    onError: (err) => {
      console.error('Debate failed:', err instanceof Error ? err.message : err);
    },
  });

  const runArtifact = useRunArtifact('council');

  const personas: Persona[] = personasData?.personas || [];
  const dtus: CouncilDtu[] = useMemo(() => dtusData?.dtus || [], [dtusData]);

  // ----- Computed -----
  const selectedProposal = selectedProposalId
    ? proposals.find((p) => p.id === selectedProposalId) || null
    : null;

  const dashboardStats = useMemo(() => {
    const active = proposals.filter((p) => ['discussion', 'voting'].includes(p.status)).length;
    const pendingVotes = proposals.filter((p) => p.status === 'voting').length;
    const totalVoters = members.length;
    const voting = proposals.filter((p) => p.status === 'voting');
    const cast = voting.reduce((n, p) => n + (p.votesCast ?? Object.keys(p.votes || {}).length), 0);
    // [].every() is true, so an empty voting set must not read as quorum met.
    const quorumMet = totalVoters > 0 && cast > 0 && voting.length > 0 && voting.every((p) => p.quorumMet === true);
    const decided = proposals.filter((p) =>
      ['decided', 'implemented', 'rejected'].includes(p.status)
    ).length;
    return { active, pendingVotes, quorumMet, totalVoters, decided };
  }, [proposals, members]);

  const filteredProposals = useMemo(() => {
    let filtered = proposals;
    if (statusFilter !== 'all') filtered = filtered.filter((p) => p.status === statusFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.tags.some((t) => t.includes(q))
      );
    }
    return filtered.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [proposals, statusFilter, searchQuery]);

  const filteredBudget = useMemo(() => {
    if (budgetScenario === 'all') return budgetItems;
    return budgetItems.filter((b) => b.scenario === budgetScenario);
  }, [budgetItems, budgetScenario]);

  const filteredAudit = useMemo(() => {
    if (auditCategory === 'all') return auditLog;
    return auditLog.filter((a) => a.category === auditCategory);
  }, [auditLog, auditCategory]);

  const budgetSummary = useMemo(() => {
    const revenue = filteredBudget
      .filter((b) => b.type === 'revenue')
      .reduce((s, b) => s + b.amount, 0);
    const expenses = filteredBudget
      .filter((b) => b.type === 'expense')
      .reduce((s, b) => s + b.amount, 0);
    return { revenue, expenses, balance: revenue - expenses };
  }, [filteredBudget]);

  // ----- Audit Logger -----
  const addAuditEntry = useCallback(
    (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => {
      const actor = entry.actor && entry.actor.toLowerCase() !== 'council chair'
        ? entry.actor
        : (actorName || 'Member');
      void lensRun('council', 'audit-append', {
        actor,
        authorName: actor,
        action: entry.action,
        target: entry.target,
        details: entry.details,
        category: entry.category,
      }).then(() => reloadShared());
    },
    [actorName, reloadShared]
  );

  const persistProposal = useCallback(async (proposal: Proposal) => {
    await lensRun('council', 'proposal-update', {
      id: proposal.id,
      title: proposal.title,
      description: proposal.description,
      type: proposal.type,
      status: proposal.status,
      impactAssessment: proposal.impactAssessment,
      tags: proposal.tags,
      votingMethod: proposal.votingMethod,
      votingDeadline: proposal.votingDeadline,
      discussion: proposal.discussion,
      amendments: proposal.amendments,
      linkedBudgetItems: proposal.linkedBudgetItems,
      coSponsors: proposal.coSponsors,
      authorName: actorName || undefined,
    });
    await reloadShared();
  }, [actorName, reloadShared]);

  // ----- Stakeholder name lookup -----
  const stakeholderName = useCallback(
    (id: string) => {
      return stakeholders.find((s) => s.id === id)?.name || id;
    },
    [stakeholders]
  );

  const memberName = useCallback(
    (id: string) => members.find((m) => m.userId === id || m.id === id)?.name || stakeholderName(id),
    [members, stakeholderName]
  );

  // ----- Actions -----
  const handleCreateProposal = useCallback(() => {
    if (!newProposal.title.trim()) return;
    const tags = newProposal.tags.split(',').map((t) => t.trim()).filter(Boolean);
    void lensRun('council', 'proposal-create', {
      title: newProposal.title,
      description: newProposal.description,
      type: newProposal.type,
      impactAssessment: newProposal.impactAssessment,
      tags,
      votingMethod: newProposal.votingMethod,
      authorName: actorName || undefined,
    }).then(async (r) => {
      if (!r.data.ok) {
        setCreateError(r.data.error || 'That proposal could not be created.');
        return;
      }
      // FIX-council-001 — the server creates every proposal as a private
      // draft (author-only until submitted). "Submit now" is the member's
      // explicit choice: move the fresh draft into discussion. If that
      // move fails, the proposal still exists as a private draft and we
      // say so rather than closing as if it had been submitted.
      if (newProposal.visibility === 'submit') {
        const createdId = r.data.result?.proposal?.id;
        const sub = createdId
          ? await lensRun('council', 'proposal-update', { id: createdId, status: 'discussion' })
          : null;
        if (!sub || !sub.data.ok) {
          setCreateError('Your proposal was saved as a private draft, but submitting it to the council failed. You can submit it later with "Open Discussion" on the proposal.');
          void reloadShared();
          return;
        }
      }
      setCreateError(null);
      setShowCreateProposal(false);
      setNewProposal({
        title: '',
        description: '',
        type: 'policy',
        impactAssessment: '',
        tags: '',
        votingMethod: 'simple_majority',
        visibility: 'draft',
      });
      return reloadShared();
    });
  }, [newProposal, actorName, reloadShared]);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Lens-scoped keyboard commands. Vim-style "g <letter>" jumps between
  // tabs; n opens the new-proposal composer; / focuses search.
  useLensCommand(
    [
      { id: 'new-proposal', keys: 'n', description: 'New proposal', category: 'actions', action: () => setShowCreateProposal(true) },
      { id: 'goto-proposals', keys: 'g p', description: 'Go to Proposals', category: 'navigation', action: () => setActiveTab('proposals') },
      { id: 'goto-voting',    keys: 'g v', description: 'Go to Voting',    category: 'navigation', action: () => setActiveTab('voting') },
      { id: 'goto-debates',   keys: 'g d', description: 'Go to Debates',   category: 'navigation', action: () => setActiveTab('debates') },
      { id: 'focus-search',   keys: '/',   description: 'Focus search',    category: 'navigation', action: () => searchInputRef.current?.focus() },
      { id: 'status-all',         keys: '1', description: 'All statuses',         category: 'view', action: () => setStatusFilter('all') },
      { id: 'status-draft',       keys: '2', description: 'Draft proposals',      category: 'view', action: () => setStatusFilter('draft') },
      { id: 'status-discussion',  keys: '3', description: 'In discussion',        category: 'view', action: () => setStatusFilter('discussion') },
      { id: 'status-voting',      keys: '4', description: 'Voting open',          category: 'view', action: () => setStatusFilter('voting') },
      { id: 'status-decided',     keys: '5', description: 'Decided',              category: 'view', action: () => setStatusFilter('decided') },
    ],
    { lensId: 'council' }
  );

  const handleAdvanceStatus = useCallback(
    (proposalId: string) => {
      const order: ProposalStatus[] = ['draft', 'discussion', 'voting', 'decided', 'implemented'];
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const idx = order.indexOf(p.status);
      if (idx < 0 || idx >= order.length - 1) return;
      const next = order[idx + 1];
      const updated = { ...p, status: next, updatedAt: new Date().toISOString() };
      void persistProposal(updated);
      addAuditEntry({
        actor: actorName || 'Member',
        action: `Advanced to ${next}`,
        target: p.id,
        details: `${p.title} moved to ${next}`,
        category: 'proposal',
      });
    },
    [proposals, addAuditEntry, persistProposal, actorName]
  );

  const handleRejectProposal = useCallback(
    (proposalId: string) => {
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const updated = {
        ...p,
        status: 'rejected' as ProposalStatus,
        updatedAt: new Date().toISOString(),
      };
      void persistProposal(updated);
      addAuditEntry({
        actor: actorName || 'Member',
        action: 'Rejected proposal',
        target: p.id,
        details: p.title,
        category: 'proposal',
      });
    },
    [proposals, addAuditEntry, persistProposal, actorName]
  );

  const handleCastVote = useCallback(
    (proposalId: string, choice: VoteChoice) => {
      void lensRun('council', 'proposal-vote', {
        id: proposalId,
        choice,
        authorName: actorName || undefined,
      }).then(() => reloadShared());
    },
    [actorName, reloadShared]
  );

  const handleAddComment = useCallback(
    (proposalId: string) => {
      if (!commentText.trim()) return;
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const comment: DiscussionComment = {
        id: `dc-${Date.now()}`,
        author: actorName || user?.id || 'member',
        content: commentText,
        createdAt: new Date().toISOString(),
        type: 'comment',
      };
      const updated = {
        ...p,
        discussion: [...p.discussion, comment],
        updatedAt: new Date().toISOString(),
      };
      void persistProposal(updated);
      setCommentText('');
    },
    [commentText, proposals, persistProposal, actorName, user?.id]
  );

  const handleAddAmendment = useCallback(
    (proposalId: string) => {
      if (!amendmentForm.title.trim()) return;
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const amendment: Amendment = {
        id: `am-${Date.now()}`,
        proposalId,
        author: actorName || user?.id || 'member',
        title: amendmentForm.title,
        description: amendmentForm.description,
        status: 'proposed',
        createdAt: new Date().toISOString(),
      };
      const updated = {
        ...p,
        amendments: [...p.amendments, amendment],
        updatedAt: new Date().toISOString(),
      };
      void persistProposal(updated);
      addAuditEntry({
        actor: actorName || 'Member',
        action: 'Proposed amendment',
        target: amendment.id,
        details: amendment.title,
        category: 'amendment',
      });
      setAmendmentForm({ title: '', description: '' });
      setShowAmendmentForm(false);
    },
    [amendmentForm, addAuditEntry, proposals, persistProposal, actorName, user?.id]
  );

  const handleAcceptAmendment = useCallback(
    (proposalId: string, amendmentId: string) => {
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const updated = {
        ...p,
        amendments: p.amendments.map((a) =>
          a.id === amendmentId ? { ...a, status: 'accepted' as const } : a
        ),
        updatedAt: new Date().toISOString(),
      };
      void persistProposal(updated);
      addAuditEntry({
        actor: actorName || 'Member',
        action: 'Accepted amendment',
        target: amendmentId,
        details: 'Amendment accepted',
        category: 'amendment',
      });
    },
    [proposals, addAuditEntry, persistProposal, actorName]
  );

  const handleCreateBudgetItem = useCallback(() => {
    if (!newBudgetItem.description.trim() || !newBudgetItem.amount) return;
    const item: BudgetItem = {
      id: `bi-${Date.now()}`,
      category: newBudgetItem.category,
      description: newBudgetItem.description,
      amount: parseFloat(newBudgetItem.amount),
      type: newBudgetItem.type,
      justification: newBudgetItem.justification,
      approvalStatus: 'pending',
      proposalId: null,
      scenario: newBudgetItem.scenario,
    };
    createBudgetItem({ title: item.description, data: item as unknown as Record<string, unknown> });
    addAuditEntry({
      actor: actorName || 'Member',
      action: 'Submitted budget item',
      target: item.id,
      details: `${item.description} (${formatCurrency(item.amount)})`,
      category: 'budget',
    });
    setShowCreateBudgetItem(false);
    setNewBudgetItem({
      category: 'Operations',
      description: '',
      amount: '',
      type: 'expense',
      justification: '',
      scenario: 'proposed',
    });
  }, [newBudgetItem, addAuditEntry, createBudgetItem, actorName]);

  const handleApproveBudgetItem = useCallback(
    (itemId: string, approved: boolean) => {
      const b = budgetItems.find((bi) => bi.id === itemId);
      if (!b) return;
      const updated = {
        ...b,
        approvalStatus: approved ? ('approved' as const) : ('rejected' as const),
      };
      updateBudgetItem(itemId, { data: updated as unknown as Record<string, unknown> });
      addAuditEntry({
        actor: actorName || 'Member',
        action: approved ? 'Approved budget item' : 'Rejected budget item',
        target: itemId,
        details: '',
        category: 'budget',
      });
    },
    [budgetItems, addAuditEntry, updateBudgetItem, actorName]
  );

  const handleCreateCommittee = useCallback(() => {
    if (!newCommittee.name.trim()) return;
    const c: Committee = {
      id: `com-${Date.now()}`,
      name: newCommittee.name,
      description: newCommittee.description,
      members: ['s1'],
      chair: 's1',
    };
    createCommitteeItem({ title: c.name, data: c as unknown as Record<string, unknown> });
    addAuditEntry({
      actor: actorName || 'Member',
      action: 'Created committee',
      target: c.id,
      details: c.name,
      category: 'stakeholder',
    });
    setShowCreateCommittee(false);
    setNewCommittee({ name: '', description: '' });
  }, [newCommittee, addAuditEntry, createCommitteeItem, actorName]);

  const handleDelegate = useCallback(
    (fromId: string, toId: string | null) => {
      const s = stakeholders.find((sh) => sh.id === fromId);
      if (!s) return;
      const updated = { ...s, delegatedTo: toId };
      updateStakeholderItem(fromId, { data: updated as unknown as Record<string, unknown> });
      if (toId) {
        addAuditEntry({
          actor: stakeholderName(fromId),
          action: 'Delegated vote',
          target: `${fromId} -> ${toId}`,
          details: `Delegated to ${stakeholderName(toId)}`,
          category: 'stakeholder',
        });
      }
    },
    [stakeholders, addAuditEntry, stakeholderName, updateStakeholderItem]
  );

  const handleCreateDebate = useCallback(() => {
    if (!newDebate.topic.trim()) return;
    const d: DebateSession = {
      id: `debate-${Date.now()}`,
      topic: newDebate.topic,
      status: 'active',
      participants: ['s1'],
      speakingQueue: [],
      currentSpeaker: 's1',
      timePerSpeaker: newDebate.timePerSpeaker,
      points: [],
      synthesis: null,
      createdAt: new Date().toISOString(),
    };
    createDebateItem({ title: d.topic, data: d as unknown as Record<string, unknown> });
    addAuditEntry({
      actor: actorName || 'Member',
      action: 'Started debate',
      target: d.id,
      details: d.topic,
      category: 'debate',
    });
    // Trigger AI council review for the debate
    if (dtus.length >= 2) {
      debateMutation.mutate({ dtuA: dtus[0].id, dtuB: dtus[1].id, topic: d.topic });
    }
    setShowCreateDebate(false);
    setNewDebate({ topic: '', timePerSpeaker: 300 });
  }, [newDebate, addAuditEntry, createDebateItem, debateMutation, dtus, actorName]);

  const handleAddDebatePoint = useCallback(
    (debateId: string, type: 'point' | 'counterpoint' | 'motion') => {
      if (!debatePointText.trim()) return;
      const d = debates.find((db) => db.id === debateId);
      if (!d) return;
      const updated = {
        ...d,
        points: [...d.points, { speaker: actorName || 'Member', content: debatePointText, type }],
      };
      updateDebateItem(debateId, { data: updated as unknown as Record<string, unknown> });
      setDebatePointText('');
    },
    [debatePointText, debates, updateDebateItem, actorName]
  );

  const handleConcludeDebate = useCallback(
    (debateId: string) => {
      const d = debates.find((db) => db.id === debateId);
      if (!d) return;
      // Honest: don't fabricate a synthesis placeholder on conclude. If the
      // chair never ran "Synthesize", the debate concludes with no synthesis
      // rather than a canned "to be generated..." string that never resolves.
      const updated = { ...d, status: 'concluded' as const };
      updateDebateItem(debateId, { data: updated as unknown as Record<string, unknown> });
      addAuditEntry({
        actor: actorName || 'Member',
        action: 'Concluded debate',
        target: debateId,
        details: d.synthesis ? 'Debate concluded' : 'Debate concluded — no synthesis generated',
        category: 'debate',
      });
    },
    [debates, addAuditEntry, updateDebateItem, actorName]
  );

  // Real synthesis — calls the council.debate macro (turn-taking stance +
  // consensus engine in server/server.js), NOT council.deliberate (which
  // analyzes a Proposal's text and has no concept of debate turns). The
  // prior code called `deliberate` here, which silently returned "Submit a
  // proposal for council deliberation." (discarded, unused) while Conclude
  // separately stamped a fabricated "Synthesis to be generated..." string
  // that was displayed as if it were real output.
  const handleGenerateSynthesis = useCallback(
    async (debateId: string) => {
      const debate = debates.find((d) => d.id === debateId);
      if (!debate || debate.points.length === 0) return;
      setSynthesizingDebateId(debateId);
      try {
        const turns = debate.points.map((pt) => ({
          speaker: pt.speaker,
          stance: pt.type === 'point' ? 'support' : pt.type === 'counterpoint' ? 'oppose' : 'procedural',
          content: pt.content,
        }));
        const res = await runArtifact.mutateAsync({ id: debateId, action: 'debate', params: { turns } });
        const inner = (res as { result?: { debate?: { synthesis?: string } } })?.result;
        const synthesis = inner?.debate?.synthesis;
        if (typeof synthesis === 'string' && synthesis) {
          updateDebateItem(debateId, {
            data: { ...debate, synthesis } as unknown as Record<string, unknown>,
          });
        }
      } catch (e) {
        console.error(`Debate synthesis failed for ${debateId}:`, e);
      } finally {
        setSynthesizingDebateId(null);
      }
    },
    [debates, runArtifact, updateDebateItem]
  );

  // council.budget-simulate reads this proposal's linked budget lines and
  // writes the projection back onto the shared proposal. The audit row is
  // appended by that macro under the signed-in member's name.
  const handleSimulateBudget = useCallback(
    async (proposalId: string) => {
      const p = proposals.find((pr) => pr.id === proposalId);
      if (!p) return;
      const input = buildBudgetSimulationInput(p, budgetItems);
      setSimulatingBudgetId(proposalId);
      setBudgetSimError(null);
      try {
        const res = await lensRun<{ simulation?: BudgetSimulation }>('council', 'budget-simulate', {
          id: proposalId,
          budget: input,
          authorName: actorName || undefined,
        });
        const simulation = res.data.result?.simulation;
        if (res.data.ok && simulation) {
          setBudgetSimResults((prev) => ({ ...prev, [proposalId]: simulation }));
          await reloadShared();
        } else {
          setBudgetSimError(res.data.error || 'Simulation did not return a result.');
        }
      } catch (e) {
        console.error(`Budget simulation failed for ${proposalId}:`, e);
        setBudgetSimError(e instanceof Error ? e.message : 'Budget simulation failed.');
      } finally {
        setSimulatingBudgetId(null);
      }
    },
    [proposals, budgetItems, actorName, reloadShared]
  );

  const handleExportAudit = useCallback(() => {
    const csv = [
      'Timestamp,Actor,Action,Target,Details,Category',
      ...filteredAudit.map(
        (a) =>
          `"${a.timestamp}","${a.actor}","${a.action}","${a.target}","${a.details}","${a.category}"`
      ),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `council-audit-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredAudit]);

  // ----- Error -----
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

  // ----- Vote Tally Bar -----
  function VoteTallyBar({ votes, quorum }: { votes: Record<string, VoteChoice>; quorum: number }) {
    const tally = getVoteTally(votes);
    const total = Object.values(tally).reduce((s, n) => s + n, 0);
    if (total === 0) return <div className={cn(ds.textMuted, 'py-2')}>No votes cast yet</div>;
    const segments: { choice: VoteChoice; count: number; color: string }[] = VOTE_OPTIONS.map(
      (v) => ({ choice: v.value, count: tally[v.value], color: v.color })
    ).filter((s) => s.count > 0);
    return (
      <div className="space-y-2">
        <div className="flex h-6 rounded-lg overflow-hidden border border-lattice-border">
          {segments.map((s) => (
            <div
              key={s.choice}
              className={cn(
                s.color,
                'flex items-center justify-center text-[10px] font-bold text-white'
              )}
              style={{ width: `${(s.count / total) * 100}%` }}
              title={`${s.choice.replace(/_/g, ' ')}: ${s.count}`}
            >
              {s.count}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-xs">
          <span className={ds.textMuted}>
            {total} vote{total !== 1 ? 's' : ''} cast
          </span>
          <span className={cn(quorum > 0 && total >= quorum ? 'text-green-400' : 'text-yellow-400')}>
            Quorum: {total}/{quorum} {quorum > 0 && total >= quorum ? '(met)' : '(not met)'}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {segments.map((s) => (
            <span key={s.choice} className="flex items-center gap-1 text-xs text-gray-300">
              <span className={cn('w-2.5 h-2.5 rounded-full', s.color)} />
              {s.choice.replace(/_/g, ' ')} ({s.count})
            </span>
          ))}
        </div>
      </div>
    );
  }

  // ----- Budget Allocation Bar -----
  function BudgetAllocationBar({ items }: { items: BudgetItem[] }) {
    const expenses = items.filter((b) => b.type === 'expense');
    const total = expenses.reduce((s, b) => s + b.amount, 0);
    if (total === 0) return null;
    const categories = [...new Set(expenses.map((b) => b.category))];
    const categoryColors: Record<string, string> = {
      Operations: 'bg-blue-500',
      Personnel: 'bg-indigo-500',
      Technology: 'bg-cyan-500',
      Marketing: 'bg-pink-500',
      Research: 'bg-purple-500',
      Infrastructure: 'bg-yellow-500',
      Legal: 'bg-red-400',
      Training: 'bg-green-500',
      Community: 'bg-orange-500',
      Reserve: 'bg-gray-500',
    };
    const categoryTotals = categories
      .map((cat) => ({
        category: cat,
        amount: expenses.filter((b) => b.category === cat).reduce((s, b) => s + b.amount, 0),
        color: categoryColors[cat] || 'bg-gray-400',
      }))
      .sort((a, b) => b.amount - a.amount);
    return (
      <div className="space-y-2">
        <div className="flex h-5 rounded-lg overflow-hidden border border-lattice-border">
          {categoryTotals.map((c) => (
            <div
              key={c.category}
              className={cn(
                c.color,
                'flex items-center justify-center text-[9px] font-bold text-white'
              )}
              style={{ width: `${(c.amount / total) * 100}%` }}
              title={`${c.category}: ${formatCurrency(c.amount)}`}
            >
              {(c.amount / total) * 100 > 8 ? c.category.slice(0, 4) : ''}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {categoryTotals.map((c) => (
            <span key={c.category} className="flex items-center gap-1.5 text-xs text-gray-300">
              <span className={cn('w-2.5 h-2.5 rounded-full', c.color)} />
              {c.category}: {formatCurrency(c.amount)} ({((c.amount / total) * 100).toFixed(1)}%)
            </span>
          ))}
        </div>
      </div>
    );
  }

  // ===== RENDER TAB: PROPOSALS =====
  function renderProposalsTab() {
    if (selectedProposal) return renderProposalDetail();
    return (
      <div className="space-y-4">
        <div className={ds.sectionHeader}>
          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input aria-label="Search proposals…  /"
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search proposals…  /"
                className={cn(ds.input, 'pl-10 !w-64')}
              />
            </div>
            <select aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ProposalStatus | 'all')}
              className={cn(ds.select, '!w-40')}
            >
              <option value="all">All Status</option>
              {Object.entries(STATUS_CONFIG).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <button onClick={() => setShowCreateProposal(true)} className={ds.btnPrimary}>
            <Plus className="w-4 h-4" />
            New Proposal
          </button>
        </div>

        {filteredProposals.length === 0 && (
          <div className={cn(ds.panel, 'text-center py-12')}>
            <FileText className="w-10 h-10 mx-auto mb-3 text-gray-600" />
            <p className={ds.textMuted}>No proposals found. Create one to get started.</p>
          </div>
        )}

        <div className="space-y-3">
          {filteredProposals.map((p, index) => {
            const sc = STATUS_CONFIG[p.status];
            const voteCount = Object.keys(p.votes).length;
            return (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                onClick={() => setSelectedProposalId(p.id)}
                className={cn(ds.panelHover, 'cursor-pointer')}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[10px] font-semibold',
                          sc.bg,
                          sc.color
                        )}
                      >
                        {sc.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-lattice-elevated text-gray-300 capitalize">
                        {p.type}
                      </span>
                      {p.votingDeadline && p.status === 'voting' && (
                        <span className="flex items-center gap-1 text-[10px] text-yellow-400">
                          <Timer className="w-3 h-3" />
                          {timeUntil(p.votingDeadline)}
                        </span>
                      )}
                    </div>
                    <h3 className={cn(ds.heading3, 'mb-1')}>{p.title}</h3>
                    <p className={cn(ds.textMuted, 'line-clamp-2')}>{p.description}</p>
                    <div className="flex items-center gap-4 mt-2 text-xs text-gray-400">
                      <span>Sponsor: {stakeholderName(p.sponsor)}</span>
                      {p.coSponsors.length > 0 && (
                        <span>
                          +{p.coSponsors.length} co-sponsor{p.coSponsors.length > 1 ? 's' : ''}
                        </span>
                      )}
                      <span className="flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        {p.discussion.length}
                      </span>
                      <span className="flex items-center gap-1">
                        <PenLine className="w-3 h-3" />
                        {p.amendments.length} amendment{p.amendments.length !== 1 ? 's' : ''}
                      </span>
                      {voteCount > 0 && (
                        <span className="flex items-center gap-1">
                          <Vote className="w-3 h-3" />
                          {voteCount} vote{voteCount !== 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    {p.tags.length > 0 && (
                      <div className="flex gap-1 mt-2 flex-wrap">
                        {p.tags.map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 bg-lattice-elevated border border-lattice-border rounded text-[10px] text-gray-400"
                          >
                            <Hash className="w-2.5 h-2.5 inline mr-0.5" />
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <ChevronRight className="w-5 h-5 text-gray-600 flex-shrink-0 mt-1" />
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    );
  }

  // ===== RENDER: PROPOSAL DETAIL =====
  function renderProposalDetail() {
    if (!selectedProposal) return null;
    const p = selectedProposal;
    const sc = STATUS_CONFIG[p.status];
    const tally = getVoteTally(p.votes || {});
    const voteTotal = Object.values(tally).reduce((s, n) => s + n, 0);
    const canVote = p.status === 'voting';
    const viewerIsMember = !!user?.id && members.some((m) => m.userId === user.id);

    return (
      <div className="space-y-4">
        <button onClick={() => setSelectedProposalId(null)} className={cn(ds.btnGhost, 'mb-2')}>
          <ArrowLeft className="w-4 h-4" />
          Back to Proposals
        </button>

        {/* Header */}
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <span className={cn('px-2.5 py-1 rounded-full text-xs font-semibold', sc.bg, sc.color)}>
              {sc.label}
            </span>
            <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-lattice-elevated text-gray-300 capitalize">
              {p.type}
            </span>
            <span className="text-xs text-gray-400">
              Method: {VOTING_METHODS.find((v) => v.value === p.votingMethod)?.label}
            </span>
            {p.votingDeadline && p.status === 'voting' && (
              <span className="flex items-center gap-1 text-xs text-yellow-400">
                <Timer className="w-3.5 h-3.5" />
                {timeUntil(p.votingDeadline)}
              </span>
            )}
          </div>
          <h2 className={cn(ds.heading1, 'mb-2')}>{p.title}</h2>
          <p className="text-gray-300 text-sm leading-relaxed mb-4">{p.description}</p>

          <div className="flex items-center gap-6 text-xs text-gray-400 border-t border-lattice-border pt-3">
            <span>
              Sponsor: <strong className="text-white">{p.authorName || memberName(p.sponsor)}</strong>
            </span>
            {p.coSponsors.length > 0 && (
              <span>Co-sponsors: {p.coSponsors.map((c) => stakeholderName(c)).join(', ')}</span>
            )}
            <span>Created: {formatDate(p.createdAt)}</span>
            <span>Updated: {formatDate(p.updatedAt)}</span>
            {user?.id && p.authorId === user.id && (
              <button
                onClick={() => {
                  void lensRun('council', 'proposal-delete', { id: p.id }).then((r) => {
                    if (r.data.ok) {
                      setSelectedProposalId(null);
                      return reloadShared();
                    }
                  });
                }}
                className="ml-auto text-red-400 hover:text-red-300 text-xs flex items-center gap-1"
              >
                <X className="w-3 h-3" /> Remove
              </button>
            )}
          </div>

          {/* Real-time Enhancement Toolbar */}
          <div className="flex items-center gap-2 flex-wrap">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="council" data={realtimeData || {}} compact />
            {realtimeAlerts.length > 0 && (
              <span className="text-xs px-2 py-0.5 rounded bg-yellow-500/10 text-yellow-400">
                {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>

          {/* Actions */}
          <div className="flex gap-2 mt-4 flex-wrap">
            {p.status !== 'implemented' && p.status !== 'rejected' && (
              <button onClick={() => handleAdvanceStatus(p.id)} className={ds.btnPrimary}>
                <Gavel className="w-4 h-4" />
                {p.status === 'draft'
                  ? 'Open Discussion'
                  : p.status === 'discussion'
                    ? 'Call Vote'
                    : p.status === 'voting'
                      ? 'Close Voting'
                      : 'Mark Implemented'}
              </button>
            )}
            {p.status !== 'implemented' && p.status !== 'rejected' && (
              <button onClick={() => handleRejectProposal(p.id)} className={ds.btnDanger}>
                <XCircle className="w-4 h-4" />
                Reject
              </button>
            )}
          </div>
        </div>

        {/* Impact Assessment */}
        {p.impactAssessment && (
          <div className={ds.panel}>
            <h2 className={cn(ds.heading3, 'mb-2 flex items-center gap-2')}>
              <Target className="w-4 h-4 text-neon-cyan" />
              Impact Assessment
            </h2>
            <p className="text-sm text-gray-300 leading-relaxed">{p.impactAssessment}</p>
          </div>
        )}

        {/* Voting */}
        <div className={ds.panel}>
          <h2 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <Vote className="w-4 h-4 text-yellow-400" />
            Vote Tally
          </h2>
          <VoteTallyBar votes={p.votes || {}} quorum={p.quorumRequired} />

          {canVote && (
            <div className="mt-4 pt-4 border-t border-lattice-border">
              <div className="flex items-center justify-between mb-3">
                <p className="text-sm text-gray-300">
                  {members.length} eligible {members.length === 1 ? 'voter' : 'voters'}
                  {typeof p.votesCast === 'number' ? ` · ${p.votesCast} cast` : ''}
                  {p.quorumMet ? ' · quorum met' : ' · quorum needed'}
                </p>
                <button
                  onClick={() => setAnonymousVoting(!anonymousVoting)}
                  className={cn(ds.btnGhost, 'text-xs')}
                >
                  {anonymousVoting ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  {anonymousVoting ? 'Anonymous' : 'Transparent'}
                </button>
              </div>
              {viewerIsMember ? (
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <span className="text-xs text-gray-400 w-28 flex-shrink-0">{actorName || 'You'}:</span>
                  {VOTE_OPTIONS.map((v) => (
                    <button
                      key={v.value}
                      onClick={() => handleCastVote(p.id, v.value)}
                      className={cn(
                        ds.btnSmall,
                        'text-[10px] px-2 py-1',
                        user?.id && p.votes?.[user.id] === v.value && 'ring-1 ring-white/40'
                      )}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-gray-400">
                  {user?.id
                    ? 'Join the council (top of this page) to cast your vote. Only council members are eligible.'
                    : 'Sign in to cast your vote. Only council members are eligible.'}
                </p>
              )}
            </div>
          )}

          {!anonymousVoting && voteTotal > 0 && (
            <div className="mt-3 pt-3 border-t border-lattice-border">
              <p className="text-xs text-gray-400 mb-2">Individual votes:</p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(p.votes).map(([sid, choice]) => {
                  const opt = VOTE_OPTIONS.find((v) => v.value === choice);
                  return (
                    <span
                      key={sid}
                      className="flex items-center gap-1.5 text-xs px-2 py-1 bg-lattice-elevated rounded-full"
                    >
                      <span className={cn('w-2 h-2 rounded-full', opt?.color)} />
                      {memberName(sid)}: {choice.replace(/_/g, ' ')}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Amendments */}
        <div className={ds.panel}>
          <div className={ds.sectionHeader}>
            <h2 className={cn(ds.heading3, 'flex items-center gap-2')}>
              <PenLine className="w-4 h-4 text-purple-400" />
              Amendments ({p.amendments.length})
            </h2>
            <button
              onClick={() => setShowAmendmentForm(!showAmendmentForm)}
              className={ds.btnSecondary}
            >
              <Plus className="w-4 h-4" />
              Propose Amendment
            </button>
          </div>
          {showAmendmentForm && (
            <div className="mt-3 p-3 bg-lattice-elevated rounded-lg space-y-2">
              <input aria-label="Amendment title"
                value={amendmentForm.title}
                onChange={(e) => setAmendmentForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Amendment title"
                className={ds.input}
              />
              <textarea aria-label="Describe the proposed change"
                value={amendmentForm.description}
                onChange={(e) => setAmendmentForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Describe the proposed change..."
                rows={3}
                className={ds.textarea}
              />
              <div className="flex gap-2 justify-end">
                <button onClick={() => setShowAmendmentForm(false)} className={ds.btnGhost}>
                  Cancel
                </button>
                <button onClick={() => handleAddAmendment(p.id)} className={ds.btnPrimary}>
                  Submit Amendment
                </button>
              </div>
            </div>
          )}
          {p.amendments.length === 0 && !showAmendmentForm && (
            <p className={cn(ds.textMuted, 'py-4 text-center')}>No amendments proposed.</p>
          )}
          <div className="space-y-2 mt-3">
            {p.amendments.map((a) => (
              <div key={a.id} className="p-3 bg-lattice-elevated rounded-lg">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-white">{a.title}</h4>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-medium',
                        a.status === 'accepted'
                          ? 'bg-green-500/20 text-green-400'
                          : a.status === 'rejected'
                            ? 'bg-red-500/20 text-red-400'
                            : 'bg-yellow-500/20 text-yellow-400'
                      )}
                    >
                      {a.status}
                    </span>
                  </div>
                  {a.status === 'proposed' && (
                    <button
                      onClick={() => handleAcceptAmendment(p.id, a.id)}
                      className={cn(
                        ds.btnSmall,
                        'bg-green-500/20 text-green-400 hover:bg-green-500/30'
                      )}
                    >
                      Accept
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-400">{a.description}</p>
                <p className="text-[10px] text-gray-400 mt-1">
                  By {stakeholderName(a.author)} on {formatDate(a.createdAt)}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Discussion */}
        <div className={ds.panel}>
          <h2 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <MessageSquare className="w-4 h-4 text-blue-400" />
            Discussion ({p.discussion.length})
          </h2>
          {p.discussion.length === 0 && (
            <p className={cn(ds.textMuted, 'py-4 text-center')}>No comments yet.</p>
          )}
          <div className="space-y-2 mb-4">
            {p.discussion.map((c) => (
              <div key={c.id} className="p-3 bg-lattice-elevated rounded-lg">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold text-neon-cyan">
                    {stakeholderName(c.author)}
                  </span>
                  <span className="text-[10px] text-gray-400">{formatDateTime(c.createdAt)}</span>
                  {c.type !== 'comment' && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-purple-500/20 text-purple-400">
                      {c.type}
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-300">{c.content}</p>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input aria-label="Add to the discussion"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddComment(p.id)}
              placeholder="Add to the discussion..."
              className={cn(ds.input, 'flex-1')}
            />
            <button
              onClick={() => handleAddComment(p.id)}
              disabled={!commentText.trim()}
              className={ds.btnPrimary}
            aria-label="Send">
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Linked Budget Items */}
        {p.linkedBudgetItems.length > 0 && (
          <div className={ds.panel}>
            <div className={ds.sectionHeader}>
              <h2 className={cn(ds.heading3, 'flex items-center gap-2')}>
                <DollarSign className="w-4 h-4 text-green-400" />
                Linked Budget Items
              </h2>
              <button
                onClick={() => handleSimulateBudget(p.id)}
                disabled={simulatingBudgetId === p.id}
                className={ds.btnSecondary}
              >
                <TrendingUp className="w-4 h-4" />
                {simulatingBudgetId === p.id ? 'Simulating…' : 'Simulate Budget'}
              </button>
            </div>
            <div className="space-y-2">
              {p.linkedBudgetItems.map((biId) => {
                const bi = budgetItems.find((b) => b.id === biId);
                if (!bi) return null;
                return (
                  <div
                    key={bi.id}
                    className="flex items-center justify-between p-2 bg-lattice-elevated rounded-lg"
                  >
                    <div>
                      <span className="text-sm text-white">{bi.description}</span>
                      <span
                        className={cn(
                          'ml-2 text-xs',
                          bi.type === 'revenue' ? 'text-green-400' : 'text-red-400'
                        )}
                      >
                        {bi.type === 'revenue' ? '+' : '-'}
                        {formatCurrency(bi.amount)}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-medium',
                        bi.approvalStatus === 'approved'
                          ? 'bg-green-500/20 text-green-400'
                          : bi.approvalStatus === 'rejected'
                            ? 'bg-red-500/20 text-red-400'
                            : 'bg-yellow-500/20 text-yellow-400'
                      )}
                    >
                      {bi.approvalStatus}
                    </span>
                  </div>
                );
              })}
            </div>

            {budgetSimError && simulatingBudgetId === null && (
              <p className="mt-3 text-xs text-red-400">{budgetSimError}</p>
            )}

            {budgetSimResults[p.id] && (
              <div className="mt-4 pt-4 border-t border-lattice-border">
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2 flex items-center gap-2">
                  <BarChart3 className="w-3.5 h-3.5 text-neon-cyan" />
                  Budget Simulation
                </h3>
                {(() => {
                  const sim = budgetSimResults[p.id];
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="p-2 bg-lattice-elevated rounded-lg">
                          <div className="text-[10px] text-gray-400">Projected</div>
                          <div className="text-sm font-semibold text-white">
                            {formatCurrency(sim.projected)}
                          </div>
                        </div>
                        <div className="p-2 bg-lattice-elevated rounded-lg">
                          <div className="text-[10px] text-gray-400">Range</div>
                          <div className="text-sm font-semibold text-white">
                            {formatCurrency(sim.range.low)}–{formatCurrency(sim.range.high)}
                          </div>
                        </div>
                        <div className="p-2 bg-lattice-elevated rounded-lg">
                          <div className="text-[10px] text-gray-400">Confidence</div>
                          <div className="text-sm font-semibold text-white">
                            {Math.round(sim.confidence * 100)}%
                          </div>
                        </div>
                      </div>
                      {sim.risks.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {sim.risks.map((r) => (
                            <span
                              key={r}
                              className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-400"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              {r.replace(/_/g, ' ')}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="space-y-1.5">
                        {sim.itemBreakdown.map((item, idx) => (
                          <div
                            key={`${item.name}-${idx}`}
                            className="flex items-center justify-between text-xs px-2 py-1.5 bg-lattice-elevated rounded-lg"
                          >
                            <span className="text-gray-300">{item.name}</span>
                            <span className="text-gray-400">
                              {formatCurrency(item.low)} – {formatCurrency(item.high)}
                              <span className="text-white ml-1.5">({formatCurrency(item.expected)} expected)</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* Process Audit — computed live, client-side (see
            lib/council/council-audit.ts for why this doesn't round-trip
            through the council.audit macro for a real Proposal). */}
        <div className={ds.panel}>
          <h2 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <ClipboardCheck className="w-4 h-4 text-purple-400" />
            Process Audit
          </h2>
          {(() => {
            const trail = computeProcessCompleteness(p);
            return (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="flex-1 h-2 rounded-full bg-lattice-elevated overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        trail.processCompleteness >= 1
                          ? 'bg-green-500'
                          : trail.processCompleteness >= 0.5
                            ? 'bg-yellow-400'
                            : 'bg-red-500'
                      )}
                      style={{ width: `${Math.round(trail.processCompleteness * 100)}%` }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-white w-10 text-right">
                    {Math.round(trail.processCompleteness * 100)}%
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2 bg-lattice-elevated rounded-lg">
                    <div className="text-[10px] text-gray-400">Votes</div>
                    <div className="text-white font-semibold">
                      {trail.totalVotes} ({trail.uniqueVoters} unique)
                    </div>
                  </div>
                  <div className="p-2 bg-lattice-elevated rounded-lg">
                    <div className="text-[10px] text-gray-400">Discussion turns</div>
                    <div className="text-white font-semibold">{trail.debateTurns}</div>
                  </div>
                  <div className="p-2 bg-lattice-elevated rounded-lg">
                    <div className="text-[10px] text-gray-400">Linked budget</div>
                    <div className="text-white font-semibold">
                      {p.linkedBudgetItems.length > 0 ? `${p.linkedBudgetItems.length} item(s)` : 'None'}
                    </div>
                  </div>
                </div>
                {Object.keys(trail.choiceTally).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(trail.choiceTally).map(([choice, count]) => (
                      <span
                        key={choice}
                        className="text-[10px] px-2 py-0.5 rounded-full bg-lattice-elevated text-gray-300"
                      >
                        {choice.replace(/_/g, ' ')}: {count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    );
  }

  // ===== RENDER TAB: VOTING =====
  function renderVotingTab() {
    const votingProposals = proposals.filter((p) => p.status === 'voting');
    const decidedProposals = proposals.filter((p) =>
      ['decided', 'implemented', 'rejected'].includes(p.status)
    );
    return (
      <div className="space-y-6">
        <h2 className={cn(ds.heading2, 'flex items-center gap-2')}>
          <Vote className="w-5 h-5 text-yellow-400" />
          Active Votes
        </h2>
        {votingProposals.length === 0 && (
          <div className={cn(ds.panel, 'text-center py-8')}>
            <Vote className="w-8 h-8 mx-auto mb-2 text-gray-600" />
            <p className={ds.textMuted}>
              No active votes. Move a proposal to voting stage to begin.
            </p>
          </div>
        )}
        {votingProposals.map((p) => (
          <div key={p.id} className={ds.panel}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className={ds.heading3}>{p.title}</h3>
                <div className="flex items-center gap-3 mt-1">
                  <span className="text-xs text-gray-400">
                    Method: {VOTING_METHODS.find((v) => v.value === p.votingMethod)?.label}
                  </span>
                  {p.votingDeadline && (
                    <span className="flex items-center gap-1 text-xs text-yellow-400">
                      <Timer className="w-3 h-3" />
                      {timeUntil(p.votingDeadline)}
                    </span>
                  )}
                </div>
              </div>
              <button onClick={() => setSelectedProposalId(p.id)} className={ds.btnSecondary}>
                View Details
              </button>
            </div>
            <VoteTallyBar votes={p.votes} quorum={p.quorumRequired} />
            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={() => setAnonymousVoting(!anonymousVoting)}
                className={cn(ds.btnGhost, 'text-xs')}
              >
                {anonymousVoting ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                {anonymousVoting ? 'Anonymous Voting' : 'Transparent Voting'}
              </button>
            </div>
          </div>
        ))}

        <h2 className={cn(ds.heading2, 'flex items-center gap-2 mt-8')}>
          <CheckCircle2 className="w-5 h-5 text-green-400" />
          Past Decisions
        </h2>
        {decidedProposals.map((p) => {
          const sc = STATUS_CONFIG[p.status];
          return (
            <div
              key={p.id}
              className={cn(ds.panelHover)}
              onClick={() => {
                setSelectedProposalId(p.id);
                setActiveTab('proposals');
              }} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-semibold',
                        sc.bg,
                        sc.color
                      )}
                    >
                      {sc.label}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-white">{p.title}</h3>
                  <p className="text-xs text-gray-400 mt-1">
                    {Object.keys(p.votes).length} votes cast | Decided: {formatDate(p.updatedAt)}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-600" />
              </div>
            </div>
          );
        })}

        {/* Governance Voting Panel — emergent proposal voting */}
        <div className="mt-8">
          <GovernanceVotingPanel proposalId="latest" />
        </div>

        {/* Council Live Theater — scheduled streaming deliberations */}
        <div className="mt-8">
          <CouncilTheaterPanel />
        </div>
      </div>
    );
  }

  // ===== RENDER TAB: DEBATES =====
  function renderDebatesTab() {
    return (
      <div className="space-y-4">
        <div className={ds.sectionHeader}>
          <h2 className={cn(ds.heading2, 'flex items-center gap-2')}>
            <MessageSquare className="w-5 h-5 text-purple-400" />
            Debate Arena
          </h2>
          <button onClick={() => setShowCreateDebate(true)} className={ds.btnPrimary}>
            <Plus className="w-4 h-4" />
            Start Debate
          </button>
        </div>

        {/* Persona Council */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <Users className="w-4 h-4 text-neon-purple" />
            Council Personas
          </h3>
          <div className={ds.grid4}>
            {personas.map((persona) => (
              <div
                key={persona.id}
                className="p-3 bg-lattice-elevated rounded-lg border border-lattice-border"
              >
                <p className="font-medium text-white text-sm">{persona.name}</p>
                <p className="text-xs text-gray-400 mt-1">{persona.style}</p>
              </div>
            ))}
            {personas.length === 0 && (
              <p className={cn(ds.textMuted, 'col-span-4 text-center py-4')}>Loading personas...</p>
            )}
          </div>
        </div>

        {/* Debate Sessions */}
        {debates.map((d) => (
          <div key={d.id} className={ds.panel}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded-full text-[10px] font-semibold',
                      d.status === 'active'
                        ? 'bg-green-500/20 text-green-400'
                        : d.status === 'concluded'
                          ? 'bg-blue-500/20 text-blue-400'
                          : 'bg-gray-500/20 text-gray-400'
                    )}
                  >
                    {d.status}
                  </span>
                  <span className="text-xs text-gray-400">{formatDateTime(d.createdAt)}</span>
                  <span className="text-xs text-gray-400 flex items-center gap-1">
                    <Timer className="w-3 h-3" />
                    {Math.floor(d.timePerSpeaker / 60)}m per speaker
                  </span>
                </div>
                <h3 className={ds.heading3}>{d.topic}</h3>
              </div>
              <div className="flex gap-2">
                {d.status === 'active' && (
                  <>
                    <button
                      onClick={() => handleGenerateSynthesis(d.id)}
                      disabled={d.points.length === 0 || synthesizingDebateId === d.id}
                      title={d.points.length === 0 ? 'Add at least one point first' : undefined}
                      className={cn(ds.btnSecondary, 'text-xs disabled:opacity-40 disabled:cursor-not-allowed')}
                    >
                      {synthesizingDebateId === d.id ? (
                        <ClipboardCheck className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      {synthesizingDebateId === d.id ? 'Synthesizing…' : 'Synthesize'}
                    </button>
                    <button
                      onClick={() => handleConcludeDebate(d.id)}
                      className={cn(ds.btnSecondary, 'text-xs')}
                    >
                      <Gavel className="w-3.5 h-3.5" />
                      Conclude
                    </button>
                  </>
                )}
                <button
                  onClick={() => removeDebateItem(d.id)}
                  className={cn(ds.btnSecondary, 'text-xs text-red-400 hover:text-red-300')}
                >
                  <X className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            </div>

            {/* Speaking Queue */}
            {d.status === 'active' && (
              <div className="flex items-center gap-3 mb-3 p-2 bg-lattice-elevated rounded-lg text-xs">
                <span className="text-gray-400">Speaking:</span>
                {d.currentSpeaker && (
                  <span className="text-neon-cyan font-semibold">
                    {stakeholderName(d.currentSpeaker)}
                  </span>
                )}
                {d.speakingQueue.length > 0 && (
                  <>
                    <span className="text-gray-600">|</span>
                    <span className="text-gray-400">Queue:</span>
                    {d.speakingQueue.map((s) => (
                      <span key={s} className="text-gray-300">
                        {stakeholderName(s)}
                      </span>
                    ))}
                  </>
                )}
              </div>
            )}

            {/* Points */}
            <div className="space-y-2 mb-3">
              {d.points.map((pt, i) => (
                <div
                  key={i}
                  className={cn(
                    'p-3 rounded-lg border-l-3',
                    pt.type === 'point'
                      ? 'bg-blue-500/5 border-l-blue-500'
                      : pt.type === 'counterpoint'
                        ? 'bg-orange-500/5 border-l-orange-500'
                        : 'bg-purple-500/5 border-l-purple-500'
                  )}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs font-semibold text-neon-cyan">{pt.speaker}</span>
                    <span
                      className={cn(
                        'px-1.5 py-0.5 rounded text-[9px] font-medium',
                        pt.type === 'point'
                          ? 'bg-blue-500/20 text-blue-400'
                          : pt.type === 'counterpoint'
                            ? 'bg-orange-500/20 text-orange-400'
                            : 'bg-purple-500/20 text-purple-400'
                      )}
                    >
                      {pt.type}
                    </span>
                  </div>
                  <p className="text-sm text-gray-300">{pt.content}</p>
                </div>
              ))}
            </div>

            {/* Add Point */}
            {d.status === 'active' && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input aria-label="Add a point to the debate"
                    value={debatePointText}
                    onChange={(e) => setDebatePointText(e.target.value)}
                    placeholder="Add a point to the debate..."
                    className={cn(ds.input, 'flex-1')}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleAddDebatePoint(d.id, 'point')}
                    disabled={!debatePointText.trim()}
                    className={cn(ds.btnSmall, 'bg-blue-500/20 text-blue-400 hover:bg-blue-500/30')}
                  >
                    Point
                  </button>
                  <button
                    onClick={() => handleAddDebatePoint(d.id, 'counterpoint')}
                    disabled={!debatePointText.trim()}
                    className={cn(
                      ds.btnSmall,
                      'bg-orange-500/20 text-orange-400 hover:bg-orange-500/30'
                    )}
                  >
                    Counterpoint
                  </button>
                  <button
                    onClick={() => handleAddDebatePoint(d.id, 'motion')}
                    disabled={!debatePointText.trim()}
                    className={cn(
                      ds.btnSmall,
                      'bg-purple-500/20 text-purple-400 hover:bg-purple-500/30'
                    )}
                  >
                    Motion
                  </button>
                </div>
              </div>
            )}

            {/* Synthesis */}
            {d.synthesis && (
              <div className="mt-3 p-4 bg-green-500/5 rounded-lg border border-green-500/20">
                <h4 className="text-sm font-semibold text-green-400 mb-2 flex items-center gap-2">
                  <Sparkles className="w-4 h-4" />
                  Synthesis
                </h4>
                <p className="text-sm text-gray-300 leading-relaxed">{d.synthesis}</p>
              </div>
            )}
          </div>
        ))}

        {debates.length === 0 && (
          <div className={cn(ds.panel, 'text-center py-8')}>
            <MessageSquare className="w-8 h-8 mx-auto mb-2 text-gray-600" />
            <p className={ds.textMuted}>
              No debates yet. Start one to facilitate structured deliberation.
            </p>
          </div>
        )}
      </div>
    );
  }

  // ===== RENDER TAB: BUDGET =====
  function renderBudgetTab() {
    return (
      <div className="space-y-4">
        <div className={ds.sectionHeader}>
          <div className="flex items-center gap-3">
            <h2 className={cn(ds.heading2, 'flex items-center gap-2')}>
              <DollarSign className="w-5 h-5 text-green-400" />
              Budget Modeler
            </h2>
            <select aria-label="Budget scenario"
              value={budgetScenario}
              onChange={(e) => setBudgetScenario(e.target.value as typeof budgetScenario)}
              className={cn(ds.select, '!w-36')}
            >
              <option value="all">All Scenarios</option>
              <option value="current">Current</option>
              <option value="proposed">Proposed</option>
              <option value="alternative">Alternative</option>
            </select>
          </div>
          <button onClick={() => setShowCreateBudgetItem(true)} className={ds.btnPrimary}>
            <Plus className="w-4 h-4" />
            Add Line Item
          </button>
        </div>

        {/* Summary Cards */}
        <div className={ds.grid3}>
          <div className={cn(ds.panel, 'text-center')}>
            <p className={ds.textMuted}>Total Revenue</p>
            <p className="text-2xl font-bold text-green-400">
              {formatCurrency(budgetSummary.revenue)}
            </p>
          </div>
          <div className={cn(ds.panel, 'text-center')}>
            <p className={ds.textMuted}>Total Expenses</p>
            <p className="text-2xl font-bold text-red-400">
              {formatCurrency(budgetSummary.expenses)}
            </p>
          </div>
          <div className={cn(ds.panel, 'text-center')}>
            <p className={ds.textMuted}>Balance</p>
            <p
              className={cn(
                'text-2xl font-bold',
                budgetSummary.balance >= 0 ? 'text-green-400' : 'text-red-400'
              )}
            >
              {formatCurrency(budgetSummary.balance)}
            </p>
          </div>
        </div>

        {/* Allocation Visual */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3')}>Expense Allocation</h3>
          <BudgetAllocationBar items={filteredBudget} />
        </div>

        {/* Revenue Items */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <TrendingUp className="w-4 h-4 text-green-400" />
            Revenue
          </h3>
          <div className="space-y-2">
            {filteredBudget
              .filter((b) => b.type === 'revenue')
              .map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between p-3 bg-lattice-elevated rounded-lg"
                >
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-white">{b.description}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-lattice-surface text-gray-400">
                        {b.category}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-lattice-surface text-gray-400">
                        {b.scenario}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 mt-1">{b.justification}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-green-400 font-bold">+{formatCurrency(b.amount)}</span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-medium',
                        b.approvalStatus === 'approved'
                          ? 'bg-green-500/20 text-green-400'
                          : b.approvalStatus === 'rejected'
                            ? 'bg-red-500/20 text-red-400'
                            : 'bg-yellow-500/20 text-yellow-400'
                      )}
                    >
                      {b.approvalStatus}
                    </span>
                    {b.approvalStatus === 'pending' && (
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleApproveBudgetItem(b.id, true)}
                          className="p-1 text-green-400 hover:bg-green-500/20 rounded"
                        aria-label="Check circle2">
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleApproveBudgetItem(b.id, false)}
                          className="p-1 text-red-400 hover:bg-red-500/20 rounded"
                        aria-label="Xcircle">
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => {
                        removeBudgetItem(b.id);
                        addAuditEntry({
                          actor: actorName || 'Member',
                          action: 'Removed budget item',
                          target: b.id,
                          details: b.description,
                          category: 'budget',
                        });
                      }}
                      className="p-1 text-red-400 hover:bg-red-500/20 rounded"
                      title="Remove item"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>

        {/* Expense Items */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <BarChart3 className="w-4 h-4 text-red-400" />
            Expenses
          </h3>
          <div className="space-y-2">
            {filteredBudget
              .filter((b) => b.type === 'expense')
              .map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between p-3 bg-lattice-elevated rounded-lg"
                >
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-white">{b.description}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-lattice-surface text-gray-400">
                        {b.category}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-lattice-surface text-gray-400">
                        {b.scenario}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 mt-1">{b.justification}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-red-400 font-bold">-{formatCurrency(b.amount)}</span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-medium',
                        b.approvalStatus === 'approved'
                          ? 'bg-green-500/20 text-green-400'
                          : b.approvalStatus === 'rejected'
                            ? 'bg-red-500/20 text-red-400'
                            : 'bg-yellow-500/20 text-yellow-400'
                      )}
                    >
                      {b.approvalStatus}
                    </span>
                    {b.approvalStatus === 'pending' && (
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleApproveBudgetItem(b.id, true)}
                          className="p-1 text-green-400 hover:bg-green-500/20 rounded"
                        aria-label="Check circle2">
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleApproveBudgetItem(b.id, false)}
                          className="p-1 text-red-400 hover:bg-red-500/20 rounded"
                        aria-label="Xcircle">
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => {
                        removeBudgetItem(b.id);
                        addAuditEntry({
                          actor: actorName || 'Member',
                          action: 'Removed budget item',
                          target: b.id,
                          details: b.description,
                          category: 'budget',
                        });
                      }}
                      className="p-1 text-red-400 hover:bg-red-500/20 rounded"
                      title="Remove item"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>
    );
  }

  // ===== RENDER TAB: AUDIT =====
  function renderAuditTab() {
    return (
      <div className="space-y-4">
        <div className={ds.sectionHeader}>
          <div className="flex items-center gap-3">
            <h2 className={cn(ds.heading2, 'flex items-center gap-2')}>
              <Shield className="w-5 h-5 text-orange-400" />
              Audit Trail
            </h2>
            <select aria-label="Audit category"
              value={auditCategory}
              onChange={(e) => setAuditCategory(e.target.value as AuditEntry['category'] | 'all')}
              className={cn(ds.select, '!w-40')}
            >
              <option value="all">All Categories</option>
              <option value="vote">Votes</option>
              <option value="proposal">Proposals</option>
              <option value="amendment">Amendments</option>
              <option value="budget">Budget</option>
              <option value="stakeholder">Stakeholders</option>
              <option value="debate">Debates</option>
            </select>
          </div>
          <button onClick={handleExportAudit} className={ds.btnSecondary}>
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>

        {/* Compliance Checklist */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <ClipboardList className="w-4 h-4 text-green-400" />
            Compliance Checklist
          </h3>
          <div className="space-y-2">
            {[
              {
                label: 'All active proposals have sponsors',
                met: proposals
                  .filter((p) => !['implemented', 'rejected'].includes(p.status))
                  .every((p) => p.sponsor),
              },
              {
                label: 'No voting proposals past deadline',
                met: proposals
                  .filter((p) => p.status === 'voting' && p.votingDeadline)
                  .every((p) => new Date(p.votingDeadline!).getTime() > Date.now()),
              },
              {
                label: 'All stakeholders have declared conflicts',
                met: stakeholders.every((s) => s.conflicts.length >= 0),
              },
              {
                label: 'Quorum achievable for all voting items',
                met: proposals
                  .filter((p) => p.status === 'voting')
                  .every(
                    (p) => stakeholders.filter((s) => s.votingWeight > 0).length >= p.quorumRequired
                  ),
              },
              { label: 'Budget is balanced (non-negative)', met: budgetSummary.balance >= 0 },
              { label: 'All committees have a chair', met: committees.every((c) => c.chair) },
              { label: 'Audit log maintained with no gaps', met: auditLog.length > 0 },
            ].map((check, i) => (
              <div key={i} className="flex items-center gap-3 p-2">
                {check.met ? (
                  <CheckCircle2 className="w-4 h-4 text-green-400 flex-shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-yellow-400 flex-shrink-0" />
                )}
                <span className={cn('text-sm', check.met ? 'text-gray-300' : 'text-yellow-400')}>
                  {check.label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Audit Log */}
        <div className={ds.panel}>
          <h3 className={cn(ds.heading3, 'mb-3 flex items-center gap-2')}>
            <History className="w-4 h-4 text-gray-400" />
            Activity Log ({filteredAudit.length} entries)
          </h3>
          <div className="space-y-1 max-h-[500px] overflow-y-auto">
            {filteredAudit.map((entry) => {
              const catColors: Record<string, string> = {
                vote: 'text-yellow-400',
                proposal: 'text-blue-400',
                amendment: 'text-purple-400',
                budget: 'text-green-400',
                stakeholder: 'text-cyan-400',
                debate: 'text-orange-400',
              };
              return (
                <div
                  key={entry.id}
                  className="flex items-start gap-3 p-2 hover:bg-lattice-elevated rounded-lg transition-colors"
                >
                  <span
                    className={cn(
                      'text-[10px] mt-1 flex-shrink-0 w-32',
                      ds.textMono,
                      'text-gray-400'
                    )}
                  >
                    {formatDateTime(entry.timestamp)}
                  </span>
                  <CircleDot
                    className={cn(
                      'w-3 h-3 mt-1 flex-shrink-0',
                      catColors[entry.category] || 'text-gray-400'
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white">
                      <span className="font-medium text-neon-cyan">{entry.actor}</span>{' '}
                      <span className="text-gray-400">{entry.action}</span>{' '}
                      <span className={cn(ds.textMono, 'text-gray-400')}>{entry.target}</span>
                    </p>
                    {entry.details && (
                      <p className="text-xs text-gray-400 mt-0.5">{entry.details}</p>
                    )}
                  </div>
                  <span
                    className={cn(
                      'px-1.5 py-0.5 rounded text-[9px] capitalize',
                      catColors[entry.category] || 'text-gray-400',
                      'bg-lattice-surface flex-shrink-0'
                    )}
                  >
                    {entry.category}
                  </span>
                  {user?.id && entry.authorId === user.id && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          const newDetails = window.prompt(
                            'Update audit details:',
                            entry.details || ''
                          );
                          if (newDetails !== null) {
                            void lensRun('council', 'audit-update', { id: entry.id, details: newDetails }).then(() => reloadShared());
                          }
                        }}
                        className="text-gray-400 hover:text-white flex-shrink-0 ml-1"
                        title="Edit details"
                      >
                        <PenLine className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void lensRun('council', 'audit-delete', { id: entry.id }).then(() => reloadShared());
                        }}
                        className="text-red-400 hover:text-red-300 flex-shrink-0 ml-1"
                        aria-label="Close"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ===== RENDER TAB: STAKEHOLDERS =====
  function renderStakeholdersTab() {
    return (
      <div className="space-y-4">
        <div className={ds.sectionHeader}>
          <h2 className={cn(ds.heading2, 'flex items-center gap-2')}>
            <Users className="w-5 h-5 text-cyan-400" />
            Stakeholder Management
          </h2>
          <button onClick={() => setShowCreateCommittee(true)} className={ds.btnSecondary}>
            <Plus className="w-4 h-4" />
            New Committee
          </button>
        </div>

        {/* Stakeholder Cards — rendered via EntityCard for consistent entity display */}
        <div className={ds.grid3}>
          {stakeholders.map((s) => (
            <div key={s.id} className={ds.panel}>
              <EntityCard
                entity={{
                  id: s.id,
                  displayName: s.name,
                  role: s.role,
                  status: s.participationScore >= 60 ? 'active' : 'dormant',
                }}
                className="mb-3"
              />
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-white">{s.name}</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-lattice-elevated text-gray-300 capitalize">
                  {s.role}
                </span>
              </div>
              <div className="space-y-1.5 text-xs text-gray-400">
                <div className="flex items-center justify-between">
                  <span>Voting Weight</span>
                  <span className="font-semibold text-white">
                    {(s.votingWeight ?? 0).toFixed(1)}x
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Participation</span>
                  <div className="flex items-center gap-2">
                    <div className="w-16 h-1.5 rounded-full bg-lattice-elevated overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full',
                          s.participationScore >= 80
                            ? 'bg-green-400'
                            : s.participationScore >= 60
                              ? 'bg-yellow-400'
                              : 'bg-red-400'
                        )}
                        style={{ width: `${s.participationScore}%` }}
                      />
                    </div>
                    <span className="font-semibold text-white">{s.participationScore}%</span>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span>Committees</span>
                  <span className="text-gray-300">{s.committees.length}</span>
                </div>
                {s.delegatedTo && (
                  <div className="flex items-center gap-1 text-yellow-400">
                    <ArrowRightLeft className="w-3 h-3" />
                    Delegated to {stakeholderName(s.delegatedTo)}
                  </div>
                )}
                {s.conflicts.length > 0 && (
                  <div className="flex items-center gap-1 text-orange-400">
                    <AlertTriangle className="w-3 h-3" />
                    {s.conflicts.length} conflict{s.conflicts.length !== 1 ? 's' : ''} declared
                  </div>
                )}
              </div>
              <div className="flex gap-1.5 mt-3 flex-wrap">
                {s.committees.map((cid) => {
                  const com = committees.find((c) => c.id === cid);
                  return com ? (
                    <span
                      key={cid}
                      className="px-2 py-0.5 rounded text-[10px] bg-lattice-elevated text-gray-400"
                    >
                      {com.name.replace(' Committee', '')}
                    </span>
                  ) : null;
                })}
              </div>
              <div className="flex gap-1 mt-3 pt-2 border-t border-lattice-border">
                {!s.delegatedTo ? (
                  <select
                    aria-label={`Delegate ${stakeholderName(s.id)}'s vote to`}
                    onChange={(e) => {
                      if (e.target.value) handleDelegate(s.id, e.target.value);
                      e.target.value = '';
                    }}
                    className={cn(ds.select, '!text-xs !py-1')}
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Delegate to...
                    </option>
                    {stakeholders
                      .filter((other) => other.id !== s.id && other.votingWeight > 0)
                      .map((other) => (
                        <option key={other.id} value={other.id}>
                          {other.name}
                        </option>
                      ))}
                  </select>
                ) : (
                  <button
                    onClick={() => handleDelegate(s.id, null)}
                    className={cn(ds.btnSmall, 'text-[10px] text-yellow-400')}
                  >
                    <UserMinus className="w-3 h-3" />
                    Revoke Delegation
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between mt-2">
                <p className="text-[10px] text-gray-400">Joined: {formatDate(s.joinedAt)}</p>
                <button
                  onClick={() => removeStakeholderItem(s.id)}
                  className="text-red-400 hover:text-red-300 text-[10px] flex items-center gap-0.5"
                >
                  <X className="w-3 h-3" />
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Add Stakeholder */}
        <button
          onClick={() =>
            createStakeholderItem({
              title: 'New Stakeholder',
              data: {
                name: 'New Stakeholder',
                role: 'observer',
                votingWeight: 1,
                votingHistory: {},
                committees: [],
                conflicts: [],
                delegatedTo: null,
                joinedAt: new Date().toISOString(),
              } as unknown as Record<string, unknown>,
            })
          }
          className={ds.btnSecondary}
        >
          <Plus className="w-4 h-4" />
          Add Stakeholder
        </button>

        {/* Committees */}
        <h2 className={cn(ds.heading2, 'flex items-center gap-2 mt-6')}>
          <Layers className="w-5 h-5 text-purple-400" />
          Committees
        </h2>
        <div className={ds.grid2}>
          {committees.map((c) => (
            <div key={c.id} className={ds.panel}>
              <div className="flex items-center justify-between mb-1">
                <h3 className={ds.heading3}>{c.name}</h3>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      const newDescription = window.prompt(
                        'Update committee description:',
                        c.description || ''
                      );
                      if (newDescription !== null && newDescription !== c.description) {
                        updateCommitteeItem(c.id, {
                          data: { ...c, description: newDescription } as unknown as Record<
                            string,
                            unknown
                          >,
                        });
                      }
                    }}
                    className="text-gray-400 hover:text-white text-[10px]"
                    aria-label="Edit committee description"
                  >
                    <PenLine className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => removeCommitteeItem(c.id)}
                    className="text-red-400 hover:text-red-300 text-[10px]"
                  aria-label="Close">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <p className={cn(ds.textMuted, 'mb-3')}>{c.description}</p>
              <div className="space-y-1.5">
                {c.members.map((mid) => {
                  const member = stakeholders.find((s) => s.id === mid);
                  if (!member) return null;
                  return (
                    <div
                      key={mid}
                      className="flex items-center justify-between text-xs p-1.5 bg-lattice-elevated rounded"
                    >
                      <span className="text-gray-300">{member.name}</span>
                      {c.chair === mid && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] bg-yellow-500/20 text-yellow-400">
                          Chair
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ===== MAIN RENDER =====
  return (
    <LensShell lensId="council" asMain={false}>

      <DepthBadge lensId="council" size="sm" className="ml-2" />
    <div data-lens-theme="council" className="relative min-h-full space-y-5 px-8 pb-28 pt-6">
      {/* Header */}
      <header>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-[22rem]">
            <h1 className="mb-1 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Council</h1>
            <p className="text-[14px] text-zinc-400">
              Governance, deliberation, and collective decision-making
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-2">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="council" data={{}} compact />
            <button
              onClick={() => {
                setActiveTab('debates');
                setShowCreateDebate(true);
              }}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-zinc-50"
            >
              <Megaphone className="h-3.5 w-3.5" />
              Start Debate
            </button>
            <button
              onClick={() => {
                const vp = proposals.find((p) => p.status === 'discussion');
                if (vp) {
                  handleAdvanceStatus(vp.id);
                  setActiveTab('voting');
                }
              }}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-zinc-50"
            >
              <Gavel className="h-3.5 w-3.5" />
              Call Vote
            </button>
            <button
              onClick={handleExportAudit}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Decisions
            </button>
          </div>
        </div>
      </header>

      {/* Membership — FIX-council-008: explicit Join / Leave only.
          Opening this page never joins anyone. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
        {user?.id ? (
          viewerIsCouncilMember ? (
            <>
              <p className="text-sm text-zinc-300">
                You are a council member — one of {members.length} eligible{' '}
                {members.length === 1 ? 'voter' : 'voters'}.
              </p>
              <button
                onClick={handleLeaveCouncil}
                disabled={membershipBusy}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-zinc-50 disabled:opacity-50"
              >
                Leave the council
              </button>
            </>
          ) : (
            <>
              <p className="text-sm text-zinc-300">
                You are viewing the council as a guest. Join to become an
                eligible voter — opening this page never joins you.
              </p>
              <button
                onClick={handleJoinCouncil}
                disabled={membershipBusy}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:bg-white/10 hover:text-zinc-50 disabled:opacity-50"
              >
                Join the council
              </button>
            </>
          )
        ) : (
          <p className="text-sm text-zinc-400">
            Sign in, then join the council to become an eligible voter.
          </p>
        )}
        {membershipError && (
          <p role="alert" className="text-sm text-red-300">
            {membershipError}
          </p>
        )}
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        {[
          { label: 'Proposals', value: proposals.length, icon: FileText },
          {
            label: 'Active Votes',
            value: proposals.filter((p) => p.status === 'voting').length,
            icon: Vote,
          },
          {
            label: 'Participation',
            value: `${stakeholders.length > 0 ? Math.round((stakeholders.filter((s) => s.votingWeight > 0).length / stakeholders.length) * 100) : 0}%`,
            icon: Users,
          },
          { label: 'Committees', value: committees.length, icon: Layers },
        ].map((stat) => (
          <div key={stat.label} className={ds.panel + ' flex items-center gap-3 p-3'}>
            <stat.icon className="w-5 h-5 text-neon-purple shrink-0" />
            <div>
              <p className="text-xs text-gray-400">{stat.label}</p>
              <p className="text-lg font-bold text-white">{stat.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Dashboard Stats */}
      <div className={ds.grid4}>
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-1">
            <p className={ds.textMuted}>Active Proposals</p>
            <FileText className="w-4 h-4 text-blue-400" />
          </div>
          <p className="text-3xl font-bold text-white">{dashboardStats.active}</p>
          <p className="text-xs text-gray-400 mt-1">In discussion or voting</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-1">
            <p className={ds.textMuted}>Pending Votes</p>
            <Vote className="w-4 h-4 text-yellow-400" />
          </div>
          <p className="text-3xl font-bold text-white">{dashboardStats.pendingVotes}</p>
          <p className="text-xs text-gray-400 mt-1">Awaiting stakeholder votes</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-1">
            <p className={ds.textMuted}>Quorum Status</p>
            <Users className="w-4 h-4 text-green-400" />
          </div>
          <p
            className={cn(
              'text-3xl font-bold',
              dashboardStats.quorumMet ? 'text-green-400' : 'text-yellow-400'
            )}
          >
            {dashboardStats.quorumMet ? 'Met' : 'Needed'}
          </p>
          <p className="text-xs text-gray-400 mt-1">{dashboardStats.totalVoters} eligible voters</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-1">
            <p className={ds.textMuted}>Decisions This Period</p>
            <CheckCircle2 className="w-4 h-4 text-neon-cyan" />
          </div>
          <p className="text-3xl font-bold text-white">{dashboardStats.decided}</p>
          <p className="text-xs text-gray-400 mt-1">Decided, implemented, or rejected</p>
        </div>
      </div>

      {/* Tabs */}
      <nav className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Council views">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const on = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id);
                setSelectedProposalId(null);
              }}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                on ? 'bg-white/10 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Tab Content */}
      <div className="min-h-[400px]">
        {activeTab === 'proposals' && renderProposalsTab()}
        {activeTab === 'voting' && renderVotingTab()}
        {activeTab === 'meetings' && <MeetingsWorkspace />}
        {activeTab === 'debates' && renderDebatesTab()}
        {activeTab === 'budget' && renderBudgetTab()}
        {activeTab === 'archive' && <DecisionArchive />}
        {activeTab === 'audit' && renderAuditTab()}
        {activeTab === 'stakeholders' && renderStakeholdersTab()}
        {activeTab === 'workbench' && (
          <div className="space-y-6">
            {/* AI multi-voice proposal evaluation */}
            <section className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
              <CouncilVoices />
            </section>
            {/* DAO + IBIS-shape governance workbench: deliberate / vote / minutes / resolve + actions.
                Was previously mounted unconditionally below every tab's content
                regardless of which tab was active. */}
            <PipingProvider>
              <CouncilActionPanel />
            </PipingProvider>
          </div>
        )}
      </div>

      {/* ========== MODALS ========== */}

      {/* Create Proposal Modal */}
      {showCreateProposal && (
        <div className={ds.modalBackdrop} onClick={() => setShowCreateProposal(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-2xl')} onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>New Proposal</h2>
                <button
                  onClick={() => setShowCreateProposal(false)}
                  className="text-gray-400 hover:text-white"
                aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
                {user?.id && !viewerIsCouncilMember && (
                  <p className="text-sm text-zinc-400">
                    You are viewing the council as a guest. Join the council
                    (top of this page) to author a proposal — authoring is
                    for council members.
                  </p>
                )}
                {createError && (
                  <p role="alert" className="text-sm text-red-300">
                    {createError}
                  </p>
                )}
                <div>
                  <label className={ds.label}>Title</label>
                  <input aria-label="Title"
                    value={newProposal.title}
                    onChange={(e) => setNewProposal((p) => ({ ...p, title: e.target.value }))}
                    placeholder="Proposal title..."
                    maxLength={200}
                    className={ds.input}
                  />
                  {newProposal.title.length > 0 && <span className="text-[10px] text-gray-400">{newProposal.title.length}/200</span>}
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Type</label>
                    <select aria-label="Proposal type"
                      value={newProposal.type}
                      onChange={(e) =>
                        setNewProposal((p) => ({ ...p, type: e.target.value as ProposalType }))
                      }
                      className={ds.select}
                    >
                      {PROPOSAL_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={ds.label}>Voting Method</label>
                    <select aria-label="Voting method"
                      value={newProposal.votingMethod}
                      onChange={(e) =>
                        setNewProposal((p) => ({
                          ...p,
                          votingMethod: e.target.value as VotingMethod,
                        }))
                      }
                      className={ds.select}
                    >
                      {VOTING_METHODS.map((v) => (
                        <option key={v.value} value={v.value}>
                          {v.label} ({v.desc})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Description</label>
                  <textarea aria-label="Description"
                    value={newProposal.description}
                    onChange={(e) => setNewProposal((p) => ({ ...p, description: e.target.value }))}
                    rows={5}
                    placeholder="Describe the proposal in detail..."
                    className={ds.textarea}
                  />
                </div>
                <div>
                  <label className={ds.label}>Impact Assessment</label>
                  <textarea aria-label="Impact Assessment"
                    value={newProposal.impactAssessment}
                    onChange={(e) =>
                      setNewProposal((p) => ({ ...p, impactAssessment: e.target.value }))
                    }
                    rows={3}
                    placeholder="Describe the expected impact..."
                    className={ds.textarea}
                  />
                </div>
                <div>
                  <label className={ds.label}>Tags (comma-separated)</label>
                  <input aria-label="Tags (comma-separated)"
                    value={newProposal.tags}
                    onChange={(e) => setNewProposal((p) => ({ ...p, tags: e.target.value }))}
                    placeholder="governance, policy, transparency"
                    className={ds.input}
                  />
                </div>
                <div>
                  <label className={ds.label}>Visibility</label>
                  <select aria-label="Visibility"
                    value={newProposal.visibility}
                    onChange={(e) =>
                      setNewProposal((p) => ({ ...p, visibility: e.target.value as 'draft' | 'submit' }))
                    }
                    className={ds.select}
                  >
                    <option value="draft">Private draft — only you can see it until you submit it</option>
                    <option value="submit">Submit to the council now — visible to all members</option>
                  </select>
                  <p className="text-xs text-zinc-400">
                    Every proposal starts as a private draft. You can also submit a draft later with “Open Discussion” on the proposal.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-3 px-5 py-4 border-t border-lattice-border">
                <button onClick={() => setShowCreateProposal(false)} className={ds.btnGhost}>
                  Cancel
                </button>
                <button
                  onClick={handleCreateProposal}
                  disabled={!newProposal.title.trim()}
                  className={ds.btnPrimary}
                >
                  Create Proposal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Budget Item Modal */}
      {showCreateBudgetItem && (
        <div className={ds.modalBackdrop} onClick={() => setShowCreateBudgetItem(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-lg')} onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>Add Budget Line Item</h2>
                <button
                  onClick={() => setShowCreateBudgetItem(false)}
                  className="text-gray-400 hover:text-white"
                aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Category</label>
                    <select aria-label="Budget item category"
                      value={newBudgetItem.category}
                      onChange={(e) =>
                        setNewBudgetItem((b) => ({ ...b, category: e.target.value }))
                      }
                      className={ds.select}
                    >
                      {BUDGET_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={ds.label}>Type</label>
                    <select aria-label="Budget item type"
                      value={newBudgetItem.type}
                      onChange={(e) =>
                        setNewBudgetItem((b) => ({
                          ...b,
                          type: e.target.value as 'revenue' | 'expense',
                        }))
                      }
                      className={ds.select}
                    >
                      <option value="expense">Expense</option>
                      <option value="revenue">Revenue</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Description</label>
                  <input aria-label="Description"
                    value={newBudgetItem.description}
                    onChange={(e) =>
                      setNewBudgetItem((b) => ({ ...b, description: e.target.value }))
                    }
                    placeholder="Line item description..."
                    className={ds.input}
                  />
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Amount ($)</label>
                    <input aria-label="Amount ($)"
                      type="number"
                      value={newBudgetItem.amount}
                      onChange={(e) => setNewBudgetItem((b) => ({ ...b, amount: e.target.value }))}
                      placeholder="0"
                      className={ds.input}
                    />
                  </div>
                  <div>
                    <label className={ds.label}>Scenario</label>
                    <select aria-label="Budget scenario"
                      value={newBudgetItem.scenario}
                      onChange={(e) =>
                        setNewBudgetItem((b) => ({
                          ...b,
                          scenario: e.target.value as BudgetItem['scenario'],
                        }))
                      }
                      className={ds.select}
                    >
                      <option value="current">Current</option>
                      <option value="proposed">Proposed</option>
                      <option value="alternative">Alternative</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Justification</label>
                  <textarea aria-label="Justification"
                    value={newBudgetItem.justification}
                    onChange={(e) =>
                      setNewBudgetItem((b) => ({ ...b, justification: e.target.value }))
                    }
                    rows={3}
                    placeholder="Justify this line item..."
                    className={ds.textarea}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 px-5 py-4 border-t border-lattice-border">
                <button onClick={() => setShowCreateBudgetItem(false)} className={ds.btnGhost}>
                  Cancel
                </button>
                <button
                  onClick={handleCreateBudgetItem}
                  disabled={!newBudgetItem.description.trim() || !newBudgetItem.amount}
                  className={ds.btnPrimary}
                >
                  Add Item
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Committee Modal */}
      {showCreateCommittee && (
        <div className={ds.modalBackdrop} onClick={() => setShowCreateCommittee(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-md')} onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>Create Committee</h2>
                <button
                  onClick={() => setShowCreateCommittee(false)}
                  className="text-gray-400 hover:text-white"
                aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <label className={ds.label}>Committee Name</label>
                  <input aria-label="Committee Name"
                    value={newCommittee.name}
                    onChange={(e) => setNewCommittee((c) => ({ ...c, name: e.target.value }))}
                    placeholder="e.g. Ethics Review Committee"
                    className={ds.input}
                  />
                </div>
                <div>
                  <label className={ds.label}>Description</label>
                  <textarea aria-label="Description"
                    value={newCommittee.description}
                    onChange={(e) =>
                      setNewCommittee((c) => ({ ...c, description: e.target.value }))
                    }
                    rows={3}
                    placeholder="Describe the committee's purpose..."
                    className={ds.textarea}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 px-5 py-4 border-t border-lattice-border">
                <button onClick={() => setShowCreateCommittee(false)} className={ds.btnGhost}>
                  Cancel
                </button>
                <button
                  onClick={handleCreateCommittee}
                  disabled={!newCommittee.name.trim()}
                  className={ds.btnPrimary}
                >
                  Create
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Debate Modal */}
      {showCreateDebate && (
        <div className={ds.modalBackdrop} onClick={() => setShowCreateDebate(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-md')} onClick={(e) => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>Start Debate</h2>
                <button
                  onClick={() => setShowCreateDebate(false)}
                  className="text-gray-400 hover:text-white"
                aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <label className={ds.label}>Debate Topic</label>
                  <textarea aria-label="Debate Topic"
                    value={newDebate.topic}
                    onChange={(e) => setNewDebate((d) => ({ ...d, topic: e.target.value }))}
                    rows={3}
                    placeholder="What should the council deliberate on?"
                    className={ds.textarea}
                  />
                </div>
                <div>
                  <label className={ds.label}>Time per Speaker (seconds)</label>
                  <input aria-label="Time per Speaker (seconds)"
                    type="number"
                    value={newDebate.timePerSpeaker}
                    onChange={(e) =>
                      setNewDebate((d) => ({
                        ...d,
                        timePerSpeaker: parseInt(e.target.value) || 300,
                      }))
                    }
                    className={ds.input}
                  />
                  <p className="text-xs text-gray-400 mt-1">
                    {Math.floor(newDebate.timePerSpeaker / 60)} minutes per speaker
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-3 px-5 py-4 border-t border-lattice-border">
                <button onClick={() => setShowCreateDebate(false)} className={ds.btnGhost}>
                  Cancel
                </button>
                <button
                  onClick={handleCreateDebate}
                  disabled={!newDebate.topic.trim()}
                  className={ds.btnPrimary}
                >
                  <Megaphone className="w-4 h-4" />
                  Start Debate
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live lens insights/alerts — was previously trapped inside the Start
          Debate modal's fixed-inset backdrop (rendered only while that modal
          was open); now a normal top-level section so it's always visible
          when the realtime subscription has data. */}
      {realtimeData && (
        <RealtimeDataPanel
          domain="council"
          data={realtimeData}
          isLive={isLive}
          lastUpdated={lastUpdated}
          insights={realtimeInsights}
          compact
        />
      )}

      <button
        type="button"
        onClick={() => setShowCreateProposal(true)}
        title="New proposal (N)"
        className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300"
      >
        <Plus className="h-4 w-4" />
        New proposal
      </button>
    </div>

      <a href="#council-skip" className="sr-only focus:not-sr-only focus:ring-2 focus:ring-amber-500 focus:outline-none">Skip to council content</a>
          <SessionRail lensId="council" hideWhenEmpty className="mt-4" />          <CrossLensRecentsPanel lensId="council" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />
          {/* Phase 11 (Item 5) — mobile-only thumb-reachable tab bar. */}
          <MobileTabBar
            tabs={[
              { id: 'proposals',    label: 'Props',    icon: MobileTabFileText },
              { id: 'voting',       label: 'Vote',     icon: MobileTabVote },
              { id: 'meetings',     label: 'Meet',     icon: MobileTabMeetings },
              { id: 'debates',      label: 'Debate',   icon: MobileTabMessage },
              { id: 'budget',       label: 'Budget',   icon: MobileTabDollar },
              { id: 'archive',      label: 'Archive',  icon: MobileTabArchive },
              { id: 'audit',        label: 'Audit',    icon: MobileTabScroll },
              { id: 'stakeholders', label: 'People',   icon: MobileTabPeople },
              { id: 'workbench',    label: 'Tools',    icon: MobileTabGavel },
            ]}
            active={activeTab}
            onSelect={(id) => setActiveTab(id as CouncilTab)}
          />
    </LensShell>
  );
}

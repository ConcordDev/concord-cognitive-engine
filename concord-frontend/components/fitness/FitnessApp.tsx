'use client';

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { DraftedTextarea } from '@/components/lens/DraftedTextarea';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { useLensStatePersistence } from '@/lib/lens-state-persistence';
import { WgerFeedPanel } from '@/components/fitness/WgerFeedPanel';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { platformSkin } from '@/components/lens/skins/platform';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { FitnessFeed } from '@/components/fitness/FitnessFeed';
import { CommunityRedditSlot } from '@/lib/community/CommunityRedditSlot';
import { RoutesPanel } from '@/components/fitness/RoutesPanel';
import { FitnessStravaSection } from '@/components/fitness/FitnessStravaSection';
import WorkoutLogger from '@/components/fitness/WorkoutLogger';
import HeartRateZones from '@/components/fitness/HeartRateZones';
import SleepRecovery from '@/components/fitness/SleepRecovery';
import { BodyLog } from '@/components/fitness/BodyLog';
import { WellnessSection } from '@/components/wellness/WellnessSection';
import ActivityRings from '@/components/fitness/ActivityRings';
import WorkoutPlanner from '@/components/fitness/WorkoutPlanner';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { lensRun } from '@/lib/api/client';
import { useLensData, LensItem } from '@/lib/hooks/use-lens-data';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import {
  Dumbbell, Users, ListChecks, CalendarDays, Shield, Medal, Sparkles,
  Plus, Search, X, Trash2, Target, Timer, Zap, User, Calendar,
  TrendingUp, Award, Activity,
  ChevronRight, DollarSign, Calculator,
  MapPin, Phone, Mail,
  Brain, Layers, ArrowUpRight, ArrowDownRight, Minus,
  ClipboardList, UserPlus, Eye, FileText,
  Flame,
} from 'lucide-react';
import { ErrorState } from '@/components/common/EmptyState';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { WorkoutFinishPanel } from '@/components/fitness/WorkoutFinishPanel';
import LiveFeed from '@/components/lens/LiveFeed';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type ModeTab = 'Clients' | 'Programs' | 'Workouts' | 'Classes' | 'Teams' | 'Recruiting' | 'Log' | 'HRZones' | 'Recovery' | 'Activity' | 'AIPlan' | 'Finish' | 'Routes' | 'Body' | 'Feed';
type ArtifactType = 'Client' | 'Program' | 'Workout' | 'Class' | 'Team' | 'Athlete';
type Status = 'active' | 'paused' | 'completed' | 'deferred' | 'graduated';

type ExerciseCategory = 'Upper' | 'Lower' | 'Core' | 'Cardio' | 'Flexibility';
type TrainingPhase = 'Hypertrophy' | 'Strength' | 'Power' | 'Deload';
type RecruitStage = 'prospect' | 'contacted' | 'visited' | 'offered' | 'committed';

interface Exercise {
  id: string;
  name: string;
  category: ExerciseCategory;
  sets: number;
  reps: number;
  weight: number;
  restSeconds: number;
  rpe: number;
  isSuperset: boolean;
  supersetGroup: string;
  notes: string;
}

interface BodyMetric {
  date: string;
  weight: number;
  bodyFat: number;
  chest: number;
  waist: number;
  hips: number;
  arms: number;
  thighs: number;
}

interface PersonalRecord {
  exercise: string;
  weight: number;
  reps: number;
  date: string;
}

interface ProgressPhoto {
  date: string;
  label: string;
}

interface TrainingBlock {
  id: string;
  name: string;
  phase: TrainingPhase;
  weeks: number;
  weeklyVolume: number;
  overloadPercent: number;
  notes: string;
  /** Set when the block was attached from an existing Workout record
   *  (F14: the Program form could not attach an existing workout). */
  workoutId?: string;
}

interface ClassSlot {
  id: string;
  day: string;
  time: string;
  name: string;
  instructor: string;
  capacity: number;
  enrolled: number;
  waitlist: number;
  pricePerHead: number;
  attended: number;
  cancellations: number;
}

interface RosterEntry {
  name: string;
  position: string;
  number: string;
  stats: string;
  status: 'active' | 'injured' | 'reserve';
}

interface SeasonGame {
  date: string;
  opponent: string;
  location: string;
  result: string;
}

interface FitnessArtifact {
  artifactType: ArtifactType;
  status: Status;
  description: string;
  coach?: string;
  category?: string;
  duration?: number;
  intensity?: 'low' | 'moderate' | 'high' | 'extreme';
  schedule?: string;
  goal?: string;
  startDate?: string;
  notes?: string;
  exercises?: Exercise[];
  bodyMetrics?: BodyMetric[];
  personalRecords?: PersonalRecord[];
  progressPhotos?: ProgressPhoto[];
  complianceRate?: number;
  goals?: { label: string; current: number; target: number }[];
  trainingBlocks?: TrainingBlock[];
  macroCycle?: string;
  mesoCycle?: string;
  microCycle?: string;
  autoProgressionRules?: string;
  classSlots?: ClassSlot[];
  roster?: RosterEntry[];
  seasonSchedule?: SeasonGame[];
  practicePlans?: string[];
  recruitStage?: RecruitStage;
  email?: string;
  phone?: string;
  location?: string;
  [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */


const MODE_TABS: { id: ModeTab; icon: React.ComponentType<{ className?: string; size?: number | string }>; defaultType: ArtifactType }[] = [
  { id: 'Clients', icon: Users, defaultType: 'Client' },
  { id: 'Programs', icon: ListChecks, defaultType: 'Program' },
  { id: 'Workouts', icon: Dumbbell, defaultType: 'Workout' },
  { id: 'Classes', icon: CalendarDays, defaultType: 'Class' },
  { id: 'Teams', icon: Shield, defaultType: 'Team' },
  { id: 'Recruiting', icon: Medal, defaultType: 'Athlete' },
  // Personal-fitness surfaces
  { id: 'Log', icon: Dumbbell, defaultType: 'Workout' },
  { id: 'HRZones', icon: Activity, defaultType: 'Workout' },
  { id: 'Recovery', icon: Activity, defaultType: 'Workout' },
  { id: 'Activity', icon: Activity, defaultType: 'Workout' },
  { id: 'AIPlan', icon: Sparkles, defaultType: 'Program' },
  { id: 'Finish', icon: Award, defaultType: 'Workout' },
  { id: 'Routes', icon: MapPin, defaultType: 'Workout' },
  { id: 'Body', icon: Activity, defaultType: 'Workout' },
  { id: 'Feed', icon: Activity, defaultType: 'Workout' },
];

const ALL_STATUSES: Status[] = ['active', 'paused', 'completed', 'deferred', 'graduated'];

const STATUS_COLORS: Record<Status, string> = {
  active: 'red-400',
  paused: 'amber-400',
  completed: 'neon-cyan',
  deferred: 'gray-400',
  graduated: 'red-300',
};

const EXERCISE_LIBRARY: { name: string; category: ExerciseCategory }[] = [
  { name: 'Bench Press', category: 'Upper' },
  { name: 'Overhead Press', category: 'Upper' },
  { name: 'Barbell Row', category: 'Upper' },
  { name: 'Pull-ups', category: 'Upper' },
  { name: 'Dumbbell Curl', category: 'Upper' },
  { name: 'Tricep Dip', category: 'Upper' },
  { name: 'Lateral Raise', category: 'Upper' },
  { name: 'Back Squat', category: 'Lower' },
  { name: 'Front Squat', category: 'Lower' },
  { name: 'Deadlift', category: 'Lower' },
  { name: 'Romanian Deadlift', category: 'Lower' },
  { name: 'Leg Press', category: 'Lower' },
  { name: 'Lunges', category: 'Lower' },
  { name: 'Calf Raise', category: 'Lower' },
  { name: 'Plank', category: 'Core' },
  { name: 'Russian Twist', category: 'Core' },
  { name: 'Hanging Leg Raise', category: 'Core' },
  { name: 'Ab Wheel Rollout', category: 'Core' },
  { name: 'Cable Crunch', category: 'Core' },
  { name: 'Running', category: 'Cardio' },
  { name: 'Rowing', category: 'Cardio' },
  { name: 'Cycling', category: 'Cardio' },
  { name: 'Jump Rope', category: 'Cardio' },
  { name: 'Burpees', category: 'Cardio' },
  { name: 'Yoga Flow', category: 'Flexibility' },
  { name: 'Static Stretching', category: 'Flexibility' },
  { name: 'Foam Rolling', category: 'Flexibility' },
  { name: 'Hip Opener Series', category: 'Flexibility' },
];

const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const CLASS_TIMES = ['6:00 AM', '7:00 AM', '8:00 AM', '9:00 AM', '10:00 AM', '12:00 PM', '4:00 PM', '5:00 PM', '6:00 PM', '7:00 PM'];

const RECRUIT_STAGES: RecruitStage[] = ['prospect', 'contacted', 'visited', 'offered', 'committed'];
const RECRUIT_STAGE_COLORS: Record<RecruitStage, string> = {
  prospect: 'gray-400',
  contacted: 'amber-400',
  visited: 'red-500',
  offered: 'red-300',
  committed: 'red-400',
};

const seedItems: { title: string; data: FitnessArtifact }[] = [];

/* ------------------------------------------------------------------ */
/*  Utility functions                                                  */
/* ------------------------------------------------------------------ */

function generateId() {
  return Math.random().toString(36).substring(2, 9);
}

function calcTotalVolume(exercises: Exercise[]): number {
  return exercises.reduce((sum, ex) => sum + ex.sets * ex.reps * ex.weight, 0);
}

function calcEstimatedDuration(exercises: Exercise[]): number {
  return exercises.reduce((sum, ex) => {
    const setTime = ex.sets * (30 + ex.restSeconds);
    return sum + setTime;
  }, 0) / 60;
}

function calcBMI(weightKg: number, heightCm: number): number {
  const heightM = heightCm / 100;
  return weightKg / (heightM * heightM);
}

function calcBodyFatNavy(waist: number, neck: number, height: number, isMale: boolean, hip?: number): number {
  if (isMale) {
    return 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(height)) - 450;
  }
  return 495 / (1.29579 - 0.35004 * Math.log10(waist + (hip || 0) - neck) + 0.22100 * Math.log10(height)) - 450;
}

function calcTDEE(weightKg: number, heightCm: number, age: number, isMale: boolean, activityLevel: number): number {
  const bmr = isMale
    ? 10 * weightKg + 6.25 * heightCm - 5 * age + 5
    : 10 * weightKg + 6.25 * heightCm - 5 * age - 161;
  return Math.round(bmr * activityLevel);
}

/** Mifflin-St Jeor BMR — the first step of calcTDEE, exposed so the
 *  TDEE panel can show it (F13: the panel named no formula and hid the
 *  BMR the chain is built on). */
function calcBMR(weightKg: number, heightCm: number, age: number, isMale: boolean): number {
  return Math.round(isMale
    ? 10 * weightKg + 6.25 * heightCm - 5 * age + 5
    : 10 * weightKg + 6.25 * heightCm - 5 * age - 161);
}

function calcMacros(tdee: number, goal: 'cut' | 'maintain' | 'bulk', weightKg: number) {
  const cals = goal === 'cut' ? tdee - 500 : goal === 'bulk' ? tdee + 300 : tdee;
  const protein = Math.round(weightKg * 2.2);
  const fat = Math.round((cals * 0.25) / 9);
  const carbs = Math.round((cals - protein * 4 - fat * 9) / 4);
  return { calories: cals, protein, carbs, fat };
}

function calc1RMEpley(weight: number, reps: number): number {
  if (reps === 1) return weight;
  return Math.round(weight * (1 + reps / 30));
}

function calc1RMBrzycki(weight: number, reps: number): number {
  if (reps === 1) return weight;
  return Math.round(weight * (36 / (37 - reps)));
}

/* ------------------------------------------------------------------ */
/*  Sub-panel components                                               */
/* ------------------------------------------------------------------ */

function ProgressBar({ value, max, color = 'red-400' }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div data-lens-theme="fitness" className="w-full bg-lattice-elevated rounded-full h-2.5 overflow-hidden">
      <div className={cn(`h-full rounded-full bg-${color} transition-all duration-500`)} style={{ width: `${pct}%` }} />
    </div>
  );
}

function StatCard({ icon: Icon, label, value, sub, color = 'red-400' }: { icon: React.ComponentType<{ className?: string; size?: number | string }>; label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <div className={ds.panel}>
      <Icon className={cn('w-5 h-5 mb-2', `text-${color}`)} />
      <p className="text-2xl font-bold">{value}</p>
      <p className={ds.textMuted}>{label}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Per-view coach header (FIX-fitness-012)                            */
/* ------------------------------------------------------------------ */
// The CRM stat grid + Quick Actions are the coaching-business
// dashboard — they belong on the CRM tabs only. On the training tabs
// (Log, HRZones, Recovery, Activity, AIPlan, Finish, Routes) the
// header shows that view's own data, loaded from the same read
// actions the panels use (one lightweight read, only for the active
// tab). The header never fabricates: a view with no data shows a
// neutral "no data yet" state, and a failed read renders nothing
// rather than a made-up figure. (The panels load their full data
// separately, so the header's read is a second call for the same
// action — a read, idempotent, and only for the active tab. Feed has
// no summary data — it is a list, so it gets no stat header.)

const TRAINING_TABS = new Set(['Log', 'HRZones', 'Recovery', 'Activity', 'AIPlan', 'Finish', 'Routes', 'Body', 'Feed']);

type CoachHeaderCard = { icon: React.ComponentType<{ className?: string; size?: number | string }>; label: string; value: string | number; sub?: string };

export function CoachViewHeader({ activeTab, programCount, workoutCount }: { activeTab: string; programCount: number; workoutCount: number }) {
  const [cards, setCards] = useState<CoachHeaderCard[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setCards(null);
      try {
        let next: CoachHeaderCard[] | null = null;
        if (activeTab === 'Log') {
          const res = await lensRun({ domain: 'fitness', action: 'workout-list', input: {} });
          const workouts = (res.data?.result?.workouts || []) as { id?: string; title?: string; startedAt?: string; exercises?: { sets?: unknown[] }[] }[];
          const totalSets = workouts.reduce((s, w) => s + (w.exercises || []).reduce((a, e) => a + (e.sets || []).length, 0), 0);
          const last = workouts[0];
          next = [
            { icon: Dumbbell, label: 'Workouts logged', value: workouts.length },
            { icon: ListChecks, label: 'Total sets', value: totalSets },
            { icon: CalendarDays, label: 'Last workout', value: last?.startedAt ? new Date(last.startedAt).toLocaleDateString() : '—' },
          ];
        } else if (activeTab === 'HRZones') {
          // The panel's defaults (age 30, resting HR 60, Tanaka).
          const res = await lensRun({ domain: 'fitness', action: 'hr-zones', input: { age: 30, restingHr: 60, method: 'tanaka' } });
          const r = res.data?.result as { zones?: unknown[]; maxHr?: number; restingHr?: number } | null;
          next = [
            { icon: Activity, label: 'Max HR', value: r?.maxHr ? `${r.maxHr} bpm` : '—' },
            { icon: Target, label: 'Zones', value: r?.zones?.length ?? 0 },
            { icon: Timer, label: 'Resting HR', value: r?.restingHr ? `${r.restingHr} bpm` : '—' },
          ];
        } else if (activeTab === 'Recovery') {
          const res = await lensRun({ domain: 'fitness', action: 'recovery-history', input: { days: 14 } });
          const days = (res.data?.result?.days || []) as { date: string; recoveryScore: number; sleepDurationHours: number; hrv: number }[];
          const latest = days[days.length - 1];
          next = latest ? [
            { icon: Activity, label: 'Latest recovery', value: `${Math.round(latest.recoveryScore)}%`, sub: latest.date },
            { icon: Timer, label: 'Sleep', value: `${latest.sleepDurationHours.toFixed(1)}h` },
            { icon: Zap, label: 'HRV', value: `${Math.round(latest.hrv)} ms` },
          ] : [
            { icon: Activity, label: 'Latest recovery', value: '—', sub: 'No recovery data yet' },
            { icon: Timer, label: 'Sleep', value: '—' },
            { icon: Zap, label: 'HRV', value: '—' },
          ];
        } else if (activeTab === 'Activity') {
          const res = await lensRun({ domain: 'fitness', action: 'activity-summary', input: { days: 7 } });
          const days = (res.data?.result?.days || []) as { date: string; moveCalories: number; moveGoal: number; exerciseMinutes: number; exerciseGoal: number; standHours: number; standGoal: number }[];
          const today = days[days.length - 1];
          next = today ? [
            { icon: Flame, label: 'Move today', value: `${today.moveCalories} kcal`, sub: `Goal ${today.moveGoal} kcal` },
            { icon: Timer, label: 'Exercise today', value: `${today.exerciseMinutes} min`, sub: `Goal ${today.exerciseGoal} min` },
            { icon: Target, label: 'Stand today', value: `${today.standHours}h`, sub: `Goal ${today.standGoal}h` },
          ] : [
            { icon: Flame, label: 'Move today', value: '—', sub: 'No activity data yet' },
            { icon: Timer, label: 'Exercise today', value: '—' },
            { icon: Target, label: 'Stand today', value: '—' },
          ];
        } else if (activeTab === 'AIPlan') {
          // AI plans are generated in the panel and saved as Programs;
          // there is no server list of AI plans, so the header counts
          // the saved plans (Programs) and the workouts they draw on.
          next = [
            { icon: Brain, label: 'Saved plans', value: programCount, sub: 'Programs from AI plans' },
            { icon: Sparkles, label: 'AI plan', value: programCount > 0 ? 'Ready' : 'None saved', sub: 'Generate one below' },
            { icon: Dumbbell, label: 'Workouts', value: workoutCount },
          ];
        } else if (activeTab === 'Finish') {
          const res = await lensRun({ domain: 'fitness', action: 'workout-list', input: {} });
          const workouts = (res.data?.result?.workouts || []) as { id?: string; title?: string; startedAt?: string; exercises?: { sets?: { weight?: number; reps?: number }[] }[] }[];
          const totalVolume = workouts.reduce((s, w) => s + (w.exercises || []).reduce((a, e) => a + (e.sets || []).reduce((x, set) => x + (Number(set.weight) || 0) * (Number(set.reps) || 0), 0), 0), 0);
          const last = workouts[0];
          next = [
            { icon: Award, label: 'Latest workout', value: last?.title || (last?.startedAt ? new Date(last.startedAt).toLocaleDateString() : '—'), sub: last?.startedAt ? new Date(last.startedAt).toLocaleDateString() : undefined },
            { icon: TrendingUp, label: 'Total volume', value: `${Math.round(totalVolume)} kg` },
            { icon: Dumbbell, label: 'Workouts', value: workouts.length },
          ];
        } else if (activeTab === 'Routes') {
          const res = await lensRun({ domain: 'fitness', action: 'route-list', input: {} });
          const routes = (res.data?.result?.routes || []) as { distanceKm?: number; name?: string }[];
          const totalKm = routes.reduce((s, r) => s + (Number(r.distanceKm) || 0), 0);
          const longest = routes.reduce((m, r) => Math.max(m, Number(r.distanceKm) || 0), 0);
          next = [
            { icon: MapPin, label: 'Routes', value: routes.length },
            { icon: TrendingUp, label: 'Total distance', value: `${totalKm.toFixed(1)} km` },
            { icon: Target, label: 'Longest route', value: `${longest.toFixed(1)} km` },
          ];
        }
        if (!cancelled) setCards(next);
      } catch {
        if (!cancelled) setCards(null);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [activeTab, programCount, workoutCount]);

  if (!cards) return null;
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3" data-testid="coach-view-header">
      {cards.map((c) => (
        <StatCard key={c.label} icon={c.icon} label={c.label} value={c.value} sub={c.sub} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Component                                                     */
/* ------------------------------------------------------------------ */

export default function FitnessApp() {
  useLensNav('fitness');
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('fitness');

  /* ---------- core state ---------- */
  const [surface, setSurface] = useState<'training' | 'coaching'>('training');
  const [activeTab, setActiveTab] = useState<ModeTab>('Clients');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<Status | 'all'>('all');

  // Lens-scoped keyboard commands. MyFitnessPal / Strava-coach idiom:
  // letters jump between coaching tabs.
  const searchInputRef = useRef<HTMLInputElement>(null);
  useLensCommand(
    [
      { id: 'tab-clients', keys: 'c', description: 'Clients', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Clients'); } },
      { id: 'tab-programs', keys: 'p', description: 'Programs', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Programs'); } },
      { id: 'tab-workouts', keys: 'w', description: 'Workouts', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Workouts'); } },
      { id: 'tab-classes', keys: 'l', description: 'Classes', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Classes'); } },
      { id: 'tab-teams', keys: 't', description: 'Teams', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Teams'); } },
      { id: 'tab-recruiting', keys: 'r', description: 'Recruiting', category: 'navigation', action: () => { setSurface('coaching'); setActiveTab('Recruiting'); } },      { id: "focus-search", keys: "/", description: "Focus search", category: "navigation", action: () => searchInputRef.current?.focus() },

    ],
    { lensId: 'fitness' }
  );
  const [showEditor, setShowEditor] = useState(false);
  const [editingItem, setEditingItem] = useState<LensItem<FitnessArtifact> | null>(null);
  const [selectedClient, setSelectedClient] = useState<LensItem<FitnessArtifact> | null>(null);
  const [showBodyComp, setShowBodyComp] = useState(false);
  const [actionResult, setActionResult] = useState<Record<string, unknown> | null>(null);
  const [planSaveNote, setPlanSaveNote] = useState<string | null>(null);
  // F14: card deletes were instant and unconfirmed — a first click arms
  // the confirm, a second click deletes (the fleet's two-step pattern).
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  /* ---------- editor form state ---------- */
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<ArtifactType>('Client');
  const [formStatus, setFormStatus] = useState<Status>('active');
  const [formDescription, setFormDescription] = useState('');
  const [formCoach, setFormCoach] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formDuration, setFormDuration] = useState('');
  const [formIntensity, setFormIntensity] = useState<'low' | 'moderate' | 'high' | 'extreme'>('moderate');
  const [formSchedule, setFormSchedule] = useState('');
  const [formGoal, setFormGoal] = useState('');
  const [formStartDate, setFormStartDate] = useState('');
  const [formNotes, setFormNotes] = useState('');

  /* ---------- workout builder state ---------- */
  const [workoutExercises, setWorkoutExercises] = useState<Exercise[]>([]);
  const [exerciseFilter, setExerciseFilter] = useState<ExerciseCategory | 'All'>('All');
  const [showExerciseLibrary, setShowExerciseLibrary] = useState(false);

  /* ---------- program periodization state ---------- */
  const [trainingBlocks, setTrainingBlocks] = useState<TrainingBlock[]>([]);
  const [attachWorkoutId, setAttachWorkoutId] = useState('');
  const [formMacroCycle, setFormMacroCycle] = useState('');
  const [formMesoCycle, setFormMesoCycle] = useState('');
  const [formMicroCycle, setFormMicroCycle] = useState('');
  const [formAutoProgression, setFormAutoProgression] = useState('');

  /* ---------- class schedule state ---------- */
  const [classSlots, setClassSlots] = useState<ClassSlot[]>([]);
  const [classViewDay, setClassViewDay] = useState<string>('Monday');

  /* ---------- team / recruiting state ---------- */
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [seasonGames, setSeasonGames] = useState<SeasonGame[]>([]);
  const [formRecruitStage, setFormRecruitStage] = useState<RecruitStage>('prospect');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formLocation, setFormLocation] = useState('');

  /* ---------- body comp calculator state ---------- */
  // F8: the modal unmounts on close, so every entered measurement used
  // to die with it — the "displayed-but-unregistered inputs" family.
  // The draft persists through the lens UI-state store and restores
  // when the modal reopens. (The panels' arithmetic itself was always
  // live off this state; the values that never registered at all in
  // the field trace to the shared shell's keystroke-eating class,
  // priced once at the platform layer — not forked here.)
  const { restore: bcRestore, persist: bcPersist } = useLensStatePersistence('fitness-bodycomp');
  const [bcSaved] = useState<Record<string, unknown>>(() => bcRestore() ?? {});
  const bcStr = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
  const [bcWeight, setBcWeight] = useState(bcStr(bcSaved.bcWeight, ''));
  const [bcHeight, setBcHeight] = useState(bcStr(bcSaved.bcHeight, ''));
  const [bcAge, setBcAge] = useState(bcStr(bcSaved.bcAge, ''));
  const [bcIsMale, setBcIsMale] = useState(bcSaved.bcIsMale !== false);
  const [bcActivity, setBcActivity] = useState(bcStr(bcSaved.bcActivity, '1.55'));
  const [bcGoal, setBcGoal] = useState<'cut' | 'maintain' | 'bulk'>(
    bcSaved.bcGoal === 'cut' || bcSaved.bcGoal === 'bulk' ? bcSaved.bcGoal : 'maintain',
  );
  const [bcWaist, setBcWaist] = useState(bcStr(bcSaved.bcWaist, ''));
  const [bcNeck, setBcNeck] = useState(bcStr(bcSaved.bcNeck, ''));
  const [bcHip, setBcHip] = useState(bcStr(bcSaved.bcHip, ''));
  const [bc1rmWeight, setBc1rmWeight] = useState(bcStr(bcSaved.bc1rmWeight, ''));
  const [bc1rmReps, setBc1rmReps] = useState(bcStr(bcSaved.bc1rmReps, ''));

  useEffect(() => {
    bcPersist({
      bcWeight, bcHeight, bcAge, bcIsMale, bcActivity, bcGoal,
      bcWaist, bcNeck, bcHip, bc1rmWeight, bc1rmReps,
    });
  }, [bcWeight, bcHeight, bcAge, bcIsMale, bcActivity, bcGoal, bcWaist, bcNeck, bcHip, bc1rmWeight, bc1rmReps, bcPersist]);

  /* ---------- client progress state ---------- */
  const [clientMetrics, setClientMetrics] = useState<BodyMetric[]>([]);
  const [clientPRs, setClientPRs] = useState<PersonalRecord[]>([]);
  const [clientPhotos, setClientPhotos] = useState<ProgressPhoto[]>([]);
  const [clientGoals, setClientGoals] = useState<{ label: string; current: number; target: number }[]>([]);

  /* ---------- data hooks ---------- */
  const { items, isLoading, isError, error, refetch, create, update, remove } = useLensData<FitnessArtifact>('fitness', 'artifact', {
    seed: seedItems.map(s => ({ title: s.title, data: s.data as unknown as Record<string, unknown>, meta: { status: s.data.status, tags: [s.data.artifactType] } })),
  });

  const runAction = useRunArtifact('fitness');

  /* ---------- derived ---------- */
  const currentTabType = MODE_TABS.find(t => t.id === activeTab)?.defaultType ?? 'Client';

  const filtered = useMemo(() => {
    let list = items.filter(i => (i.data as unknown as FitnessArtifact).artifactType === currentTabType);
    if (filterStatus !== 'all') list = list.filter(i => (i.data as unknown as FitnessArtifact).status === filterStatus);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(i => i.title.toLowerCase().includes(q) || (i.data as unknown as FitnessArtifact).description?.toLowerCase().includes(q));
    }
    return list;
  }, [items, currentTabType, filterStatus, searchQuery]);

  const stats = useMemo(() => {
    const all = items;
    const clients = all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Client');
    const activeClients = clients.filter(i => (i.data as unknown as FitnessArtifact).status === 'active');
    const classes = all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Class' && (i.data as unknown as FitnessArtifact).status === 'active');
    const totalClassRevenue = classes.reduce((sum, c) => {
      const d = c.data as unknown as FitnessArtifact;
      return sum + (d.classSlots || []).reduce((s, slot) => s + slot.enrolled * slot.pricePerHead, 0);
    }, 0);

    return {
      activeClients: activeClients.length,
      totalClients: clients.length,
      programs: all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Program').length,
      workouts: all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Workout').length,
      weeklyClasses: classes.length,
      teams: all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Team').length,
      prospects: all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Athlete').length,
      retentionRate: clients.length > 0 ? Math.round((activeClients.length / clients.length) * 100) : 0,
      monthlyRevenue: totalClassRevenue,
      sessionsThisWeek: all.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Workout' && (i.data as unknown as FitnessArtifact).status === 'active').length,
    };
  }, [items]);

  /* ---------- editor helpers ---------- */

  const resetForm = useCallback(() => {
    setFormTitle('');
    setFormType(currentTabType);
    setFormStatus('active');
    setFormDescription('');
    setFormCoach('');
    setFormCategory('');
    setFormDuration('');
    setFormIntensity('moderate');
    setFormSchedule('');
    setFormGoal('');
    setFormStartDate('');
    setFormNotes('');
    setWorkoutExercises([]);
    setTrainingBlocks([]);
    setFormMacroCycle('');
    setFormMesoCycle('');
    setFormMicroCycle('');
    setFormAutoProgression('');
    setClassSlots([]);
    setRoster([]);
    setSeasonGames([]);
    setFormRecruitStage('prospect');
    setFormEmail('');
    setFormPhone('');
    setFormLocation('');
  }, [currentTabType]);

  const openNewEditor = () => {
    setEditingItem(null);
    resetForm();
    setShowEditor(true);
  };

  const openEditEditor = (item: LensItem<FitnessArtifact>) => {
    const d = item.data as unknown as FitnessArtifact;
    setEditingItem(item);
    setFormTitle(item.title);
    setFormType(d.artifactType);
    setFormStatus(d.status);
    setFormDescription(d.description || '');
    setFormCoach(d.coach || '');
    setFormCategory(d.category || '');
    setFormDuration(d.duration != null ? String(d.duration) : '');
    setFormIntensity(d.intensity || 'moderate');
    setFormSchedule(d.schedule || '');
    setFormGoal(d.goal || '');
    setFormStartDate(d.startDate || '');
    setFormNotes(d.notes || '');
    setWorkoutExercises(d.exercises || []);
    setTrainingBlocks(d.trainingBlocks || []);
    setFormMacroCycle(d.macroCycle || '');
    setFormMesoCycle(d.mesoCycle || '');
    setFormMicroCycle(d.microCycle || '');
    setFormAutoProgression(d.autoProgressionRules || '');
    setClassSlots(d.classSlots || []);
    setRoster(d.roster || []);
    setSeasonGames(d.seasonSchedule || []);
    setFormRecruitStage(d.recruitStage || 'prospect');
    setFormEmail(d.email || '');
    setFormPhone(d.phone || '');
    setFormLocation(d.location || '');
    setShowEditor(true);
  };

  const handleSave = async () => {
    const payload = {
      title: formTitle,
      data: {
        artifactType: formType, status: formStatus, description: formDescription,
        coach: formCoach, category: formCategory,
        duration: formDuration ? parseInt(formDuration) : undefined,
        intensity: formIntensity, schedule: formSchedule, goal: formGoal,
        startDate: formStartDate, notes: formNotes,
        exercises: workoutExercises.length > 0 ? workoutExercises : undefined,
        trainingBlocks: trainingBlocks.length > 0 ? trainingBlocks : undefined,
        macroCycle: formMacroCycle || undefined,
        mesoCycle: formMesoCycle || undefined,
        microCycle: formMicroCycle || undefined,
        autoProgressionRules: formAutoProgression || undefined,
        classSlots: classSlots.length > 0 ? classSlots : undefined,
        roster: roster.length > 0 ? roster : undefined,
        seasonSchedule: seasonGames.length > 0 ? seasonGames : undefined,
        recruitStage: formType === 'Athlete' ? formRecruitStage : undefined,
        email: formEmail || undefined,
        phone: formPhone || undefined,
        location: formLocation || undefined,
      } as unknown as Partial<FitnessArtifact>,
      meta: { status: formStatus, tags: [formType] },
    };
    if (editingItem) await update(editingItem.id, payload);
    else await create(payload);
    setShowEditor(false);
  };

  /* F9 keep path — a generated plan (AI planner tab or the Generate
     Program quick action) used to evaporate with the view: no
     Save/Apply control, no record. Persist it as a Program record:
     one training block per template day, the day's exercises written
     into the block notes so the record carries the whole plan, and it
     lands in the Programs library where it can be edited like any
     other program. */
  const savePlanAsProgram = useCallback(async (plan: {
    goal: string; weeks: number; daysPerWeek: number;
    template: { day: string; focus: string; duration: number; exercises: { name: string; sets: number; reps: string; restSec: number }[] }[];
    progression: string; nutrition: string;
  }): Promise<string | null> => {
    const goalLabel = plan.goal.replace(/_/g, ' ');
    const title = `${goalLabel} program — ${plan.weeks}wk × ${plan.daysPerWeek}d`;
    const trainingBlocks: TrainingBlock[] = plan.template.map(d => ({
      id: generateId(),
      name: `${d.day} — ${d.focus}`,
      phase: plan.goal === 'strength' ? 'Strength' : 'Hypertrophy',
      weeks: plan.weeks,
      weeklyVolume: d.exercises.reduce((s, ex) => s + ex.sets, 0),
      overloadPercent: 0,
      notes: d.exercises.map(ex => `${ex.name} ${ex.sets}×${ex.reps} (rest ${ex.restSec}s)`).join('; '),
    }));
    await create({
      title,
      data: {
        artifactType: 'Program', status: 'active',
        description: `Generated plan — ${goalLabel}, ${plan.weeks} weeks × ${plan.daysPerWeek} days/week. Saved from the AI planner.`,
        goal: goalLabel,
        trainingBlocks,
        autoProgressionRules: plan.progression,
        notes: `Nutrition: ${plan.nutrition}`,
      } as unknown as Partial<FitnessArtifact>,
      meta: { status: 'active', tags: ['Program'] },
    });
    return title;
  }, [create]);

  const handleAction = async (action: string, artifactId?: string) => {
    const targetId = artifactId || editingItem?.id || filtered[0]?.id;
    if (!targetId) return;
    setPlanSaveNote(null);
    try {
      const result = await runAction.mutateAsync({ id: targetId, action });
      if (result.ok === false) { setActionResult({ message: `Action failed: ${(result as Record<string, unknown>).error || 'Unknown error'}` }); } else { setActionResult(result.result as Record<string, unknown>); }
    } catch (err) {
      console.error('Action failed:', err);
      setActionResult({ message: 'Action failed: the request did not go through. Try again.' });
    }
  };

  const openClientDashboard = (item: LensItem<FitnessArtifact>) => {
    const d = item.data as unknown as FitnessArtifact;
    setSelectedClient(item);
    setClientMetrics(d.bodyMetrics || []);
    setClientPRs(d.personalRecords || []);
    setClientPhotos(d.progressPhotos || []);
    setClientGoals(d.goals || []);
  };

  const saveClientProgress = async () => {
    if (!selectedClient) return;
    const d = selectedClient.data as unknown as FitnessArtifact;
    await update(selectedClient.id, {
      data: {
        ...d,
        bodyMetrics: clientMetrics,
        personalRecords: clientPRs,
        progressPhotos: clientPhotos,
        goals: clientGoals,
      } as unknown as Partial<FitnessArtifact>,
    });
    // Refresh the selected client reference
    const updated = items.find(i => i.id === selectedClient.id);
    if (updated) setSelectedClient(updated);
  };

  /* ---------- workout builder helpers ---------- */

  const addExercise = (name: string, category: ExerciseCategory) => {
    setWorkoutExercises(prev => [...prev, {
      id: generateId(), name, category, sets: 3, reps: 10, weight: 0,
      restSeconds: 60, rpe: 7, isSuperset: false, supersetGroup: '', notes: '',
    }]);
  };

  const updateExercise = (id: string, field: keyof Exercise, value: string | number | boolean) => {
    setWorkoutExercises(prev => prev.map(ex => ex.id === id ? { ...ex, [field]: value } : ex));
  };

  const removeExercise = (id: string) => {
    setWorkoutExercises(prev => prev.filter(ex => ex.id !== id));
  };

  /* ---------- training block helpers ---------- */

  const addTrainingBlock = () => {
    setTrainingBlocks(prev => [...prev, {
      id: generateId(), name: 'New Block', phase: 'Hypertrophy',
      weeks: 4, weeklyVolume: 0, overloadPercent: 5, notes: '',
    }]);
  };

  const updateBlock = (id: string, field: keyof TrainingBlock, value: string | number) => {
    setTrainingBlocks(prev => prev.map(b => b.id === id ? { ...b, [field]: value } : b));
  };

  const removeBlock = (id: string) => {
    setTrainingBlocks(prev => prev.filter(b => b.id !== id));
  };

  /* ---------- class schedule helpers ---------- */

  const addClassSlot = () => {
    setClassSlots(prev => [...prev, {
      id: generateId(), day: classViewDay, time: '9:00 AM', name: 'New Class',
      instructor: '', capacity: 20, enrolled: 0, waitlist: 0,
      pricePerHead: 25, attended: 0, cancellations: 0,
    }]);
  };

  const updateClassSlot = (id: string, field: keyof ClassSlot, value: string | number) => {
    setClassSlots(prev => prev.map(s => s.id === id ? { ...s, [field]: value } : s));
  };

  const removeClassSlot = (id: string) => {
    setClassSlots(prev => prev.filter(s => s.id !== id));
  };

  /* ---------- roster helpers ---------- */

  const addRosterEntry = () => {
    setRoster(prev => [...prev, { name: '', position: '', number: '', stats: '', status: 'active' }]);
  };

  const updateRosterEntry = (idx: number, field: keyof RosterEntry, value: string) => {
    setRoster(prev => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  };

  const removeRosterEntry = (idx: number) => {
    setRoster(prev => prev.filter((_, i) => i !== idx));
  };

  /* ---------- season schedule helpers ---------- */

  const addSeasonGame = () => {
    setSeasonGames(prev => [...prev, { date: '', opponent: '', location: '', result: '' }]);
  };

  /* ---------- client metric helpers ---------- */

  const addClientMetric = () => {
    setClientMetrics(prev => [...prev, {
      date: new Date().toISOString().split('T')[0], weight: 0, bodyFat: 0,
      chest: 0, waist: 0, hips: 0, arms: 0, thighs: 0,
    }]);
  };

  const addClientPR = () => {
    setClientPRs(prev => [...prev, { exercise: '', weight: 0, reps: 1, date: new Date().toISOString().split('T')[0] }]);
  };

  const addClientPhoto = () => {
    setClientPhotos(prev => [...prev, { date: new Date().toISOString().split('T')[0], label: 'Progress check-in' }]);
  };

  const addClientGoal = () => {
    setClientGoals(prev => [...prev, { label: '', current: 0, target: 100 }]);
  };

  const intensityColor = (level: string) => {
    switch (level) {
      case 'low': return 'red-400';
      case 'moderate': return 'red-500';
      case 'high': return 'amber-400';
      case 'extreme': return 'red-400';
      default: return 'gray-400';
    }
  };

  /* ---------- body comp calculations ---------- */

  const bmi = bcWeight && bcHeight ? calcBMI(parseFloat(bcWeight), parseFloat(bcHeight)) : null;
  const bodyFatEst = bcWaist && bcNeck && bcHeight
    ? calcBodyFatNavy(parseFloat(bcWaist), parseFloat(bcNeck), parseFloat(bcHeight), bcIsMale, bcHip ? parseFloat(bcHip) : undefined)
    : null;
  const tdee = bcWeight && bcHeight && bcAge
    ? calcTDEE(parseFloat(bcWeight), parseFloat(bcHeight), parseInt(bcAge), bcIsMale, parseFloat(bcActivity))
    : null;
  const bmr = bcWeight && bcHeight && bcAge
    ? calcBMR(parseFloat(bcWeight), parseFloat(bcHeight), parseInt(bcAge), bcIsMale)
    : null;
  const macros = tdee && bcWeight ? calcMacros(tdee, bcGoal, parseFloat(bcWeight)) : null;
  const oneRMEpley = bc1rmWeight && bc1rmReps ? calc1RMEpley(parseFloat(bc1rmWeight), parseInt(bc1rmReps)) : null;
  const oneRMBrzycki = bc1rmWeight && bc1rmReps ? calc1RMBrzycki(parseFloat(bc1rmWeight), parseInt(bc1rmReps)) : null;

  /* ---------- render ---------- */

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-red-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading workout data...</p>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message} onRetry={refetch} />
      </div>
    );
  }

  return (
    <LensShell lensId="fitness" asMain={false}>
    <div className={platformSkin}>

      <DepthBadge lensId="fitness" size="sm" className="ml-2" />
    <NorthStarFrame
      lensId="fitness"
      crumb="Fitness"
      subtitle="Log your training, or run your coaching clients."
      actions={(
        <>
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} />
          {runAction.isPending && <span className="text-xs text-red-400 animate-pulse">Running...</span>}
          <button onClick={() => { setSurface('coaching'); setActiveTab('Activity'); }}
            className={cn(ds.btnSecondary, 'inline-flex items-center gap-2', surface === 'coaching' && activeTab === 'Activity' && 'bg-orange-500/20 border-orange-500/40 text-orange-400')}>
            <Flame className="w-4 h-4" /> Daily Tracker
          </button>
          <button onClick={() => setShowBodyComp(true)} className={cn(ds.btnSecondary, 'inline-flex items-center gap-2')}>
            <Calculator className="w-4 h-4" /> Body Comp Tools
          </button>
        </>
      )}
      tabs={[
        { id: 'Training', label: 'Training', icon: Dumbbell, hint: 'Strava-style personal training log' },
        // Every MODE_TAB stays in the bar — including Feed: the tab hosts
        // the lens-native wger panel alongside the (self-gating) Reddit
        // panel, so omitting it for the Reddit flag hid the whole tab (F14 fix).
        ...MODE_TABS.map((t) => ({ id: t.id, label: t.id === 'HRZones' ? 'HR zones' : t.id === 'AIPlan' ? 'AI plan' : t.id, icon: t.icon })),
      ]}
      activeTab={surface === 'training' ? 'Training' : activeTab}
      onTab={(id) => {
        if (id === 'Training') { setSurface('training'); return; }
        setSurface('coaching');
        setActiveTab(id as ModeTab);
        setFilterStatus('all');
        setSelectedClient(null);
      }}
      tabsLabel="Fitness views"
      cta={{ label: 'New record', icon: Plus, onClick: () => { setSurface('coaching'); openNewEditor(); }, title: 'Create a client, program, workout, class, team or athlete record' }}
    >
    <div className="space-y-4">
      {surface === 'training' && <FitnessStravaSection />}

      {surface === 'coaching' && (
      <>
      {/* FIX-fitness-012: the CRM stat grid + Quick Actions are the
          coaching-business dashboard — they belong on the CRM tabs
          only. They used to render identically on every coach view
          (Log, HRZones, Recovery, AIPlan, Finish…), so the header
          said the same thing no matter which view was open. On the
          training tabs the header is now the view's own data
          (CoachViewHeader below); on the CRM tabs it stays as it was. */}
      {!TRAINING_TABS.has(activeTab) && (
      <>
      {/* ========== Enhanced Dashboard ========== */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* F13: "100% retention" at exactly one client was a longitudinal
            label on a count of one — under 10 clients the sub-line gives
            the count form; the percentage returns when it means something. */}
        <StatCard icon={Users} label="Active Clients" value={stats.activeClients} sub={stats.totalClients >= 10 ? `${stats.retentionRate}% retention` : `${stats.activeClients} of ${stats.totalClients} clients active`} color="red-400" />
        {/* Was "Sessions / Week": the figure counts active Workout
            records — it is not a weekly session count (real sessions
            live in the Log view). Labelled for what it counts. */}
        <StatCard icon={Activity} label="Active Workouts" value={stats.sessionsThisWeek} color="red-500" />
        <StatCard icon={DollarSign} label="Class Revenue" value={`$${stats.monthlyRevenue}`} color="neon-cyan" />
        <StatCard icon={ListChecks} label="Programs" value={stats.programs} color="red-300" />
        <StatCard icon={CalendarDays} label="Active Classes" value={stats.weeklyClasses} color="amber-400" />
        <StatCard icon={Medal} label="Prospects" value={stats.prospects} color="red-400" />
      </div>

      {/* ========== Domain Actions ========== */}
      <div className={ds.panel}>
        <h3 className={cn(ds.heading3, 'mb-3')}>Quick Actions</h3>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => handleAction('progressionCalc')} className={cn(ds.btnSmall, 'bg-red-400/20 text-red-400 border border-red-400/30')}>
            <TrendingUp className="w-3.5 h-3.5" /> Calculate Progression
          </button>
          <button onClick={() => handleAction('generate-program')} className={cn(ds.btnSmall, 'bg-red-500/20 text-red-500 border border-red-500/30')}>
            <Brain className="w-3.5 h-3.5" /> Generate Program
          </button>
          <button onClick={() => handleAction('bodyCompReport')} className={cn(ds.btnSmall, 'bg-red-300/20 text-red-300 border border-red-300/30')}>
            <FileText className="w-3.5 h-3.5" /> Body Comp Report
          </button>
          <button onClick={() => handleAction('attendanceReport')} className={cn(ds.btnSmall, 'bg-neon-cyan/20 text-neon-cyan border border-neon-cyan/30')}>
            <ClipboardList className="w-3.5 h-3.5" /> Attendance Report
          </button>
        </div>
      </div>
      </>
      )}
      {TRAINING_TABS.has(activeTab) && (
        <CoachViewHeader activeTab={activeTab} programCount={stats.programs} workoutCount={stats.workouts} />
      )}

      {/* ========== Parity-sprint surfaces ========== */}
      {activeTab === 'Log' && <div className="p-4"><WorkoutLogger /></div>}
      {activeTab === 'HRZones' && <div className="p-4"><HeartRateZones /></div>}
      {activeTab === 'Recovery' && <div className="p-4"><SleepRecovery /></div>}
      {activeTab === 'Body' && <div className="p-4 space-y-4"><BodyLog /><WellnessSection tabs={['habits', 'goals']} title="Habits and goals" /></div>}
      {activeTab === 'Activity' && <div className="p-4"><ActivityRings /></div>}
      {activeTab === 'AIPlan' && <div className="p-4"><WorkoutPlanner onSavePlan={savePlanAsProgram} /></div>}
      {activeTab === 'Finish' && <div className="p-4"><WorkoutFinishPanel /></div>}
      {activeTab === 'Routes' && <RoutesPanel className="mt-2" />}
      {activeTab === 'Feed' && (
        <div className="p-4 space-y-4">
          <CommunityRedditSlot>
            <FitnessFeed />
          </CommunityRedditSlot>
          {/* The wger exercise feed is the lens's own surface, not Reddit
              community content — it must NOT ride inside the Reddit slot
              (which renders null while the community flag is off) or the
              Feed tab itself disappears from the tab bar. F14 fix. */}
          <WgerFeedPanel />
        </div>
      )}

      {/* ========== Client Progress Dashboard ========== */}
      {activeTab === 'Clients' && selectedClient && (() => {
        const cd = selectedClient.data as unknown as FitnessArtifact;
        return (
          <section className={ds.panel}>
            <div className={cn(ds.sectionHeader, 'mb-4')}>
              <div className="flex items-center gap-3">
                <User className="w-5 h-5 text-red-400" />
                <h2 className={ds.heading2}>{selectedClient.title} - Progress Dashboard</h2>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={saveClientProgress} className={cn(ds.btnSmall, 'bg-red-400/20 text-red-400 border border-red-400/30')}>
                  Save Progress
                </button>
                <button onClick={() => setSelectedClient(null)} className={ds.btnGhost} aria-label="Close"><X className="w-4 h-4" /></button>
              </div>
            </div>

            {/* Compliance & overview */}
            <div className={ds.grid4}>
              <div className={ds.panel}>
                <p className={ds.textMuted}>Compliance Rate</p>
                <p className="text-2xl font-bold text-red-400">{cd.complianceRate || 0}%</p>
                <ProgressBar value={cd.complianceRate || 0} max={100} color="red-400" />
              </div>
              <div className={ds.panel}>
                <p className={ds.textMuted}>Personal Records</p>
                <p className="text-2xl font-bold text-amber-400">{clientPRs.length}</p>
              </div>
              <div className={ds.panel}>
                <p className={ds.textMuted}>Progress Photos</p>
                <p className="text-2xl font-bold text-red-500">{clientPhotos.length}</p>
              </div>
              <div className={ds.panel}>
                <p className={ds.textMuted}>Active Goals</p>
                <p className="text-2xl font-bold text-red-300">{clientGoals.length}</p>
              </div>
            </div>

            {/* Goal progress bars */}
            {clientGoals.length > 0 && (
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className={ds.heading3}>Goals</h3>
                  <button onClick={addClientGoal} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add Goal</button>
                </div>
                {clientGoals.map((g, i) => (
                  <div key={i} className={ds.panel}>
                    <div className="flex items-center justify-between mb-1">
                      <input id="fitness-goal-name" name="goal-name" aria-label="Goal name" value={g.label} onChange={e => { const ng = [...clientGoals]; ng[i] = { ...g, label: e.target.value }; setClientGoals(ng); }} className={cn(ds.input, 'bg-transparent border-none p-0 text-sm font-medium')} placeholder="Goal name" />
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-400">{g.current}/{g.target}</span>
                        <button onClick={() => setClientGoals(prev => prev.filter((_, idx) => idx !== i))} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3 h-3 text-red-400" /></button>
                      </div>
                    </div>
                    <ProgressBar value={g.current} max={g.target} color="neon-cyan" />
                    <div className="flex gap-2 mt-1">
                      <input id="fitness-current" name="current" aria-label="Current" type="number" value={g.current} onChange={e => { const ng = [...clientGoals]; ng[i] = { ...g, current: parseFloat(e.target.value) || 0 }; setClientGoals(ng); }} className={cn(ds.input, 'w-20 text-xs')} placeholder="Current" />
                      <input id="fitness-target" name="target" aria-label="Target" type="number" value={g.target} onChange={e => { const ng = [...clientGoals]; ng[i] = { ...g, target: parseFloat(e.target.value) || 100 }; setClientGoals(ng); }} className={cn(ds.input, 'w-20 text-xs')} placeholder="Target" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {clientGoals.length === 0 && (
              <div className="mt-4">
                <button onClick={addClientGoal} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add Goal</button>
              </div>
            )}

            {/* Body Metrics */}
            <div className="mt-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className={ds.heading3}>Body Metrics</h3>
                <button onClick={addClientMetric} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add Entry</button>
              </div>
              {clientMetrics.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-gray-400 border-b border-lattice-border">
                        <th className="text-left py-2 px-2">Date</th>
                        <th className="text-right py-2 px-2">Weight</th>
                        <th className="text-right py-2 px-2">BF%</th>
                        <th className="text-right py-2 px-2">Chest</th>
                        <th className="text-right py-2 px-2">Waist</th>
                        <th className="text-right py-2 px-2">Hips</th>
                        <th className="text-right py-2 px-2">Arms</th>
                        <th className="text-right py-2 px-2">Thighs</th>
                        <th className="py-2 px-2">Trend</th>
                        <th className="py-2 px-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {clientMetrics.map((m, i) => {
                        const prev = i > 0 ? clientMetrics[i - 1] : null;
                        const weightTrend = prev ? m.weight - prev.weight : 0;
                        return (
                          <tr key={i} className="border-b border-lattice-border/50 hover:bg-lattice-elevated/50">
                            <td className="py-2 px-2">
                              <input id="fitness-date" name="date" type="date" value={m.date} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, date: e.target.value }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-32')} />
                            </td>
                            <td className="py-2 px-2"><input id="fitness-field" name="field" type="number" value={m.weight || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, weight: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-2" name="field-2" type="number" value={m.bodyFat || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, bodyFat: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-3" name="field-3" type="number" value={m.chest || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, chest: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-4" name="field-4" type="number" value={m.waist || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, waist: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-5" name="field-5" type="number" value={m.hips || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, hips: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-6" name="field-6" type="number" value={m.arms || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, arms: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2"><input id="fitness-field-7" name="field-7" type="number" value={m.thighs || ''} onChange={e => { const nm = [...clientMetrics]; nm[i] = { ...m, thighs: parseFloat(e.target.value) || 0 }; setClientMetrics(nm); }} className={cn(ds.input, 'text-xs w-16 text-right')} /></td>
                            <td className="py-2 px-2">
                              {weightTrend < 0 ? <ArrowDownRight className="w-4 h-4 text-red-400" /> : weightTrend > 0 ? <ArrowUpRight className="w-4 h-4 text-red-400" /> : <Minus className="w-4 h-4 text-gray-400" />}
                            </td>
                            <td className="py-2 px-2">
                              <button onClick={() => setClientMetrics(prev => prev.filter((_, idx) => idx !== i))} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3 h-3 text-red-400" /></button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={cn(ds.textMuted, 'text-center py-4')}>No body metrics recorded yet.</p>
              )}

              {/* Strength Progression Text Chart */}
              {clientMetrics.length >= 2 && (
                <div className="mt-3 p-3 bg-lattice-elevated rounded-lg">
                  <h4 className="text-sm font-medium mb-2">Weight Trend</h4>
                  <div className="flex items-end gap-1 h-16">
                    {clientMetrics.map((m, i) => {
                      const maxW = Math.max(...clientMetrics.map(x => x.weight || 1));
                      const minW = Math.min(...clientMetrics.filter(x => x.weight > 0).map(x => x.weight));
                      const range = maxW - minW || 1;
                      const pct = ((m.weight - minW) / range) * 100;
                      return (
                        <div key={i} className="flex-1 flex flex-col items-center justify-end">
                          <div className="w-full bg-neon-cyan/60 rounded-t" style={{ height: `${Math.max(10, pct)}%` }} title={`${m.weight}kg`} />
                          <span className="text-[9px] text-gray-400 mt-0.5">{m.date.slice(5)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Personal Records */}
            <div className="mt-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className={ds.heading3}>Personal Records</h3>
                <button onClick={addClientPR} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add PR</button>
              </div>
              {clientPRs.length > 0 ? (
                <div className={ds.grid3}>
                  {clientPRs.map((pr, i) => (
                    <div key={i} className={cn(ds.panel, 'flex items-center gap-3')}>
                      <Award className="w-5 h-5 text-amber-400 shrink-0" />
                      <div className="flex-1 space-y-1">
                        <input id="fitness-exercise" name="exercise" aria-label="Exercise" value={pr.exercise} onChange={e => { const np = [...clientPRs]; np[i] = { ...pr, exercise: e.target.value }; setClientPRs(np); }} className={cn(ds.input, 'text-xs')} placeholder="Exercise" />
                        <div className="flex gap-1">
                          <input id="fitness-lbs" name="lbs" aria-label="lbs" type="number" value={pr.weight || ''} onChange={e => { const np = [...clientPRs]; np[i] = { ...pr, weight: parseFloat(e.target.value) || 0 }; setClientPRs(np); }} className={cn(ds.input, 'text-xs w-16')} placeholder="lbs" />
                          <input id="fitness-reps" name="reps" aria-label="reps" type="number" value={pr.reps || ''} onChange={e => { const np = [...clientPRs]; np[i] = { ...pr, reps: parseInt(e.target.value) || 1 }; setClientPRs(np); }} className={cn(ds.input, 'text-xs w-12')} placeholder="reps" />
                          <input id="fitness-date-2" name="date-2" type="date" value={pr.date} onChange={e => { const np = [...clientPRs]; np[i] = { ...pr, date: e.target.value }; setClientPRs(np); }} className={cn(ds.input, 'text-xs w-28')} />
                        </div>
                      </div>
                      <button onClick={() => setClientPRs(prev => prev.filter((_, idx) => idx !== i))} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={cn(ds.textMuted, 'text-center py-4')}>No personal records logged.</p>
              )}
              {/* Strength Progression Bar Chart */}
              {clientPRs.length >= 2 && (() => {
                // Group PRs by exercise and show max weight
                const exerciseMap = new Map<string, { weight: number; date: string }[]>();
                clientPRs.forEach(pr => {
                  if (!pr.exercise) return;
                  const existing = exerciseMap.get(pr.exercise) || [];
                  existing.push({ weight: pr.weight, date: pr.date });
                  exerciseMap.set(pr.exercise, existing);
                });
                const exercises = Array.from(exerciseMap.entries()).filter(([, vals]) => vals.some(v => v.weight > 0));
                if (exercises.length === 0) return null;
                const maxWeight = Math.max(...exercises.map(([, vals]) => Math.max(...vals.map(v => v.weight))));
                return (
                  <div className="mt-3 p-3 bg-lattice-elevated rounded-lg">
                    <h4 className="text-sm font-medium mb-3">Strength Records (Best Weight)</h4>
                    <div className="space-y-2">
                      {exercises.map(([name, vals]) => {
                        const best = Math.max(...vals.map(v => v.weight));
                        const pct = maxWeight > 0 ? (best / maxWeight) * 100 : 0;
                        return (
                          <div key={name} className="flex items-center gap-2">
                            <span className="text-xs text-gray-400 w-24 truncate">{name}</span>
                            <div className="flex-1 bg-lattice-surface rounded-full h-4 overflow-hidden">
                              <div className="h-full bg-amber-400/60 rounded-full flex items-center justify-end pr-1 transition-all duration-500" style={{ width: `${Math.max(10, pct)}%` }}>
                                <span className="text-[10px] font-bold text-white">{best}lbs</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Progress Photos */}
            <div className="mt-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className={ds.heading3}>Progress Photos</h3>
                <button onClick={addClientPhoto} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add Entry</button>
              </div>
              {clientPhotos.length > 0 ? (
                <div className="flex flex-wrap gap-3">
                  {clientPhotos.map((p, i) => (
                    <div key={i} className={cn(ds.panel, 'w-36 text-center')}>
                      <Eye className="w-8 h-8 text-gray-600 mx-auto mb-1" />
                      <input id="fitness-date-3" name="date-3" type="date" value={p.date} onChange={e => { const np = [...clientPhotos]; np[i] = { ...p, date: e.target.value }; setClientPhotos(np); }} className={cn(ds.input, 'text-xs')} />
                      <input id="fitness-label" name="label" aria-label="Label" value={p.label} onChange={e => { const np = [...clientPhotos]; np[i] = { ...p, label: e.target.value }; setClientPhotos(np); }} className={cn(ds.input, 'text-xs mt-1')} placeholder="Label" />
                    </div>
                  ))}
                </div>
              ) : (
                <p className={cn(ds.textMuted, 'text-center py-4')}>No progress photos recorded.</p>
              )}
            </div>
          </section>
        );
      })()}

      {/* ========== Artifact Library ========== */}
      <section className={ds.panel}>
        <div className={cn(ds.sectionHeader, 'mb-4')}>
          <h2 className={ds.heading2}>{activeTab}</h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input id="fitness-search" name="search" aria-label="Search..." ref={searchInputRef}
              type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search..." className={cn(ds.input, 'pl-9 w-56')} />
            </div>
            <select id="fitness-filterstatus" name="filterstatus" value={filterStatus} onChange={e => setFilterStatus(e.target.value as Status | 'all')} className={cn(ds.select, 'w-40')}>
              <option value="all">All statuses</option>
              {ALL_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            {/* F14: Export JSON from the shell was silent. The lens
                mounts its own export over the records it actually
                holds — a real .dtu download, or an honest refusal
                when there is nothing to export. */}
            <DTUExportButton
              domain="fitness"
              data={null}
              title="Fitness records export"
              tags={['fitness', 'export']}
              prepare={async () => (items.length === 0 ? {} : {
                source: 'fitness-records',
                exportedAt: new Date().toISOString(),
                items: items.map(i => ({ id: i.id, title: i.title, createdAt: i.createdAt, data: i.data })),
              })}
            />
          </div>
        </div>

        {isLoading ? (
          <p className={cn(ds.textMuted, 'text-center py-12')}>Loading...</p>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12">
            <Dumbbell className="w-10 h-10 text-gray-600 mx-auto mb-3" />
            <p className={ds.textMuted}>No {activeTab === 'HRZones' ? 'HR zones' : activeTab === 'AIPlan' ? 'AI plans' : activeTab === 'Finish' ? 'finished workouts' : activeTab.toLowerCase()} found. Create one to get started.</p>
          </div>
        ) : (
          <div className={ds.grid3}>
            {filtered.map(item => {
              const d = item.data as unknown as FitnessArtifact;
              return (
                <div key={item.id} className={ds.panelHover} onClick={() => {
                  if (activeTab === 'Clients') openClientDashboard(item);
                  else openEditEditor(item);
                }} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
                  <div className="flex items-start justify-between mb-2">
                    <h3 className={cn(ds.heading3, 'text-base truncate flex-1')}>{item.title}</h3>
                    <span className={ds.badge(STATUS_COLORS[d.status])}>{d.status}</span>
                  </div>
                  <p className={cn(ds.textMuted, 'line-clamp-2 mb-3')}>{d.description}</p>

                  {/* Workout-specific summary */}
                  {d.artifactType === 'Workout' && d.exercises && d.exercises.length > 0 && (
                    <div className="flex gap-2 mb-2 flex-wrap">
                      <span className={ds.badge('red-500')}>{d.exercises.length} exercises</span>
                      <span className={ds.badge('neon-cyan')}>Vol: {calcTotalVolume(d.exercises).toLocaleString()}</span>
                      <span className={ds.badge('amber-400')}>{Math.round(calcEstimatedDuration(d.exercises))} min</span>
                    </div>
                  )}

                  {/* Program-specific summary */}
                  {d.artifactType === 'Program' && d.trainingBlocks && d.trainingBlocks.length > 0 && (
                    <div className="flex gap-2 mb-2 flex-wrap">
                      <span className={ds.badge('red-300')}>{d.trainingBlocks.length} blocks</span>
                      <span className={ds.badge('red-400')}>{d.trainingBlocks.reduce((s, b) => s + b.weeks, 0)} weeks</span>
                    </div>
                  )}

                  {/* Class revenue */}
                  {d.artifactType === 'Class' && d.classSlots && d.classSlots.length > 0 && (
                    <div className="flex gap-2 mb-2 flex-wrap">
                      <span className={ds.badge('neon-cyan')}>{d.classSlots.length} slots</span>
                      <span className={ds.badge('red-400')}>${d.classSlots.reduce((s, sl) => s + sl.enrolled * sl.pricePerHead, 0)}/wk</span>
                    </div>
                  )}

                  {/* Recruiting stage */}
                  {d.artifactType === 'Athlete' && d.recruitStage && (
                    <div className="mb-2">
                      <span className={ds.badge(RECRUIT_STAGE_COLORS[d.recruitStage])}>{d.recruitStage}</span>
                    </div>
                  )}

                  {/* Team roster count */}
                  {d.artifactType === 'Team' && d.roster && d.roster.length > 0 && (
                    <div className="flex gap-2 mb-2 flex-wrap">
                      <span className={ds.badge('red-400')}>{d.roster.length} athletes</span>
                      <span className={ds.badge('red-500')}>{d.roster.filter(r => r.status === 'active').length} active</span>
                    </div>
                  )}

                  <div className="flex items-center gap-3 text-xs text-gray-400 flex-wrap">
                    {d.coach && <span className="flex items-center gap-1"><User className="w-3 h-3" /> {d.coach}</span>}
                    {d.category && <span className="flex items-center gap-1"><Target className="w-3 h-3" /> {d.category}</span>}
                    {d.duration != null && <span className="flex items-center gap-1"><Timer className="w-3 h-3" /> {d.duration} min</span>}
                    {d.intensity && (
                      <span className={ds.badge(intensityColor(d.intensity))}>
                        <Zap className="w-3 h-3" /> {d.intensity}
                      </span>
                    )}
                    {d.schedule && <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {d.schedule}</span>}
                    {/* F14: records carried no date anywhere — the artifact
                        row has carried createdAt all along; render it. */}
                    {item.createdAt && <span className="flex items-center gap-1"><CalendarDays className="w-3 h-3" /> {new Date(item.createdAt).toLocaleDateString()}</span>}
                  </div>
                  {d.goal && (
                    <div className="mt-2">
                      <span className="text-xs text-neon-cyan flex items-center gap-1">
                        <Target className="w-3 h-3" /> {d.goal}
                      </span>
                    </div>
                  )}
                  <div className="mt-2 pt-2 border-t border-lattice-border flex items-center gap-2">
                    <button className={cn(ds.btnGhost, ds.btnSmall)} onClick={e => { e.stopPropagation(); openEditEditor(item); }}>
                      <Eye className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button className={cn(ds.btnDanger, ds.btnSmall)} onClick={e => {
                      e.stopPropagation();
                      // F14 two-step confirm: first click arms, second deletes.
                      if (confirmDeleteId === item.id) { setConfirmDeleteId(null); void remove(item.id); }
                      else setConfirmDeleteId(item.id);
                    }}>
                      <Trash2 className="w-3.5 h-3.5" /> {confirmDeleteId === item.id ? 'Confirm delete?' : 'Delete'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ========== Action Result ========== */}
      {actionResult && (
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-2">
            <h3 className={ds.heading3}>Action Result</h3>
            <button onClick={() => setActionResult(null)} className={ds.btnGhost} aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
          <div className="space-y-3">
            {/* A refusal (or an action with only a message) used to render an empty panel. */}
            {typeof actionResult.message === 'string' && actionResult.attendanceRate === undefined && (
              <p role="status" className="text-sm text-gray-300">{actionResult.message}</p>
            )}
            {/* progressionCalc */}
            {actionResult.recommendations !== undefined && Array.isArray(actionResult.recommendations) && (
              <div className="space-y-2">
                {(actionResult.recommendations as {exercise:string;currentWeight:number;recommendedWeight:number;currentRPE:number;recommendation:string}[]).map((r, i) => (
                  <div key={i} className="p-2 bg-lattice-surface rounded flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-white">{r.exercise}</p>
                      <p className="text-[10px] text-gray-400">RPE {r.currentRPE} &rarr; {r.recommendation.replace(/_/g, ' ')}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-400 line-through">{r.currentWeight}kg</p>
                      <p className="text-sm font-bold text-neon-cyan">{r.recommendedWeight}kg</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {/* classUtilization */}
            {actionResult.utilization !== undefined && actionResult.className !== undefined && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-gray-400">{String(actionResult.className)}</span>
                  <span className="text-sm font-bold text-neon-cyan">{String(actionResult.utilization)}% Full</span>
                </div>
                <div className="h-2 bg-white/5 rounded-full overflow-hidden">
                  <div className="h-full bg-neon-cyan rounded-full" style={{ width: `${Math.min(100, Number(actionResult.utilization))}%` }} />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.enrolled)}</p>
                    <p className="text-[10px] text-gray-400">Enrolled</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.capacity)}</p>
                    <p className="text-[10px] text-gray-400">Capacity</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.sessions)}</p>
                    <p className="text-[10px] text-gray-400">Sessions</p>
                  </div>
                </div>
              </div>
            )}
            {/* periodization */}
            {actionResult.phases !== undefined && Array.isArray(actionResult.phases) && (
              <div className="space-y-2">
                <p className="text-xs text-gray-400">{String(actionResult.goal)} &bull; {String(actionResult.totalWeeks)} weeks</p>
                {(actionResult.phases as {name:string;weeks:number;sets:string;reps:string;intensity:string}[]).map((p, i) => (
                  <div key={i} className="p-2 bg-lattice-surface rounded flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-neon-cyan">{p.name}</p>
                      <p className="text-[10px] text-gray-400">{p.sets} sets &times; {p.reps} reps @ {p.intensity}</p>
                    </div>
                    <span className="text-xs text-gray-400">{p.weeks}w</span>
                  </div>
                ))}
              </div>
            )}
            {/* recruitProfile */}
            {actionResult.profile !== undefined && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String((actionResult.profile as {sport:string}).sport)}</p>
                    <p className="text-[10px] text-gray-400">Sport</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String((actionResult.profile as {recruitingStatus:string}).recruitingStatus)}</p>
                    <p className="text-[10px] text-gray-400">Status</p>
                  </div>
                </div>
              </div>
            )}
            {/* bodyCompReport */}
            {actionResult.bmi !== undefined && actionResult.bmiCategory !== undefined && (() => {
              const r = actionResult as {
                name?: string; bmi: number; bmiCategory: string; bodyFatPct: number | null;
                fatMass: { kg: number; lbs: number } | null; leanMass: { kg: number; lbs: number } | null;
              };
              return (
                <div className="space-y-2">
                  {r.name && <p className="text-xs text-gray-400">{r.name}</p>}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.bmi}</p>
                      <p className="text-[10px] text-gray-400 capitalize">BMI &middot; {r.bmiCategory}</p>
                    </div>
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.bodyFatPct != null ? `${r.bodyFatPct}%` : '—'}</p>
                      <p className="text-[10px] text-gray-400">Body fat (Navy)</p>
                    </div>
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.leanMass ? `${r.leanMass.kg}kg` : '—'}</p>
                      <p className="text-[10px] text-gray-400">Lean mass</p>
                    </div>
                  </div>
                  {r.bodyFatPct == null && (
                    <p className="text-[10px] text-gray-400">Add waist + neck (+ hip for female) measurements to estimate body fat.</p>
                  )}
                </div>
              );
            })()}
            {/* attendanceReport */}
            {actionResult.attendanceRate !== undefined && (() => {
              const r = actionResult as {
                className?: string; totalSessions: number; attended: number; missed: number;
                attendanceRate: number; currentStreak: number; longestStreak: number; message?: string;
              };
              return r.totalSessions === 0 ? (
                <p className={cn(ds.textMuted, 'text-center py-2')}>{r.message || 'No attendance data.'}</p>
              ) : (
                <div className="space-y-2">
                  {r.className && <p className="text-xs text-gray-400">{r.className}</p>}
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-gray-400">{r.attended}/{r.totalSessions} sessions attended</span>
                    <span className="text-sm font-bold text-neon-cyan">{r.attendanceRate}%</span>
                  </div>
                  <div className="h-2 bg-white/5 rounded-full overflow-hidden">
                    <div className="h-full bg-neon-cyan rounded-full" style={{ width: `${Math.min(100, r.attendanceRate)}%` }} />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.missed}</p>
                      <p className="text-[10px] text-gray-400">Missed</p>
                    </div>
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.currentStreak}</p>
                      <p className="text-[10px] text-gray-400">Current streak</p>
                    </div>
                    <div className="p-2 bg-lattice-surface rounded text-center">
                      <p className="text-sm font-bold text-neon-cyan">{r.longestStreak}</p>
                      <p className="text-[10px] text-gray-400">Longest streak</p>
                    </div>
                  </div>
                </div>
              );
            })()}
            {/* generate-program / workout-plan-generate */}
            {actionResult.plan !== undefined && (() => {
              const p = actionResult.plan as {
                goal: string; weeks: number; daysPerWeek: number; composedBy?: string;
                template: { day: string; focus: string; duration: number; exercises: { name: string; sets: number; reps: string; restSec: number }[] }[];
                progression: string; nutrition: string;
              };
              return (
                <div className="space-y-2">
                  <p className="text-xs text-gray-400">
                    {p.goal.replace(/_/g, ' ')} &bull; {p.weeks}w &times; {p.daysPerWeek}d/wk
                    {p.composedBy && <span className="ml-1 text-[10px] text-gray-500">({p.composedBy})</span>}
                  </p>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto">
                    {p.template.map((d, i) => (
                      <div key={i} className="p-2 bg-lattice-surface rounded">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-semibold text-neon-cyan">{d.day} &middot; {d.focus}</span>
                          <span className="text-[10px] text-gray-400">{d.duration} min</span>
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-gray-400">
                          {d.exercises.map((ex, j) => <span key={j}>{ex.name} {ex.sets}&times;{ex.reps}</span>)}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px] text-gray-400">
                    <p><span className="text-gray-300 font-medium">Progression:</span> {p.progression}</p>
                    <p><span className="text-gray-300 font-medium">Nutrition:</span> {p.nutrition}</p>
                  </div>
                  {/* F9 keep path — this generated program evaporated
                      with the panel, exactly like the AI planner's.
                      Save it as a Program record. */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={async () => {
                        const t = await savePlanAsProgram(p);
                        setPlanSaveNote(t ? `Saved as the program “${t}” — find it under Programs.` : 'Save failed.');
                      }}
                      disabled={!!planSaveNote}
                      className={cn(ds.btnSmall, 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30 disabled:opacity-50')}
                    >
                      {planSaveNote ? 'Saved' : 'Save as program'}
                    </button>
                    {planSaveNote && <span role="status" className="text-[11px] text-emerald-300">{planSaveNote}</span>}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      </>
      )}

      {/* AI Actions */}
      {/* Health & Fitness Wire — CDC Physical Activity + MMWR live feed */}
      <LiveFeed
        articles={(realtimeData as { articles?: Array<Record<string, unknown>> } | null)?.articles as React.ComponentProps<typeof LiveFeed>['articles']}
        domain="fitness"
        isLive={isLive}
        lastUpdated={lastUpdated}
        limit={10}
      />
      <RealtimeDataPanel domain="fitness" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
      <p className="border-t border-white/5 pt-3 text-center text-[11px] text-zinc-500">
        Not medical advice. Consult a physician before starting any exercise program. This tool is for fitness tracking and programming, not clinical guidance.
      </p>

      {/* ========== Body Composition Calculator Modal ========== */}
      {showBodyComp && (
        <>
          <div className={ds.modalBackdrop} onClick={() => setShowBodyComp(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-4xl')}>
              <div className="flex items-center justify-between p-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>Body Composition & Strength Tools</h2>
                <button onClick={() => setShowBodyComp(false)} className={ds.btnGhost} aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <div className="p-4 space-y-6 max-h-[75vh] overflow-y-auto">

                {/* Basic info inputs */}
                <div>
                  <h3 className={cn(ds.heading3, 'mb-3')}>Basic Information</h3>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <div>
                      <label className={ds.label}>Weight (kg)</label>
                      <input id="fitness-80" name="80" aria-label="80" type="number" value={bcWeight} onChange={e => setBcWeight(e.target.value)} className={ds.input} placeholder="80" />
                    </div>
                    <div>
                      <label className={ds.label}>Height (cm)</label>
                      <input id="fitness-180" name="180" aria-label="180" type="number" value={bcHeight} onChange={e => setBcHeight(e.target.value)} className={ds.input} placeholder="180" />
                    </div>
                    <div>
                      <label className={ds.label}>Age</label>
                      <input id="fitness-30" name="30" aria-label="30" type="number" value={bcAge} onChange={e => setBcAge(e.target.value)} className={ds.input} placeholder="30" />
                    </div>
                    <div>
                      <label className={ds.label}>Sex</label>
                      <select id="fitness-field-8" name="field-8" value={bcIsMale ? 'male' : 'female'} onChange={e => setBcIsMale(e.target.value === 'male')} className={ds.select}>
                        <option value="male">Male</option>
                        <option value="female">Female</option>
                      </select>
                    </div>
                    <div>
                      <label className={ds.label}>Activity</label>
                      <select id="fitness-bcactivity" name="bcactivity" value={bcActivity} onChange={e => setBcActivity(e.target.value)} className={ds.select}>
                        <option value="1.2">Sedentary</option>
                        <option value="1.375">Light</option>
                        <option value="1.55">Moderate</option>
                        <option value="1.725">Active</option>
                        <option value="1.9">Very Active</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* BMI */}
                <div className={ds.panel}>
                  <h3 className={cn(ds.heading3, 'mb-2')}>BMI Calculator</h3>
                  {bmi !== null ? (
                    <div className="flex items-center gap-4">
                      <p className="text-3xl font-bold text-neon-cyan">{bmi.toFixed(1)}</p>
                      <div>
                        <p className="text-sm font-medium">
                          {bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Normal' : bmi < 30 ? 'Overweight' : 'Obese'}
                        </p>
                        <p className={ds.textMuted}>Based on {bcWeight}kg, {bcHeight}cm</p>
                      </div>
                    </div>
                  ) : (
                    <p className={ds.textMuted}>Enter weight and height above</p>
                  )}
                </div>

                {/* Body Fat % estimation */}
                <div className={ds.panel}>
                  <h3 className={cn(ds.heading3, 'mb-2')}>Body Fat % (Navy Method)</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
                    <div>
                      <label className={ds.label}>Waist (cm)</label>
                      <input id="fitness-85" name="85" aria-label="85" type="number" value={bcWaist} onChange={e => setBcWaist(e.target.value)} className={ds.input} placeholder="85" />
                    </div>
                    <div>
                      <label className={ds.label}>Neck (cm)</label>
                      <input id="fitness-38" name="38" aria-label="38" type="number" value={bcNeck} onChange={e => setBcNeck(e.target.value)} className={ds.input} placeholder="38" />
                    </div>
                    {!bcIsMale && (
                      <div>
                        <label className={ds.label}>Hip (cm)</label>
                        <input id="fitness-95" name="95" aria-label="95" type="number" value={bcHip} onChange={e => setBcHip(e.target.value)} className={ds.input} placeholder="95" />
                      </div>
                    )}
                  </div>
                  {bodyFatEst !== null ? (
                    <div className="flex items-center gap-4">
                      <p className="text-3xl font-bold text-red-400">{bodyFatEst.toFixed(1)}%</p>
                      <p className={ds.textMuted}>Estimated body fat percentage</p>
                    </div>
                  ) : (
                    <p className={ds.textMuted}>Enter waist, neck{!bcIsMale ? ', hip' : ''} measurements</p>
                  )}
                </div>

                {/* TDEE + Macros */}
                <div className={ds.panel}>
                  <h3 className={cn(ds.heading3, 'mb-2')}>TDEE & Macro Calculator</h3>
                  <p className={cn(ds.textMuted, 'mb-3')}>Mifflin-St Jeor — TDEE = BMR × activity factor. The 1RM panel below names its formulas (Epley / Brzycki); this one now names its own and shows the BMR it is built on.</p>
                  <div className="mb-3">
                    <label className={ds.label}>Goal</label>
                    <select id="fitness-bcgoal" name="bcgoal" value={bcGoal} onChange={e => setBcGoal(e.target.value as 'cut' | 'maintain' | 'bulk')} className={cn(ds.select, 'w-40')}>
                      <option value="cut">Cut (-500 cal)</option>
                      <option value="maintain">Maintain</option>
                      <option value="bulk">Bulk (+300 cal)</option>
                    </select>
                  </div>
                  {tdee !== null && macros !== null ? (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>TDEE</p>
                        <p className="text-xl font-bold text-red-500">{tdee}</p>
                        <p className="text-xs text-gray-400">cal/day</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>BMR (Mifflin-St Jeor)</p>
                        <p className="text-xl font-bold text-red-500">{bmr}</p>
                        <p className="text-xs text-gray-400">cal/day at rest</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Target</p>
                        <p className="text-xl font-bold text-red-400">{macros.calories}</p>
                        <p className="text-xs text-gray-400">cal/day</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Protein</p>
                        <p className="text-xl font-bold text-red-400">{macros.protein}g</p>
                        <p className="text-xs text-gray-400">{macros.protein * 4} cal</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Carbs</p>
                        <p className="text-xl font-bold text-amber-400">{macros.carbs}g</p>
                        <p className="text-xs text-gray-400">{macros.carbs * 4} cal</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Fat</p>
                        <p className="text-xl font-bold text-red-300">{macros.fat}g</p>
                        <p className="text-xs text-gray-400">{macros.fat * 9} cal</p>
                      </div>
                    </div>
                  ) : (
                    <p className={ds.textMuted}>Enter weight, height, and age above</p>
                  )}
                </div>

                {/* 1RM Calculator */}
                <div className={ds.panel}>
                  <h3 className={cn(ds.heading3, 'mb-2')}>1RM Calculator</h3>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className={ds.label}>Weight Lifted</label>
                      <input id="fitness-100" name="100" aria-label="100" type="number" value={bc1rmWeight} onChange={e => setBc1rmWeight(e.target.value)} className={ds.input} placeholder="100" />
                    </div>
                    <div>
                      <label className={ds.label}>Reps Completed</label>
                      <input id="fitness-5" name="5" aria-label="5" type="number" value={bc1rmReps} onChange={e => setBc1rmReps(e.target.value)} className={ds.input} placeholder="5" min="1" max="15" />
                    </div>
                  </div>
                  {oneRMEpley !== null && oneRMBrzycki !== null ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Epley Formula</p>
                        <p className="text-2xl font-bold text-red-400">{oneRMEpley}</p>
                        <p className="text-xs text-gray-400">estimated 1RM</p>
                      </div>
                      <div className={ds.panel}>
                        <p className={ds.textMuted}>Brzycki Formula</p>
                        <p className="text-2xl font-bold text-neon-cyan">{oneRMBrzycki}</p>
                        <p className="text-xs text-gray-400">estimated 1RM</p>
                      </div>
                    </div>
                  ) : (
                    <p className={ds.textMuted}>Enter weight and reps to calculate</p>
                  )}
                  {oneRMEpley !== null && (
                    <div className="mt-3">
                      <p className="text-sm font-medium mb-2">Percentage Chart (Epley)</p>
                      <div className="grid grid-cols-5 gap-1 text-xs">
                        {[100, 95, 90, 85, 80, 75, 70, 65, 60, 55].map(pct => (
                          <div key={pct} className="bg-lattice-elevated p-1.5 rounded text-center">
                            <span className="text-gray-400">{pct}%</span>
                            <p className="font-bold">{Math.round(oneRMEpley * pct / 100)}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ========== Editor Modal ========== */}
      {showEditor && (
        <>
          <div className={ds.modalBackdrop} onClick={() => setShowEditor(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-4xl')}>
              <div className="flex items-center justify-between p-4 border-b border-lattice-border">
                <h2 className={ds.heading2}>{editingItem ? 'Edit' : 'New'} {formType}</h2>
                <button onClick={() => setShowEditor(false)} className={ds.btnGhost} aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">

                {/* Base fields */}
                <div>
                  <label className={ds.label}>Title</label>
                  <input id="fitness-title" name="title" aria-label="Title" value={formTitle} onChange={e => setFormTitle(e.target.value)} className={ds.input} placeholder="Title" />
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Type</label>
                    <select id="fitness-formtype" name="formtype" value={formType} onChange={e => setFormType(e.target.value as ArtifactType)} className={ds.select}>
                      <option value="Client">Client</option>
                      <option value="Program">Program</option>
                      <option value="Workout">Workout</option>
                      <option value="Class">Class</option>
                      <option value="Team">Team</option>
                      <option value="Athlete">Athlete</option>
                    </select>
                  </div>
                  <div>
                    <label className={ds.label}>Status</label>
                    <select id="fitness-formstatus" name="formstatus" value={formStatus} onChange={e => setFormStatus(e.target.value as Status)} className={ds.select}>
                      {ALL_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Coach / Instructor</label>
                    <input id="fitness-coach-name" name="coach-name" aria-label="Coach name" value={formCoach} onChange={e => setFormCoach(e.target.value)} className={ds.input} placeholder="Coach name" />
                  </div>
                  <div>
                    <label className={ds.label}>Category</label>
                    <input id="fitness-eg-hiit-yoga-strength" name="eg-hiit-yoga-strength" aria-label="e.g. HIIT, Yoga, Strength" value={formCategory} onChange={e => setFormCategory(e.target.value)} className={ds.input} placeholder="e.g. HIIT, Yoga, Strength" />
                  </div>
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Duration (minutes)</label>
                    <input id="fitness-45-2" name="45-2" aria-label="45" type="number" value={formDuration} onChange={e => setFormDuration(e.target.value)} className={ds.input} placeholder="45" min="0" />
                  </div>
                  <div>
                    <label className={ds.label}>Intensity</label>
                    <select id="fitness-formintensity" name="formintensity" value={formIntensity} onChange={e => setFormIntensity(e.target.value as 'low' | 'moderate' | 'high' | 'extreme')} className={ds.select}>
                      <option value="low">Low</option>
                      <option value="moderate">Moderate</option>
                      <option value="high">High</option>
                      <option value="extreme">Extreme</option>
                    </select>
                  </div>
                </div>
                <div className={ds.grid2}>
                  <div>
                    <label className={ds.label}>Schedule</label>
                    <input id="fitness-eg-monwedfri-6am" name="eg-monwedfri-6am" aria-label="e.g. Mon/Wed/Fri 6AM" value={formSchedule} onChange={e => setFormSchedule(e.target.value)} className={ds.input} placeholder="e.g. Mon/Wed/Fri 6AM" />
                  </div>
                  <div>
                    <label className={ds.label}>Start Date</label>
                    <input id="fitness-formstartdate" name="formstartdate" type="date" value={formStartDate} onChange={e => setFormStartDate(e.target.value)} className={ds.input} />
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Goal</label>
                  <input id="fitness-target-or-goal" name="target-or-goal" aria-label="Target or goal" value={formGoal} onChange={e => setFormGoal(e.target.value)} className={ds.input} placeholder="Target or goal" />
                </div>
                <div>
                  <label className={ds.label}>Description</label>
                  <DraftedTextarea lensId="fitness" draftKey="workout-description" initial={formDescription} onValueChange={setFormDescription} className={ds.textarea} rows={3} placeholder="Description..." />
                </div>
                <div>
                  <label className={ds.label}>Notes</label>
                  <DraftedTextarea lensId="fitness" draftKey="form-notes" className={ds.textarea} rows={2} initial={formNotes} onValueChange={setFormNotes} placeholder="Additional notes..." />
                </div>

                {/* ========== Workout Builder (Workouts tab) ========== */}
                {formType === 'Workout' && (
                  <div className="border border-lattice-border rounded-xl p-4 space-y-4">
                    <div className={ds.sectionHeader}>
                      <h3 className={ds.heading3}>Workout Builder</h3>
                      <button onClick={() => setShowExerciseLibrary(!showExerciseLibrary)} className={ds.btnSecondary}>
                        <Plus className="w-4 h-4" /> Add Exercise
                      </button>
                    </div>

                    {/* Summary stats */}
                    {workoutExercises.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="bg-lattice-elevated rounded-lg p-2 text-center">
                          <p className={ds.textMuted}>Total Volume</p>
                          <p className="text-lg font-bold text-red-400">{calcTotalVolume(workoutExercises).toLocaleString()}</p>
                        </div>
                        <div className="bg-lattice-elevated rounded-lg p-2 text-center">
                          <p className={ds.textMuted}>Est. Duration</p>
                          <p className="text-lg font-bold text-red-500">{Math.round(calcEstimatedDuration(workoutExercises))} min</p>
                        </div>
                        <div className="bg-lattice-elevated rounded-lg p-2 text-center">
                          <p className={ds.textMuted}>Exercises</p>
                          <p className="text-lg font-bold text-neon-cyan">{workoutExercises.length}</p>
                        </div>
                      </div>
                    )}

                    {/* Exercise Library dropdown */}
                    {showExerciseLibrary && (
                      <div className="bg-lattice-elevated rounded-lg p-3 space-y-2">
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          {(['All', 'Upper', 'Lower', 'Core', 'Cardio', 'Flexibility'] as const).map(cat => (
                            <button key={cat} onClick={() => setExerciseFilter(cat)} className={cn(ds.btnSmall, exerciseFilter === cat ? 'bg-red-400/20 text-red-400' : 'text-gray-400')}>
                              {cat}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-1 max-h-40 overflow-y-auto">
                          {EXERCISE_LIBRARY.filter(e => exerciseFilter === 'All' || e.category === exerciseFilter).map(ex => (
                            <button key={ex.name} onClick={() => { addExercise(ex.name, ex.category); setShowExerciseLibrary(false); }} className={cn(ds.btnGhost, 'text-xs justify-start')}>
                              <Plus className="w-3 h-3" /> {ex.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Exercise list */}
                    {workoutExercises.map((ex, idx) => (
                      <div key={ex.id} className={cn(ds.panel, ex.isSuperset && 'border-l-2 border-l-red-300')}>
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-gray-400 font-mono w-5">{idx + 1}.</span>
                            <span className="font-medium text-sm">{ex.name}</span>
                            <span className={ds.badge(ex.category === 'Upper' ? 'red-500' : ex.category === 'Lower' ? 'red-400' : ex.category === 'Core' ? 'amber-400' : ex.category === 'Cardio' ? 'red-400' : 'red-300')}>
                              {ex.category}
                            </span>
                          </div>
                          <button onClick={() => removeExercise(ex.id)} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
                        </div>
                        <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                          <div>
                            <label className={ds.label}>Sets</label>
                            <input id="fitness-sets" name="sets" type="number" value={ex.sets} onChange={e => updateExercise(ex.id, 'sets', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="0" />
                          </div>
                          <div>
                            <label className={ds.label}>Reps</label>
                            <input id="fitness-reps-2" name="reps-2" type="number" value={ex.reps} onChange={e => updateExercise(ex.id, 'reps', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="0" />
                          </div>
                          <div>
                            <label className={ds.label}>Weight</label>
                            <input id="fitness-weight" name="weight" type="number" value={ex.weight} onChange={e => updateExercise(ex.id, 'weight', parseFloat(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="0" />
                          </div>
                          <div>
                            <label className={ds.label}>Rest (s)</label>
                            <input id="fitness-restseconds" name="restseconds" type="number" value={ex.restSeconds} onChange={e => updateExercise(ex.id, 'restSeconds', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="0" />
                          </div>
                          <div>
                            <label className={ds.label}>RPE</label>
                            <input id="fitness-rpe" name="rpe" type="number" value={ex.rpe} onChange={e => updateExercise(ex.id, 'rpe', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="1" max="10" />
                          </div>
                          <div>
                            <label className={ds.label}>Superset</label>
                            <div className="flex items-center gap-1">
                              <input id="fitness-field-9" name="field-9" type="checkbox" checked={ex.isSuperset} onChange={e => updateExercise(ex.id, 'isSuperset', e.target.checked)} className="accent-red-300" />
                              {ex.isSuperset && (
                                <input id="fitness-grp" name="grp" aria-label="Grp" value={ex.supersetGroup} onChange={e => updateExercise(ex.id, 'supersetGroup', e.target.value)} className={cn(ds.input, 'text-xs w-12')} placeholder="Grp" />
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-xs text-gray-400">
                          <span>Vol: {(ex.sets * ex.reps * ex.weight).toLocaleString()}</span>
                          <span>RPE: {ex.rpe}/10</span>
                        </div>
                      </div>
                    ))}

                    {workoutExercises.length === 0 && (
                      <p className={cn(ds.textMuted, 'text-center py-6')}>No exercises added. Use the library above to build your workout.</p>
                    )}
                  </div>
                )}

                {/* ========== Program Periodization (Programs tab) ========== */}
                {formType === 'Program' && (
                  <div className="border border-lattice-border rounded-xl p-4 space-y-4">
                    <div className={ds.sectionHeader}>
                      <h3 className={ds.heading3}>Periodization Plan</h3>
                      <button onClick={addTrainingBlock} className={ds.btnSecondary}>
                        <Plus className="w-4 h-4" /> Add Block
                      </button>
                    </div>

                    {/* F14: attach an existing Workout record as a block —
                        the form previously offered no way to reference
                        a workout the member already built. */}
                    {(() => {
                      const workoutRecords = items.filter(i => (i.data as unknown as FitnessArtifact).artifactType === 'Workout');
                      if (workoutRecords.length === 0) return null;
                      return (
                        <div className="flex items-center gap-2">
                          <select
                            value={attachWorkoutId}
                            onChange={e => setAttachWorkoutId(e.target.value)}
                            className={cn(ds.select, 'text-xs flex-1')}
                            aria-label="Existing workout to attach"
                          >
                            <option value="">Attach an existing workout…</option>
                            {workoutRecords.map(w => <option key={w.id} value={w.id}>{w.title}</option>)}
                          </select>
                          <button
                            onClick={() => {
                              const w = workoutRecords.find(x => x.id === attachWorkoutId);
                              if (!w) return;
                              const wd = w.data as unknown as FitnessArtifact;
                              setTrainingBlocks(prev => [...prev, {
                                id: generateId(),
                                name: w.title,
                                phase: 'Hypertrophy',
                                weeks: 1,
                                weeklyVolume: (wd.exercises || []).length,
                                overloadPercent: 0,
                                notes: `Attached workout record — ${(wd.exercises || []).length} exercises`,
                                workoutId: w.id,
                              }]);
                              setAttachWorkoutId('');
                            }}
                            disabled={!attachWorkoutId}
                            className={cn(ds.btnSecondary, 'disabled:opacity-40')}
                          >
                            <Plus className="w-4 h-4" /> Attach
                          </button>
                        </div>
                      );
                    })()}

                    {/* Cycle planning */}
                    <div className={ds.grid3}>
                      <div>
                        <label className={ds.label}>Macro Cycle</label>
                        <input id="fitness-eg-annual-plan-2026" name="eg-annual-plan-2026" aria-label="e.g. Annual Plan 2026" value={formMacroCycle} onChange={e => setFormMacroCycle(e.target.value)} className={ds.input} placeholder="e.g. Annual Plan 2026" />
                      </div>
                      <div>
                        <label className={ds.label}>Meso Cycle</label>
                        <input id="fitness-eg-offseason-phase-1" name="eg-offseason-phase-1" aria-label="e.g. Off-season Phase 1" value={formMesoCycle} onChange={e => setFormMesoCycle(e.target.value)} className={ds.input} placeholder="e.g. Off-season Phase 1" />
                      </div>
                      <div>
                        <label className={ds.label}>Micro Cycle</label>
                        <input id="fitness-eg-week-1-base" name="eg-week-1-base" aria-label="e.g. Week 1 - Base" value={formMicroCycle} onChange={e => setFormMicroCycle(e.target.value)} className={ds.input} placeholder="e.g. Week 1 - Base" />
                      </div>
                    </div>

                    <div>
                      <label className={ds.label}>Auto-Progression Rules</label>
                      <DraftedTextarea lensId="fitness" draftKey="auto-progression" initial={formAutoProgression} onValueChange={setFormAutoProgression} className={ds.textarea} rows={2} placeholder="e.g. Increase weight by 2.5% when all sets completed at target RPE for 2 consecutive sessions" />
                    </div>

                    {/* Training blocks */}
                    {trainingBlocks.map((block, idx) => {
                      const phaseColor = block.phase === 'Hypertrophy' ? 'red-500' : block.phase === 'Strength' ? 'red-400' : block.phase === 'Power' ? 'red-400' : 'amber-400';
                      return (
                        <div key={block.id} className={ds.panel}>
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Layers className="w-4 h-4 text-red-300" />
                              <span className="text-xs text-gray-400">Block {idx + 1}</span>
                              <span className={ds.badge(phaseColor)}>{block.phase}</span>
                              {block.workoutId && <span className={ds.badge('neon-cyan')}>workout attached</span>}
                            </div>
                            <button onClick={() => removeBlock(block.id)} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                            <div>
                              <label className={ds.label}>Name</label>
                              <input id="fitness-name" name="name" value={block.name} onChange={e => updateBlock(block.id, 'name', e.target.value)} className={cn(ds.input, 'text-xs')} />
                            </div>
                            <div>
                              <label className={ds.label}>Phase</label>
                              <select id="fitness-phase" name="phase" value={block.phase} onChange={e => updateBlock(block.id, 'phase', e.target.value)} className={cn(ds.select, 'text-xs')}>
                                <option value="Hypertrophy">Hypertrophy</option>
                                <option value="Strength">Strength</option>
                                <option value="Power">Power</option>
                                <option value="Deload">Deload</option>
                              </select>
                            </div>
                            <div>
                              <label className={ds.label}>Weeks</label>
                              <input id="fitness-weeks" name="weeks" type="number" value={block.weeks} onChange={e => updateBlock(block.id, 'weeks', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} min="1" />
                            </div>
                            <div>
                              <label className={ds.label}>Vol Target</label>
                              <input id="fitness-setswk" name="setswk" aria-label="sets/wk" type="number" value={block.weeklyVolume} onChange={e => updateBlock(block.id, 'weeklyVolume', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} placeholder="sets/wk" />
                            </div>
                            <div>
                              <label className={ds.label}>Overload %</label>
                              <input id="fitness-overloadpercent" name="overloadpercent" type="number" value={block.overloadPercent} onChange={e => updateBlock(block.id, 'overloadPercent', parseFloat(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                            </div>
                          </div>
                          <div className="mt-2">
                            <input id="fitness-block-notes" name="block-notes" aria-label="Block notes..." value={block.notes} onChange={e => updateBlock(block.id, 'notes', e.target.value)} className={cn(ds.input, 'text-xs')} placeholder="Block notes..." />
                          </div>
                        </div>
                      );
                    })}

                    {trainingBlocks.length > 0 && (
                      <div className="bg-lattice-elevated rounded-lg p-3">
                        <p className="text-sm font-medium mb-1">Program Summary</p>
                        <div className="flex gap-4 text-xs text-gray-400">
                          <span>Total Duration: {trainingBlocks.reduce((s, b) => s + b.weeks, 0)} weeks</span>
                          <span>Blocks: {trainingBlocks.length}</span>
                          <span>Avg Overload: {(trainingBlocks.reduce((s, b) => s + b.overloadPercent, 0) / trainingBlocks.length).toFixed(1)}%</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ========== Class Schedule Manager (Classes tab) ========== */}
                {formType === 'Class' && (
                  <div className="border border-lattice-border rounded-xl p-4 space-y-4">
                    <div className={ds.sectionHeader}>
                      <h3 className={ds.heading3}>Class Schedule</h3>
                      <button onClick={addClassSlot} className={ds.btnSecondary}>
                        <Plus className="w-4 h-4" /> Add Slot
                      </button>
                    </div>

                    {/* F10: the price path exists (slot $/Head × enrolled
                        drives Class Revenue) but a fresh class has no
                        slots, so the KPI reads $0 with no pointer here.
                        This hint is that pointer. */}
                    {classSlots.length === 0 && (
                      <p className={ds.textMuted}>No slots yet. Add a slot to schedule this class — each slot carries a $/Head price, and enrolled × price is what drives the Class Revenue KPI.</p>
                    )}

                    {/* Day selector */}
                    <div className="flex gap-1 flex-wrap">
                      {DAYS_OF_WEEK.map(day => (
                        <button key={day} onClick={() => setClassViewDay(day)} className={cn(ds.btnSmall, classViewDay === day ? 'bg-neon-cyan/20 text-neon-cyan' : 'text-gray-400')}>
                          {day.slice(0, 3)}
                        </button>
                      ))}
                    </div>

                    {/* Calendar grid for selected day */}
                    <div className="space-y-2">
                      {CLASS_TIMES.map(time => {
                        const slotsForTime = classSlots.filter(s => s.day === classViewDay && s.time === time);
                        return (
                          <div key={time} data-lens-theme="fitness" className="flex items-start gap-3">
                            <span className="text-xs text-gray-400 w-16 pt-2 shrink-0">{time}</span>
                            <div className="flex-1">
                              {slotsForTime.length > 0 ? slotsForTime.map(slot => (
                                <div key={slot.id} className={cn(ds.panel, 'mb-1')}>
                                  <div className="flex items-center justify-between mb-2">
                                    <input id="fitness-name-2" name="name-2" value={slot.name} onChange={e => updateClassSlot(slot.id, 'name', e.target.value)} className={cn(ds.input, 'text-sm font-medium bg-transparent border-none p-0 w-40')} />
                                    <button onClick={() => removeClassSlot(slot.id)} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
                                  </div>
                                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                    <div>
                                      <label className={ds.label}>Instructor</label>
                                      <input id="fitness-instructor" name="instructor" value={slot.instructor} onChange={e => updateClassSlot(slot.id, 'instructor', e.target.value)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                    <div>
                                      <label className={ds.label}>Capacity</label>
                                      <input id="fitness-capacity" name="capacity" type="number" value={slot.capacity} onChange={e => updateClassSlot(slot.id, 'capacity', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                    <div>
                                      <label className={ds.label}>Enrolled</label>
                                      <input id="fitness-enrolled" name="enrolled" type="number" value={slot.enrolled} onChange={e => updateClassSlot(slot.id, 'enrolled', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                    <div>
                                      <label className={ds.label}>Waitlist</label>
                                      <input id="fitness-waitlist" name="waitlist" type="number" value={slot.waitlist} onChange={e => updateClassSlot(slot.id, 'waitlist', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mt-2">
                                    <div>
                                      <label className={ds.label}>$/Head</label>
                                      <input id="fitness-priceperhead" name="priceperhead" type="number" value={slot.pricePerHead} onChange={e => updateClassSlot(slot.id, 'pricePerHead', parseFloat(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                    <div>
                                      <label className={ds.label}>Attended</label>
                                      <input id="fitness-attended" name="attended" type="number" value={slot.attended} onChange={e => updateClassSlot(slot.id, 'attended', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                    <div>
                                      <label className={ds.label}>Cancellations</label>
                                      <input id="fitness-cancellations" name="cancellations" type="number" value={slot.cancellations} onChange={e => updateClassSlot(slot.id, 'cancellations', parseInt(e.target.value) || 0)} className={cn(ds.input, 'text-xs')} />
                                    </div>
                                  </div>
                                  <div className="mt-2 flex gap-3 text-xs text-gray-400">
                                    <span className="text-red-400">Revenue: ${slot.enrolled * slot.pricePerHead}</span>
                                    <span>Fill: {slot.capacity > 0 ? Math.round((slot.enrolled / slot.capacity) * 100) : 0}%</span>
                                    <span>Attend Rate: {slot.enrolled > 0 ? Math.round((slot.attended / slot.enrolled) * 100) : 0}%</span>
                                  </div>
                                </div>
                              )) : (
                                <div className="text-xs text-gray-400 py-1 border-b border-lattice-border/30">No class</div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {classSlots.length > 0 && (
                      <div className="bg-lattice-elevated rounded-lg p-3">
                        <p className="text-sm font-medium mb-1">Weekly Summary</p>
                        <div className="flex gap-4 text-xs text-gray-400">
                          <span>Total Slots: {classSlots.length}</span>
                          <span>Total Enrolled: {classSlots.reduce((s, sl) => s + sl.enrolled, 0)}</span>
                          <span className="text-red-400">Weekly Revenue: ${classSlots.reduce((s, sl) => s + sl.enrolled * sl.pricePerHead, 0)}</span>
                          <span>Avg Attendance: {classSlots.length > 0 ? Math.round(classSlots.reduce((s, sl) => s + (sl.enrolled > 0 ? (sl.attended / sl.enrolled) * 100 : 0), 0) / classSlots.length) : 0}%</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ========== Team Management (Teams tab) ========== */}
                {formType === 'Team' && (
                  <div className="border border-lattice-border rounded-xl p-4 space-y-4">
                    <h3 className={ds.heading3}>Team Management</h3>

                    {/* Roster */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="text-sm font-medium">Roster</h4>
                        <button onClick={addRosterEntry} className={cn(ds.btnSmall, ds.btnGhost)}><UserPlus className="w-3.5 h-3.5" /> Add Athlete</button>
                      </div>
                      {roster.length > 0 ? (
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-gray-400 border-b border-lattice-border text-xs">
                                <th className="text-left py-2 px-2">Name</th>
                                <th className="text-left py-2 px-2">Position</th>
                                <th className="text-left py-2 px-2">#</th>
                                <th className="text-left py-2 px-2">Stats</th>
                                <th className="text-left py-2 px-2">Status</th>
                                <th className="py-2 px-2"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {roster.map((r, i) => (
                                <tr key={i} className="border-b border-lattice-border/50">
                                  <td className="py-1 px-2"><input id="fitness-name-3" name="name-3" aria-label="Name" value={r.name} onChange={e => updateRosterEntry(i, 'name', e.target.value)} className={cn(ds.input, 'text-xs')} placeholder="Name" /></td>
                                  <td className="py-1 px-2"><input id="fitness-pos" name="pos" aria-label="Pos" value={r.position} onChange={e => updateRosterEntry(i, 'position', e.target.value)} className={cn(ds.input, 'text-xs w-20')} placeholder="Pos" /></td>
                                  <td className="py-1 px-2"><input id="fitness-field-10" name="field-10" aria-label="#" value={r.number} onChange={e => updateRosterEntry(i, 'number', e.target.value)} className={cn(ds.input, 'text-xs w-12')} placeholder="#" /></td>
                                  <td className="py-1 px-2"><input id="fitness-key-stats" name="key-stats" aria-label="Key stats" value={r.stats} onChange={e => updateRosterEntry(i, 'stats', e.target.value)} className={cn(ds.input, 'text-xs')} placeholder="Key stats" /></td>
                                  <td className="py-1 px-2">
                                    <select id="fitness-status" name="status" value={r.status} onChange={e => updateRosterEntry(i, 'status', e.target.value)} className={cn(ds.select, 'text-xs w-24')}>
                                      <option value="active">Active</option>
                                      <option value="injured">Injured</option>
                                      <option value="reserve">Reserve</option>
                                    </select>
                                  </td>
                                  <td className="py-1 px-2"><button onClick={() => removeRosterEntry(i)} className={ds.btnGhost} aria-label="Delete"><Trash2 className="w-3 h-3 text-red-400" /></button></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className={cn(ds.textMuted, 'text-center py-3')}>No athletes on roster.</p>
                      )}
                      {roster.length > 0 && (
                        <div className="mt-2 flex gap-4 text-xs text-gray-400">
                          <span>Total: {roster.length}</span>
                          <span className="text-red-400">Active: {roster.filter(r => r.status === 'active').length}</span>
                          <span className="text-red-400">Injured: {roster.filter(r => r.status === 'injured').length}</span>
                          <span className="text-amber-400">Reserve: {roster.filter(r => r.status === 'reserve').length}</span>
                        </div>
                      )}
                    </div>

                    {/* Season Schedule */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="text-sm font-medium">Season Schedule</h4>
                        <button onClick={addSeasonGame} className={cn(ds.btnSmall, ds.btnGhost)}><Plus className="w-3.5 h-3.5" /> Add Game</button>
                      </div>
                      {seasonGames.length > 0 ? (
                        <div className="space-y-2">
                          {seasonGames.map((game, i) => (
                            <div key={i} className={cn(ds.panel, 'flex gap-2 items-center')}>
                              <input id="fitness-date-4" name="date-4" type="date" value={game.date} onChange={e => { const ng = [...seasonGames]; ng[i] = { ...game, date: e.target.value }; setSeasonGames(ng); }} className={cn(ds.input, 'text-xs w-32')} />
                              <input id="fitness-opponent" name="opponent" aria-label="Opponent" value={game.opponent} onChange={e => { const ng = [...seasonGames]; ng[i] = { ...game, opponent: e.target.value }; setSeasonGames(ng); }} className={cn(ds.input, 'text-xs flex-1')} placeholder="Opponent" />
                              <input id="fitness-location" name="location" aria-label="Location" value={game.location} onChange={e => { const ng = [...seasonGames]; ng[i] = { ...game, location: e.target.value }; setSeasonGames(ng); }} className={cn(ds.input, 'text-xs w-24')} placeholder="Location" />
                              <input id="fitness-result" name="result" aria-label="Result" value={game.result} onChange={e => { const ng = [...seasonGames]; ng[i] = { ...game, result: e.target.value }; setSeasonGames(ng); }} className={cn(ds.input, 'text-xs w-20')} placeholder="Result" />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className={cn(ds.textMuted, 'text-center py-3')}>No games scheduled.</p>
                      )}
                    </div>

                    {/* Practice Plans */}
                    <div>
                      <label className={ds.label}>Practice Plans (one per line)</label>
                      <textarea id="fitness-warmup-drills10skill-work10scrimmage10co" name="warmup-drills10skill-work10scrimmage10co" aria-label="Warm-up drills&#10;Skill work&#10;Scrimmage&#10;Cool-down" className={ds.textarea} rows={3} placeholder="Warm-up drills&#10;Skill work&#10;Scrimmage&#10;Cool-down" />
                    </div>
                  </div>
                )}

                {/* ========== Recruiting Fields (Athlete tab) ========== */}
                {formType === 'Athlete' && (
                  <div className="border border-lattice-border rounded-xl p-4 space-y-4">
                    <h3 className={ds.heading3}>Recruiting Pipeline</h3>

                    {/* Pipeline visualization */}
                    <div className="flex items-center gap-1">
                      {RECRUIT_STAGES.map((stage, i) => (
                        <div key={stage} className="flex items-center flex-1">
                          <button
                            onClick={() => setFormRecruitStage(stage)}
                            className={cn(
                              'flex-1 py-2 px-2 rounded text-xs font-medium text-center transition-colors',
                              formRecruitStage === stage ? `bg-${RECRUIT_STAGE_COLORS[stage]}/30 text-${RECRUIT_STAGE_COLORS[stage]} border border-${RECRUIT_STAGE_COLORS[stage]}/50` : 'bg-lattice-elevated text-gray-400'
                            )}
                          >
                            {stage}
                          </button>
                          {i < RECRUIT_STAGES.length - 1 && <ChevronRight className="w-4 h-4 text-gray-600 shrink-0 mx-0.5" />}
                        </div>
                      ))}
                    </div>

                    <div className={ds.grid3}>
                      <div>
                        <label className={ds.label}>Email</label>
                        <div className="relative">
                          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                          <input id="fitness-athleteemailcom" name="athleteemailcom" aria-label="athlete@email.com" value={formEmail} onChange={e => setFormEmail(e.target.value)} className={cn(ds.input, 'pl-9')} placeholder="athlete@email.com" />
                        </div>
                      </div>
                      <div>
                        <label className={ds.label}>Phone</label>
                        <div className="relative">
                          <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                          <input id="fitness-555-0000000" name="555-0000000" aria-label="(555) 000-0000" value={formPhone} onChange={e => setFormPhone(e.target.value)} className={cn(ds.input, 'pl-9')} placeholder="(555) 000-0000" />
                        </div>
                      </div>
                      <div>
                        <label className={ds.label}>Location</label>
                        <div className="relative">
                          <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                          <input id="fitness-city-state" name="city-state" aria-label="City, State" value={formLocation} onChange={e => setFormLocation(e.target.value)} className={cn(ds.input, 'pl-9')} placeholder="City, State" />
                        </div>
                      </div>
                    </div>

                    {/* Performance metrics */}
                    <div>
                      <label className={ds.label}>Performance Metrics / Scouting Notes</label>
                      <textarea id="fitness-40yard-45s10vertical-32quot10gpa-3810hig" name="40yard-45s10vertical-32quot10gpa-3810hig" aria-label="40-yard: 4.5s&#10;Vertical: 32&quot;&#10;GPA: 3.8&#10;Highlights: Strong leadership, varsity starter since sophomore year" className={ds.textarea} rows={3} placeholder="40-yard: 4.5s&#10;Vertical: 32&quot;&#10;GPA: 3.8&#10;Highlights: Strong leadership, varsity starter since sophomore year" />
                    </div>
                  </div>
                )}
              </div>

              {/* Modal footer */}
              <div className="flex items-center justify-between p-4 border-t border-lattice-border">
                <div className="flex items-center gap-2">
                  {editingItem && (
                    <button onClick={() => {
                      // F14 two-step confirm, same pattern as the cards.
                      if (confirmDeleteId === editingItem.id) { setConfirmDeleteId(null); void remove(editingItem.id); setShowEditor(false); }
                      else setConfirmDeleteId(editingItem.id);
                    }} className={ds.btnDanger}>
                      <Trash2 className="w-4 h-4" /> {confirmDeleteId === editingItem.id ? 'Confirm delete?' : 'Delete'}
                    </button>
                  )}
                  {editingItem && (
                    <button onClick={() => handleAction('progressionCalc', editingItem.id)} className={cn(ds.btnSmall, 'bg-red-400/20 text-red-400 border border-red-400/30')}>
                      <TrendingUp className="w-3.5 h-3.5" /> Calc Progression
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => setShowEditor(false)} className={ds.btnSecondary}>Cancel</button>
                  <button onClick={handleSave} className={ds.btnPrimary}>
                    {editingItem ? 'Update' : 'Create'}
                  </button>
                </div>
              </div>
            </div>

          </div>
        </>
      )}
    </div>
      <section className="mt-4"><LensFeedButton domain="fitness" label="Live exercise feed" /></section>
    </NorthStarFrame>
    </div>
    </LensShell>
  );
}

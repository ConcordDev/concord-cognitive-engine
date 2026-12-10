'use client';

import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { numericValueOrNull } from '@/lib/form-guards';
import { useUIStore } from '@/store/ui';
import { Plus, X, Coins, Loader2, Milestone as MilestoneIcon } from 'lucide-react';
import type { PlatformBounty } from './types';

const CATEGORIES = ['security', 'feature', 'bug', 'design', 'docs', 'research', 'infra', 'other'];
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced', 'expert'];

// F6 (bounties-002): reward fields hold the RAW input string, not a number.
// A numeric state + Number(e.target.value) silently drops the minus sign
// (the "-" keystroke parses to NaN and React clears it), so "-5" arrived at
// the server as 5. Parse only at validation/submit via numericValueOrNull.
interface DraftMilestone { title: string; rewardCc: string }

export interface BountyPrefill {
  title?: string;
  description?: string;
  category?: string;
  tags?: string;
}

export function CreateBountyForm({ onCreated, prefill, onConsumePrefill }: {
  onCreated: (b: PlatformBounty) => void;
  /** External draft (e.g. "Bounty this" from a GHSA advisory) — opens the form pre-filled. */
  prefill?: BountyPrefill | null;
  onConsumePrefill?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('feature');
  const [difficulty, setDifficulty] = useState('intermediate');
  const [tags, setTags] = useState('');
  const [rewardCc, setRewardCc] = useState('100');
  const [deadline, setDeadline] = useState('');
  const [useMilestones, setUseMilestones] = useState(false);
  const [milestones, setMilestones] = useState<DraftMilestone[]>([{ title: '', rewardCc: '50' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const addToast = useUIStore((state) => state.addToast);

  useEffect(() => {
    if (!prefill) return;
    setTitle(prefill.title || '');
    setDescription(prefill.description || '');
    if (prefill.category && CATEGORIES.includes(prefill.category)) setCategory(prefill.category);
    setTags(prefill.tags || '');
    setOpen(true);
    onConsumePrefill?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  const reset = () => {
    setTitle(''); setDescription(''); setTags(''); setRewardCc('100'); setDeadline('');
    setUseMilestones(false); setMilestones([{ title: '', rewardCc: '50' }]); setErr(null);
  };

  // FIX-bounties-003: the field had no max, so a huge reward sailed
  // through and died at the server as 'invalid numeric field:
  // rewardCc'. The domain cap (REWARD_MAX, 1,000,000 CC) is stated
  // at the field and enforced here in the same words. (Component scope
  // so the live entry check below shares the exact predicate.)
  const rewardOk = (n: number | null) => n !== null && Number.isFinite(n) && n >= 1 && n <= 1000000 && n === Math.floor(n);
  // Live entry check (F6 bounties-002): the raw string is validated as
  // typed, so "-5" shows the range message inline instead of silently
  // becoming 5. Blank is not an error here — submit still owns that.
  const rewardNum = numericValueOrNull(rewardCc);
  const rewardError = !useMilestones && rewardCc.trim() !== '' && !rewardOk(rewardNum)
    ? 'Reward must be a whole number between 1 and 1,000,000 CC.' : null;
  const milestoneError = useMilestones && milestones.some((m) => m.title.trim() && !rewardOk(numericValueOrNull(m.rewardCc)))
    ? 'Each milestone reward must be a whole number between 1 and 1,000,000 CC.' : null;

  const submit = async () => {
    setErr(null);
    // FIX-bounties-004: a past deadline was accepted silently. The field
    // is a date picker now (min = today) and submit refuses a past date.
    if (deadline && deadline < new Date().toISOString().slice(0, 10)) {
      setErr('Deadline must be today or later.');
      return;
    }
    if (!useMilestones) {
      if (!rewardOk(rewardNum)) { setErr('Reward must be a whole number between 1 and 1,000,000 CC.'); return; }
    } else {
      const priced = milestones.filter((m) => m.title.trim());
      if (priced.some((m) => !rewardOk(numericValueOrNull(m.rewardCc)))) { setErr('Each milestone reward must be a whole number between 1 and 1,000,000 CC.'); return; }
    }
    setBusy(true);
    const params: Record<string, unknown> = {
      title, description, category, difficulty, tags, deadline: deadline || undefined,
    };
    if (useMilestones) {
      params.milestones = milestones
        .filter((m) => m.title.trim())
        .map((m) => ({ title: m.title, rewardCc: numericValueOrNull(m.rewardCc) }));
    } else {
      params.rewardCc = rewardNum;
    }
    const r = await lensRun<{ bounty: PlatformBounty }>('bounties', 'create', params);
    setBusy(false);
    if (r.data?.ok && r.data.result) {
      onCreated(r.data.result.bounty);
      addToast({ type: 'success', message: `Bounty posted — ${r.data.result.bounty.poolCc} CC in the pool.` });
      reset();
      setOpen(false);
    } else {
      setErr(r.data?.error || 'Failed to create bounty');
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-amber-600/50 bg-amber-950/20 py-3 text-sm font-medium text-amber-300 hover:bg-amber-950/40 focus:ring-2 focus:ring-amber-500 focus:outline-none"
      >
        <Plus className="w-4 h-4" /> Post a custom bounty
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-amber-700/40 bg-zinc-900/80 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-amber-200">New bounty</h3>
        <button aria-label="Close" onClick={() => { setOpen(false); reset(); }} className="text-zinc-400 hover:text-zinc-200">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Bounty title (min 6 chars)"
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the work, acceptance criteria, scope…"
          rows={3}
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none resize-none"
        />
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-zinc-400">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
            >
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="text-xs text-zinc-400">
            Difficulty
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
              className="mt-1 w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1.5 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
            >
              {DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        </div>
        <input
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="Tags, comma-separated (e.g. react, auth, xss)"
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
        />
        <input
          type="date"
          aria-label="Deadline (optional)"
          min={new Date().toISOString().slice(0, 10)}
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
        />

        <label className="flex items-center gap-2 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={useMilestones}
            onChange={(e) => setUseMilestones(e.target.checked)}
            className="accent-amber-500"
          />
          <MilestoneIcon className="w-3.5 h-3.5 text-amber-400" />
          Milestone-based bounty (partial payouts per milestone)
        </label>

        {!useMilestones ? (
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <Coins className="w-4 h-4 text-amber-400" /> Total reward CC
            <input
              type="text" inputMode="decimal" value={rewardCc}
              onChange={(e) => setRewardCc(e.target.value)}
              className="w-24 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-sm text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
            />
            <span className="text-[10px] text-lattice-muted">Minimum 1 CC — the amount you enter is the amount posted.</span>
          </label>
        ) : (
          <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/50 p-2">
            {milestones.map((m, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-[10px] text-zinc-400 w-4">{i + 1}</span>
                <input
                  value={m.title}
                  onChange={(e) => setMilestones((ms) => ms.map((x, j) => j === i ? { ...x, title: e.target.value } : x))}
                  placeholder={`Milestone ${i + 1} title`}
                  className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                />
                <input
                  type="text" inputMode="decimal" value={m.rewardCc}
                  onChange={(e) => setMilestones((ms) => ms.map((x, j) => j === i ? { ...x, rewardCc: e.target.value } : x))}
                  className="w-20 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                />
                {milestones.length > 1 && (
                  <button aria-label="Remove milestone" onClick={() => setMilestones((ms) => ms.filter((_, j) => j !== i))} className="text-lattice-muted hover:text-red-400">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
            <button
              onClick={() => setMilestones((ms) => [...ms, { title: '', rewardCc: '50' }])}
              className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add milestone
            </button>
            <p className="text-[10px] text-zinc-400">
              Total pool: {milestones.reduce((s, m) => s + (numericValueOrNull(m.rewardCc) || 0), 0)} CC · each milestone minimum 1 CC
            </p>
          </div>
        )}

        {(rewardError || milestoneError) && <p className="text-xs text-red-400" role="alert">{rewardError || milestoneError}</p>}

        {err && <p className="text-xs text-red-400" role="alert">{err}</p>}

        <button
          onClick={submit}
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-500 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-50 focus:ring-2 focus:ring-amber-400 focus:outline-none"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          Post bounty
        </button>
      </div>
    </div>
  );
}

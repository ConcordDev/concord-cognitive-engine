'use client';

// Creator first-run launch checklist + starter templates, mounted on the
// Creator Studio home view. Non-intrusive: collapsible, dismissible (with a
// restore link), and it shrinks to one line once the actionable steps are
// done. Progress comes from the real profile/dashboard signals the studio
// already loads; the only local state is the chosen template and the
// dismissal, both device-local and labelled as such where shown.
//
// Money truth: paid sales and payouts are NOT live. The checklist never
// promises earnings — free listings are the launch shape today.

import { useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2, ChevronDown, Circle, Feather, Mic, Music, Palette, Rocket, Wrench, X,
} from 'lucide-react';
import { ds } from '@/lib/design-system';
import {
  CREATOR_LAUNCH_TEMPLATES, creatorLaunchProgress, creatorLaunchSteps,
  type CreatorLaunchTemplate,
} from './creatorLaunch';
import type { DashboardResponse, SocialProfile } from './types';

const TEMPLATE_ICONS: Record<CreatorLaunchTemplate['id'], typeof Music> = {
  'music-album': Music,
  podcast: Mic,
  'visual-art': Palette,
  'poetry-writing': Feather,
  'trades-welding': Wrench,
};

function storageKey(kind: string, userId: string) {
  return `creator-launch-${kind}:${userId}`;
}

export function CreatorLaunchChecklist({
  profile, me,
}: {
  profile: SocialProfile | null;
  me: DashboardResponse | null;
}) {
  const userId = profile?.userId || me?.userId || 'signed-out';
  // Device-local picks, read once on mount. The parent keys this component
  // by userId, so identity resolving after first paint remounts with the
  // right user's saved choice instead of leaking another account's.
  const [templateId, setTemplateId] = useState<string | null>(() => {
    try { return window.localStorage.getItem(storageKey('template', userId)); } catch { return null; }
  });
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try { return window.localStorage.getItem(storageKey('dismissed', userId)) === '1'; } catch { return false; }
  });
  const [open, setOpen] = useState<boolean | null>(null); // null = follow progress

  const signals = {
    displayName: profile?.displayName,
    bio: profile?.bio,
    dtuCount: me?.summary?.dtuCount,
    listingCount: me?.summary?.listingCount,
    templateId,
  };
  const steps = creatorLaunchSteps(signals);
  const progress = creatorLaunchProgress(signals);
  const expanded = open ?? !progress.complete;

  const choose = (id: string) => {
    setTemplateId(id);
    try { window.localStorage.setItem(storageKey('template', userId), id); } catch { /* see above */ }
  };
  const dismiss = () => {
    setDismissed(true);
    try { window.localStorage.setItem(storageKey('dismissed', userId), '1'); } catch { /* see above */ }
  };
  const restore = () => {
    setDismissed(false);
    setOpen(true);
    try { window.localStorage.removeItem(storageKey('dismissed', userId)); } catch { /* see above */ }
  };

  if (dismissed) {
    return (
      <div className="mb-6 text-right">
        <button type="button" onClick={restore} className="text-xs text-teal-300 underline underline-offset-2 hover:text-teal-200">
          Show the creator launch checklist
        </button>
      </div>
    );
  }

  return (
    <section aria-labelledby="creator-launch-heading" className={`${ds.panel} mb-6`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="creator-launch-heading" className="inline-flex items-center gap-2 font-semibold text-teal-200">
            <Rocket className="h-4 w-4" aria-hidden />
            Launch your first release
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-zinc-400">
            {progress.complete
              ? 'Checklist complete — profile, first work, and a free listing are in place.'
              : `${progress.done} of ${progress.total} steps done. Paid sales and payouts are not live yet, so launch free and build the audience first.`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setOpen(!expanded)}
            aria-expanded={expanded}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
          >
            {expanded ? 'Collapse' : 'Expand'}
            <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss launch checklist"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>

      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-valuenow={progress.done}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-label="Launch checklist progress"
      >
        <div
          className="h-full rounded-full bg-teal-400 transition-all"
          style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
        />
      </div>

      {expanded && (
        <>
          <ol className="mt-4 space-y-2">
            {steps.map((step) => (
              <li
                key={step.id}
                className="flex flex-wrap items-start gap-3 rounded-lg border border-white/5 bg-black/20 px-3 py-2.5"
              >
                {step.done
                  ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-label="Done" />
                  : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-zinc-500" aria-label="Not done yet" />}
                <div className="min-w-[220px] flex-1">
                  <div className={`text-sm font-medium ${step.done ? 'text-zinc-400 line-through decoration-zinc-600' : 'text-zinc-100'}`}>
                    {step.title}
                    {step.blockedByMoneyOff && (
                      <span className="ml-2 rounded-full border border-amber-400/40 px-2 py-0.5 text-[11px] font-normal text-amber-300 no-underline">
                        money off
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">{step.detail}</p>
                </div>
                <Link
                  href={step.href}
                  className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg border border-teal-400/30 px-3 py-2 text-sm text-teal-200 hover:bg-teal-400/10"
                >
                  {step.cta}
                </Link>
              </li>
            ))}
          </ol>

          <h3 id="creator-launch-templates" className="mt-6 text-sm font-semibold text-zinc-200">
            Starter templates
          </h3>
          <p className="mt-1 text-[13px] text-zinc-400">
            Pick one to aim the checklist at your craft. Choosing only saves the pick on this device — it publishes nothing.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {CREATOR_LAUNCH_TEMPLATES.map((t) => {
              const Icon = TEMPLATE_ICONS[t.id];
              const selected = templateId === t.id;
              return (
                <article
                  key={t.id}
                  className={`flex flex-col rounded-xl border p-4 ${selected ? 'border-teal-400/60 bg-teal-400/5' : 'border-white/10 bg-black/20'}`}
                >
                  <h4 className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Icon className="h-4 w-4 text-teal-300" aria-hidden />
                    {t.title}
                    {selected && <span className="text-[11px] font-normal text-teal-300">selected</span>}
                  </h4>
                  <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-zinc-400">{t.blurb}</p>
                  <div className="mt-3 text-[11px] font-medium uppercase tracking-wider text-zinc-500">Have ready</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[13px] text-zinc-300">
                    {t.prepare.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => choose(t.id)}
                      aria-pressed={selected}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-white/15 px-3 py-2 text-sm text-zinc-200 hover:bg-white/5"
                    >
                      {selected ? 'Selected' : 'Start with this'}
                    </button>
                    <Link
                      href={t.href}
                      className="inline-flex min-h-[40px] items-center rounded-lg bg-teal-400 px-3 py-2 text-sm font-medium text-black hover:bg-teal-300"
                    >
                      {t.cta}
                    </Link>
                    {t.also && (
                      <Link href={t.also.href} className="text-sm text-teal-300 underline underline-offset-2 hover:text-teal-200">
                        {t.also.label}
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

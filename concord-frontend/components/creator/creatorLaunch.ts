// Creator first-run launch checklist + starter templates.
//
// Progress is derived only from real signals the Creator Studio already
// loads (social profile, dashboard summary) plus the template the creator
// picks on this device. Nothing here invents a publish, a sale, or earnings:
// paid sales and payouts are not live yet (money off), free listings work,
// and the copy in CreatorLaunchChecklist says exactly that.

export interface CreatorLaunchTemplate {
  id: 'music-album' | 'podcast' | 'visual-art' | 'poetry-writing' | 'trades-welding';
  title: string;
  /** The real lens where this work is made. Verified against app/lenses/*. */
  href: string;
  cta: string;
  blurb: string;
  /** What to have ready before you start — a starter template, not sample data. */
  prepare: string[];
  /** Optional second real lens that belongs to the same craft. */
  also?: { href: string; label: string };
}

export const CREATOR_LAUNCH_TEMPLATES: CreatorLaunchTemplate[] = [
  {
    id: 'music-album',
    title: 'Music / album drop',
    href: '/lenses/music',
    cta: 'Open Music',
    blurb: 'Upload tracks, sequence them into a release with liner notes and credits, and put it out free while paid sales are off.',
    prepare: ['Track audio files in release order', 'Cover art', 'Credits for everyone on the record', 'Liner notes / release story'],
  },
  {
    id: 'podcast',
    title: 'Podcast',
    href: '/lenses/podcast',
    cta: 'Open Podcast',
    blurb: 'Set up a show, publish episodes, and build an audience before any supporter money exists.',
    prepare: ['Show name and description', 'Cover art', 'First episode audio', 'Episode notes and links'],
  },
  {
    id: 'visual-art',
    title: 'Visual art',
    href: '/lenses/art',
    cta: 'Open Art',
    blurb: 'Make and collect visual work, then list pieces free in the marketplace so people can find them.',
    prepare: ['The finished piece or series', 'Title and medium', 'A short statement about the work', 'Price intention for when paid sales turn on (optional)'],
    also: { href: '/lenses/gallery', label: 'Gallery' },
  },
  {
    id: 'poetry-writing',
    title: 'Poetry / writing',
    href: '/lenses/poetry',
    cta: 'Open Poetry',
    blurb: 'Draft, revise, and publish poems or longer writing under your own name and profile.',
    prepare: ['The piece or collection', 'Title', 'A one-line hook for readers', 'Where it sits in a series, if any'],
    also: { href: '/lenses/creative-writing', label: 'Creative Writing' },
  },
  {
    id: 'trades-welding',
    title: 'Trades / welding',
    href: '/lenses/trades',
    cta: 'Open Trades',
    blurb: 'Document real jobs — measurements, materials, photos — and turn know-how into listings people can learn from.',
    prepare: ['Job photos before / during / after', 'Measurements and materials list', 'What went wrong and the fix', 'Safety notes for anyone repeating it'],
    also: { href: '/lenses/welding', label: 'Welding' },
  },
];

export interface CreatorLaunchSignals {
  displayName?: string | null;
  bio?: string | null;
  dtuCount?: number | null;
  listingCount?: number | null;
  /** Template id chosen on this device, if any. */
  templateId?: string | null;
}

export interface CreatorLaunchStep {
  id: 'profile' | 'template' | 'first-work' | 'listing' | 'payout-readiness';
  title: string;
  detail: string;
  href: string;
  cta: string;
  done: boolean;
  /** True when the step cannot be completed yet because money is off. */
  blockedByMoneyOff?: boolean;
}

export function creatorLaunchSteps(signals: CreatorLaunchSignals): CreatorLaunchStep[] {
  const template = CREATOR_LAUNCH_TEMPLATES.find((t) => t.id === signals.templateId) || null;
  const profileDone = Boolean(signals.displayName?.trim() && signals.bio?.trim());
  const workDone = (signals.dtuCount ?? 0) > 0;
  const listingDone = (signals.listingCount ?? 0) > 0;
  return [
    {
      id: 'profile',
      title: 'Set up your creator profile',
      detail: profileDone
        ? 'Name and bio are on your profile.'
        : 'Add a display name and a bio so people know whose work this is.',
      href: '/profile',
      cta: profileDone ? 'View profile' : 'Edit profile',
      done: profileDone,
    },
    {
      id: 'template',
      title: 'Pick a starter template',
      detail: template
        ? `Starting with: ${template.title} (saved on this device).`
        : 'Choose the craft you are launching with below — it points you at the right studio.',
      href: '#creator-launch-templates',
      cta: template ? 'Change template' : 'Choose below',
      done: Boolean(template),
    },
    {
      id: 'first-work',
      title: 'Make your first piece of work',
      detail: workDone
        ? 'You have work saved in Concord.'
        : template
          ? `Head to ${template.title} and save your first piece.`
          : 'Save your first piece in its studio — drafts count, it does not have to be perfect.',
      href: template?.href ?? '/lenses/creator',
      cta: template ? template.cta : 'Open Creator Studio',
      done: workDone,
    },
    {
      id: 'listing',
      title: 'List it free in the marketplace',
      detail: listingDone
        ? 'You have a marketplace listing.'
        : 'Free (price-0) listings work today and are how people discover you. Paid listings wait for money to turn on.',
      href: '/lenses/marketplace',
      cta: 'Open Marketplace',
      done: listingDone,
    },
    {
      id: 'payout-readiness',
      title: 'Payouts — not live yet',
      detail:
        'Paid sales and creator payouts are off until Concord turns money on. ' +
        'Nothing you list now earns or pays out yet; check Billing for your real balance and records.',
      href: '/lenses/billing',
      cta: 'Open Billing',
      done: false,
      blockedByMoneyOff: true,
    },
  ];
}

/** Steps a creator can actually finish today (excludes the money-off step). */
export function creatorLaunchProgress(signals: CreatorLaunchSignals): { done: number; total: number; complete: boolean } {
  const actionable = creatorLaunchSteps(signals).filter((s) => !s.blockedByMoneyOff);
  const done = actionable.filter((s) => s.done).length;
  return { done, total: actionable.length, complete: done === actionable.length };
}

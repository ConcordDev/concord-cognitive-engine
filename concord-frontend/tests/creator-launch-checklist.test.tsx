import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

import { CreatorLaunchChecklist } from '@/components/creator/CreatorLaunchChecklist';
import {
  CREATOR_LAUNCH_TEMPLATES, creatorLaunchProgress, creatorLaunchSteps,
} from '@/components/creator/creatorLaunch';
import type { DashboardResponse, SocialProfile } from '@/components/creator/types';

const profile = (over: Partial<SocialProfile> = {}): SocialProfile => ({
  userId: 'creator-test',
  displayName: '',
  bio: '',
  avatar: '',
  isPublic: true,
  specialization: [],
  website: '',
  stats: { dtuCount: 0, publicDtuCount: 0, citationCount: 0, followerCount: 0, followingCount: 0 },
  ...over,
});

const dashboard = (dtuCount = 0, listingCount = 0): DashboardResponse => ({
  ok: true,
  userId: 'creator-test',
  summary: {
    dtuCount, listingCount, totalDownloads: 0, totalEarnings: 0,
    citationsReceived: 0, citationsMade: 0, lineageDepth: 0, reputationScore: 0,
  },
});

beforeEach(() => window.localStorage.clear());

describe('creator launch steps (pure derivation)', () => {
  it('a brand-new creator has nothing done and money-off is not counted against them', () => {
    const progress = creatorLaunchProgress({});
    expect(progress).toEqual({ done: 0, total: 4, complete: false });
    const payout = creatorLaunchSteps({}).find((s) => s.id === 'payout-readiness');
    expect(payout?.blockedByMoneyOff).toBe(true);
    expect(payout?.detail).toMatch(/not live|off until/i);
  });

  it('real signals complete steps; a template aims the first-work step at its lens', () => {
    const signals = { displayName: 'Ada', bio: 'Welder', dtuCount: 2, listingCount: 1, templateId: 'trades-welding' };
    expect(creatorLaunchProgress(signals).complete).toBe(true);
    const work = creatorLaunchSteps(signals).find((s) => s.id === 'first-work');
    expect(work?.href).toBe('/lenses/trades');
  });

  it('every template and step link points at a page that exists in the app', () => {
    const appDir = path.join(process.cwd(), 'app');
    const hrefs = new Set<string>();
    for (const t of CREATOR_LAUNCH_TEMPLATES) {
      hrefs.add(t.href);
      if (t.also) hrefs.add(t.also.href);
    }
    for (const s of creatorLaunchSteps({ templateId: 'music-album' })) hrefs.add(s.href);
    for (const href of hrefs) {
      if (href.startsWith('#')) continue;
      const page = path.join(appDir, href.replace(/^\//, ''), 'page.tsx');
      expect(fs.existsSync(page), `${href} -> ${page}`).toBe(true);
    }
    expect(CREATOR_LAUNCH_TEMPLATES.map((t) => t.id)).toEqual([
      'music-album', 'podcast', 'visual-art', 'poetry-writing', 'trades-welding',
    ]);
  });
});

describe('CreatorLaunchChecklist', () => {
  it('shows honest money-off copy, all five templates, and no earnings promise', () => {
    render(<CreatorLaunchChecklist profile={profile()} me={dashboard()} />);
    expect(screen.getByText(/Paid sales and payouts are not live yet/i)).toBeTruthy();
    for (const title of ['Music / album drop', 'Podcast', 'Visual art', 'Poetry / writing', 'Trades / welding']) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.queryByText(/earn \$|guaranteed|passive income/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Music' }).getAttribute('href')).toBe('/lenses/music');
    expect(screen.getByRole('link', { name: 'Open Marketplace' }).getAttribute('href')).toBe('/lenses/marketplace');
  });

  it('choosing a template persists on this device and completes that step', () => {
    render(<CreatorLaunchChecklist profile={profile()} me={dashboard()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Start with this' })[0]);
    expect(window.localStorage.getItem('creator-launch-template:creator-test')).toBe('music-album');
    expect(screen.getByText(/Starting with: Music \/ album drop/)).toBeTruthy();
    expect(screen.getByText(/1 of 4 steps done/)).toBeTruthy();
  });

  it('dismiss hides it and the restore link brings it back', () => {
    render(<CreatorLaunchChecklist profile={profile()} me={dashboard()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss launch checklist' }));
    expect(screen.queryByText('Launch your first release')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the creator launch checklist' }));
    expect(screen.getByText('Launch your first release')).toBeTruthy();
  });

  it('a creator with profile, work and a listing sees the completed state collapsed', () => {
    window.localStorage.setItem('creator-launch-template:creator-test', 'podcast');
    render(
      <CreatorLaunchChecklist
        profile={profile({ displayName: 'Ada', bio: 'Host' })}
        me={dashboard(3, 1)}
      />,
    );
    expect(screen.getByText(/Checklist complete/)).toBeTruthy();
    expect(screen.queryByText('Starter templates')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Expand/ }));
    expect(screen.getByText('Starter templates')).toBeTruthy();
  });
});

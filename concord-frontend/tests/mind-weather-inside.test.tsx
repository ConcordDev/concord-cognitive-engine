/// <reference types="@testing-library/jest-dom/vitest" />
// Mind Patterns — The Weather Inside (approved look 2026-12-22
// 12:22 ET). Marker only from recorded check-ins, nothing
// pre-selected, gap labelled nothing-broken, triggers association
// with counts, share off by default. Mock = weather-board shape.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: any) => lensRun(spec.domain, spec.action, spec.input) }));
vi.mock('@/components/mental-health/CrisisCard', () => ({ CrisisCard: () => <div>Crisis card</div> }));

import { WeatherInside } from '@/components/mind/WeatherInside';

const BOARD = {
  today: '2026-12-24', checkins: 2, unplotted: 0,
  markers: [
    { id: 'm1', date: '2026-12-20', at: '2026-12-20T09:00:00.000Z', word: 'Heavy', mood: 2, energy: 2, pleasantPct: 25, isNow: false },
    { id: 'm2', date: '2026-12-24', at: '2026-12-24T09:00:00.000Z', word: 'Bright', mood: 5, energy: 8, pleasantPct: 100, isNow: true },
  ],
  latest: { id: 'm2', date: '2026-12-24', at: '2026-12-24T09:00:00.000Z', word: 'Bright', mood: 5, energy: 8, pleasantPct: 100, isNow: true },
  lastCheckin: { date: '2026-12-24', at: '2026-12-24T09:00:00.000Z', word: 'Bright' },
  gaps: { missedDays: 3, windowDays: 14, wording: 'Gap — no check-in on 3 of the last 14 days. Nothing broken; the trail just rests there.' },
  triggers: [{
    name: 'Sleep', count: 3, ofCheckins: 5, smallN: false,
    wording: 'Sleep — often before heavier check-ins: in 3 of 5 check-ins. Association from your check-ins, never proof of cause.',
  }],
  coping: [{ id: 'c1', title: 'Step outside for ten minutes', note: '', helpedCount: 1, lastHelped: '2026-12-24', helpedToday: true }],
  share: { weeklyPattern: false, copingList: false },
  words: ['Heavy', 'Flat', 'Steady', 'Bright'],
  note: 'Mind is not therapy. Weather passes; a check-in only moves the marker — it never judges the day.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'weather-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Recorded.' } } };
  });
});

describe('weather inside', () => {
  it('rooms once, now-recorded marker agrees with latest, gap labelled, nothing pre-selected', async () => {
    render(<WeatherInside />);
    await screen.findByText(/now — recorded · Bright/);
    for (const tab of ['Mood Map', 'Triggers', 'Coping', 'Share']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/gap — no check-in on 3 of the last 14 days, nothing broken/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get help now' })).toBeNull(); // Mind header carries it; not duplicated in room
    for (const w of ['Heavy', 'Flat', 'Steady', 'Bright']) {
      expect(screen.getByRole('radio', { name: w }).getAttribute('aria-checked')).toBe('false');
    }
    expect(screen.getByRole('button', { name: 'Record check-in' })).toBeDisabled();
    expect(document.body.textContent).not.toMatch(/Tue 12 May|day streak|your diagnosis is/i);
    expect(screen.getAllByText(/Mind is not therapy/).length).toBeGreaterThan(0);
  });

  it('triggers association with counts and bar scale; coping helped state honest', async () => {
    render(<WeatherInside />);
    await screen.findByText(/What tends to come before/);
    expect(screen.getByText(/often before heavier check-ins: in 3 of 5/)).toBeTruthy();
    expect(screen.getAllByText(/never proof of cause/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Bar length = share of your check-ins/)).toBeTruthy();
    expect(screen.getAllByText(/Step outside for ten minutes/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Helped today/ })).toBeDisabled();
  });

  it('share toggles off by default, nothing sent wording', async () => {
    render(<WeatherInside />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    await screen.findByText(/Share a summary, only if you want/);
    expect(await screen.findByLabelText('Share weekly pattern')).not.toBeChecked();
    expect(screen.getByLabelText('Share coping list')).not.toBeChecked();
    expect(screen.getByText(/Nothing is sent from here and nobody is searched/)).toBeTruthy();
  });
});

import { weatherWords } from '@/components/mind/WeatherInside';
describe('affect figma-refine frontend guards', () => {
  it('humaniser never surfaces raw STATE codes', () => {
    expect(weatherWords('STATE unavailable')).not.toMatch(/STATE/);
  });
});

describe('coping card removal asks first', () => {
  it('Remove asks inline; Keep cancels; the second Remove removes', async () => {
    render(<WeatherInside />);
    await screen.findByText(/What tends to come before/);
    const removes = () => lensRun.mock.calls.filter((c: any[]) => c[1] === 'weather-coping-delete').length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(removes()).toBe(0);
    expect(screen.getByRole('alertdialog', { name: 'Remove Step outside for ten minutes?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    await vi.waitFor(() => expect(removes()).toBe(1));
  });
});

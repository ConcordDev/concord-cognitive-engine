/// <reference types="@testing-library/jest-dom/vitest" />
// Redesigned screens driven against their real server code. See helpers/real-server.
import React from 'react';
import { describe, it } from 'vitest';
import { didAll, everyRoom, loadServer } from './helpers/real-server';
import { WeatherInside } from '@/components/mind/WeatherInside';
import { TideStaff } from '@/components/ocean/TideStaff';
import TicklerFile from '@/components/productivity/TicklerFile';
import NightWatchDesk from '@/components/security/NightWatchDesk';
import Spectrograph from '@/components/voice/Spectrograph';
import GlassWall from '@/components/whiteboard/GlassWall';
await loadServer('mentalhealth', 'ocean', 'productivity', 'security', 'voice', 'whiteboard');

describe('redesigned screens against their real server code', () => {
  it('Mind', async () => {
    await everyRoom(<WeatherInside />, 'Weather Inside rooms');
    didAll('weather-checkin', 'weather-coping-helped', 'weather-share-summary');
  }, 60_000);
  it('Ocean', async () => {
    await everyRoom(<TideStaff />, 'Tide Staff rooms');
    didAll('spot-add', 'session-log', 'tide-alert-add', 'staff-export');
  }, 60_000);
  it('Productivity', async () => {
    await everyRoom(<TicklerFile />, 'Productivity rooms');
    didAll('tickler-add', 'habit-create', 'goal-create', 'subtask-toggle', 'tickler-export');
  }, 60_000);
  it('Security', async () => {
    await everyRoom(<NightWatchDesk />, 'Security rooms');
    didAll('camera-add', 'incident-advance', 'nightwatch-patrol-clock', 'rule-evaluate');
  }, 60_000);
  it('Voice', async () => {
    await everyRoom(<Spectrograph />, 'Voice rooms', [[/seconds/i, '100']]);
    didAll('strip-create', 'segment-edit', 'highlight-toggle', 'recording-summary', 'strip-export');
  }, 60_000);
  it('Whiteboard', async () => {
    await everyRoom(<GlassWall />, 'Whiteboard rooms');
    didAll('glass-create', 'glass-version-restore', 'glass-vote', 'glass-timer-start', 'board-duplicate');
  }, 60_000);
});

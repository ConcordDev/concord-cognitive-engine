/// <reference types="@testing-library/jest-dom/vitest" />
// Redesigned screens driven against their real server code. See helpers/real-server.
import React, { useState } from 'react';
import { describe, it } from 'vitest';
import { didAll, everyRoom, loadServer } from './helpers/real-server';
import { Loom } from '@/components/agents/Loom';
import FieldRows from '@/components/agriculture/FieldRows';
import { GreenBar } from '@/components/analytics/GreenBar';
import { LivelyStudio } from '@/components/app-maker/LivelyStudio';
import { Dome } from '@/components/astronomy/Dome';
import Glovebox from '@/components/automotive/Glovebox';
import KneeboardChart from '@/components/aviation/KneeboardChart';
await loadServer('agents', 'agriculture', 'analytics', 'appmaker', 'astronomy', 'automotive', 'aviation', 'space');
const Farm = () => { const [r, set] = useState<React.ComponentProps<typeof FieldRows>['room']>('fields' as never); return <FieldRows room={r} onRoomChange={set} />; };
const Plane = () => { const [r, set] = useState<React.ComponentProps<typeof KneeboardChart>['room']>('chart' as never); return <KneeboardChart room={r} onRoomChange={set} />; };

describe('redesigned screens against their real server code', () => {
  it('Agents', async () => {
    await everyRoom(<Loom />, 'Loom rooms');
    didAll('loom-agent-save', 'loom-run-start', 'loom-schedule-fire', 'loom-step-decide', 'loom-export');
  }, 60_000);
  it('Agriculture', async () => {
    await everyRoom(<Farm />, 'Agriculture rooms');
    didAll('tank-mix-create', 'plan-crop', 'trial-entry-add', 'grain-bins-load', 'grain-bins-unload');
  }, 60_000);
  it('Analytics', async () => {
    await everyRoom(<GreenBar />, 'Green-Bar rooms');
    didAll('event-track', 'retention-report', 'cohort-save', 'alert-evaluate', 'greenbar-export');
  }, 60_000);
  it('App Maker', async () => {
    await everyRoom(<LivelyStudio />, 'App Maker rooms');
    didAll('editorSavePage', 'dataAddRelation', 'workflowSave', 'marketPublish', 'versionRestore');
  }, 60_000);
  it('Sky', async () => {
    await everyRoom(<Dome />, 'Dome rooms');
    didAll('target-add', 'observation-log', 'session-create', 'wishlist-add', 'dome-export');
  }, 60_000);
  it('Automotive', async () => {
    await everyRoom(<Glovebox />, 'Automotive rooms', [[/year/i, '2019'], [/code/i, 'P0300'], [/vin/i, '1HGCM82633A004352'], [/currency/i, 'USD'], [/odometer/i, '42000'], [/url|link/i, 'https://example.org/r.pdf'], [/date/i, '2027-06-10']]);
    didAll('vehicles-create', 'trips-log', 'diagnosticLookup', 'repairEstimate', 'appointments-create');
  }, 60_000);
  it('Aviation', async () => {
    await everyRoom(<Plane />, 'Aviation rooms', [[/tail/i, 'N12345'], [/^from|departure airport|\bfrom\b/i, 'KSFO'], [/\bto\b/i, 'KLAX'], [/ident|icao|stations?|airport/i, 'KSFO'], [/weight/i, '2300'], [/fwd|forward/i, '35'], [/aft/i, '47'], [/arm/i, '40']]);
    didAll('aircraft-add', 'validate-wb', 'perf-takeoff', 'endorsement-add', 'currency-event-add');
  }, 60_000);
});

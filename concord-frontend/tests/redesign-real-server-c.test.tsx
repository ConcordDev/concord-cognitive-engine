/// <reference types="@testing-library/jest-dom/vitest" />
// Redesigned screens driven against their real server code. See helpers/real-server.
import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { answerWith, didAll, everyRoom, loadServer, show } from './helpers/real-server';
import DispatchBoard from '@/components/emergency-services/DispatchBoard';
import CleanersRail from '@/components/fashion/CleanersRail';
import { PrototypeBox } from '@/components/game-design/PrototypeBox';
import EstateBox from '@/components/inheritance/EstateBox';
import Phrasebook from '@/components/linguistics/Phrasebook';
await loadServer('emergencyservices', 'fashion', 'gamedesign', 'inheritance', 'linguistics');
const Dispatch = () => { const [r, set] = useState<React.ComponentProps<typeof DispatchBoard>['room']>('board' as never); return <DispatchBoard room={r} onRoomChange={set} />; };

describe('redesigned screens against their real server code', () => {
  it('Dispatch', async () => {
    await everyRoom(<Dispatch />, 'Public Safety rooms');
    didAll('incident-create-geo', 'incident-status', 'unit-status-advance', 'triageAssess');
  }, 60_000);
  it('Dispatch shows the earthquake feed it was given', async () => {
    answerWith({
      'emergency-services.quakes-list': { count: 1, totalInFeed: 9, source: 'USGS', fetchedAt: '2026-06-15T16:00:00Z', note: 'Past day, 2.5 and up.', quakes: [{ id: 'q1', magnitude: 3.4, place: '12 km W of Ferndale', time: '2026-06-15T15:00:00Z', depthKm: 8 }] },
      'emergency-services.feed': { ingested: 1, skipped: 4, source: 'USGS' },
    });
    show(<Dispatch />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quakes' }));
    fireEvent.click(await screen.findByRole('button', { name: /Fetch USGS quakes/ }));
    expect(await screen.findByText('M3.4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ingest USGS sample/ }));
    expect(await screen.findByText(/1 new, 4 already seen/)).toBeInTheDocument();
  });
  it('Fashion', async () => {
    await everyRoom(<CleanersRail />, 'Fashion rooms', [[/photo/i, 'https://example.org/coat.jpg'], [/currency/i, 'USD']]);
    didAll('item-add', 'outfit-create', 'packing-create', 'wishlist-convert-to-item', 'rail-borrow-return');
  }, 60_000);
  it('Game Design', async () => {
    await everyRoom(<PrototypeBox />, 'Prototype Box rooms');
    didAll('game-create', 'level-paint', 'playtest-record', 'narrative-node-create', 'box-export');
  }, 60_000);
  it('Inheritance', async () => {
    await everyRoom(<EstateBox />, 'Estate box rooms');
    didAll('box_add_document', 'box_add_executor', 'box_record_wishes', 'box_export', 'notify_heir');
  }, 60_000);
  it('Language', async () => {
    await everyRoom(<Phrasebook />, 'Language rooms');
    didAll('phrase-segment-confirm', 'phrase-grade', 'phrase-deck-create', 'phrase-import');
  }, 60_000);
});

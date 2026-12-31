/// <reference types="@testing-library/jest-dom/vitest" />
// Redesigned screens driven against their real server code. See helpers/real-server.
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { answerWith, did, loadServer, settle, show, sound, work } from './helpers/real-server';

import Barograph from '@/components/forecast/Barograph';
import { HouseholdHome } from '@/components/household/HouseholdHome';
import { ImportDeskPanel } from '@/components/import/ImportDeskPanel';
import { InheritanceTools } from '@/components/inheritance/InheritanceTools';
import { LanguageNotebook } from '@/components/linguistics/LanguageNotebook';
import { ArtifactUploader } from '@/components/artifact/ArtifactUploader';
import { PipingProvider } from '@/components/panel-polish';
await loadServer('household', 'homeimprovement', 'diy', 'parenting', 'importdomain', 'inheritance', 'linguistics');

describe('redesigned screens against their real server code', () => {
  it('Household, room by room', async () => {
    for (const room of ['Dashboard', 'Family', 'Meals', 'Chores', 'Home', 'Calendar', 'Budget', 'Emergency', 'Kids', 'Pets']) {
      const { unmount } = show(<HouseholdHome initialRoom={room} />);
      await settle();
      await work([], [[/amount|cost|price|budget/i, '40'], [/phone/i, '555-0100']], undefined, 40);
      unmount();
    }
    sound();
  }, 60_000);

  it('Estate records', async () => {
    for (const tool of ['people', 'wills', 'assets', 'executors', 'probate']) {
      const { container, unmount } = show(<InheritanceTools />);
      await act(async () => { fireEvent.click(container.querySelector(`[data-tool="${tool}"]`)!); });
      await waitFor(() => expect(container.querySelector('.tool-bench-body')).not.toHaveTextContent('Opening…'), { timeout: 5000 });
      await settle();
      await work(['Records'], [[/share|%/i, '50'], [/heir|user id/i, 'person-2'], [/value/i, '1000']], undefined, 30);
      unmount();
    }
    expect(did()).toEqual(expect.arrayContaining(['add_beneficiary', 'author_will', 'add_asset', 'probate_timeline']));
    sound();
  }, 60_000);

  it('Language notebook', async () => {
    show(<PipingProvider><LanguageNotebook /></PipingProvider>);
    await settle();
    await work([], []);
    sound();
  }, 60_000);

  it('Import: a file is read, checked by the server and queued', async () => {
    answerWith({ '/api/ingest/queue': { ok: true, id: 'q1', status: 'completed', imported: 2 } });
    const { container } = show(<ImportDeskPanel />);
    const pick = container.querySelector<HTMLInputElement>('input[type=file][accept*=".json"]')!;
    const file = new File([JSON.stringify([{ name: 'Ada', age: 36 }, { name: 'Ada', age: 36 }, { name: 'Lin', age: 41 }])], 'people.json', { type: 'application/json' });
    await act(async () => { fireEvent.change(pick, { target: { files: [file] } }); });
    await waitFor(() => expect(did()).toEqual(expect.arrayContaining(['inferSchema', 'validateImport'])));
    await settle();
    await work([], [[/key/i, 'name'], [/target/i, 'fullName, years']]);
    expect(did()).toEqual(expect.arrayContaining(['mapFields', 'detectDuplicates']));
    sound();
  }, 60_000);

  it('Import: a dropped file goes in once, asks before going in twice, and an empty one is refused', async () => {
    let queued = 0;
    answerWith({ get '/api/ingest/queue'() { queued++; return { ok: true, id: 'q1', status: 'completed', imported: 1 }; } });
    show(<ImportDeskPanel />);
    const box = () => screen.getByTestId('import-structured-drop');
    const drop = async (text: string) => {
      fireEvent.dragEnter(box()); fireEvent.dragLeave(box());
      await act(async () => { fireEvent.drop(box(), { dataTransfer: { files: [new File([text], 'people.csv', { type: 'text/csv' })] } }); });
      await settle();
    };
    await drop('name,age\nAda,36\n');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Import' })); });
    await settle();
    expect(queued).toBe(1);
    await drop('name,age\nAda,36\n');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Import' })); });
    expect(screen.getByText(/was already imported/)).toBeInTheDocument();
    expect(queued).toBe(1);
    await drop('');
    expect(screen.getByText('The file is empty.')).toBeInTheDocument();
  });
});

describe('uploading a file', () => {
  const pick = async (box: HTMLElement, ...files: File[]) => { await act(async () => { fireEvent.change(box.querySelector('input[type=file]')!, { target: { files } }); }); await settle(); };
  const a = new File(['one'], 'a.txt', { type: 'text/plain' }), b = new File(['two'], 'b.txt');

  it('sends every file when several are allowed, and only the first when not', async () => {
    const sent: string[] = [], done = vi.fn();
    vi.stubGlobal('fetch', async (_u: string, o: { headers: Record<string, string> }) => { sent.push(`${o.headers['X-Filename']} ${o.headers['Content-Type']}`); return { ok: true, json: async () => ({ ok: true, dtuId: `d${sent.length}` }) }; });
    const many = show(<ArtifactUploader lens="art" multi onUploadComplete={done} />);
    await pick(many.container, a, b);
    expect(sent).toEqual(['a.txt text/plain', 'b.txt application/octet-stream']);
    expect(done.mock.calls).toEqual([['d1'], ['d2']]);
    many.unmount();
    const one = show(<ArtifactUploader lens="art" compact onUploadComplete={done} />);
    await pick(one.container, a, b);
    expect(sent).toHaveLength(3);
  });

  it('a dropped file goes too, and a refusal is shown in the server’s words', async () => {
    const done = vi.fn();
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 413, json: async () => ({ error: 'That file is too large.' }) }));
    show(<ArtifactUploader lens="art" onUploadComplete={done} />);
    const box = screen.getByTestId('artifact-drop');
    fireEvent.dragOver(box); fireEvent.dragLeave(box);
    await act(async () => { fireEvent.drop(box, { dataTransfer: { files: [a] } }); });
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('That file is too large.');
    expect(done).not.toHaveBeenCalled();
  });
});

describe('Forecast', () => {
  it('loading the world that is already open refreshes it', async () => {
    show(<Barograph />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load world' }));
    expect(await screen.findByRole('navigation', { name: 'Forecast rooms' })).toBeInTheDocument();
  });

  // The world model needs a running world, so its answers are fixed here.
  const hourly = Array.from({ length: 24 }, (_, i) => ({ hour_offset: i, clock_hour: (9 + i) % 24, temperature_c: 10 + (i % 6), humidity_pct: 70 - i, confidence: 0.9 - i * 0.03 }));
  const weather = { kind: 'rain', confidence: 0.72, temperature_c: 11, humidity_pct: 81 };
  const done = { ok: true };
  const f = (m: Record<string, unknown>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [`forecast.${k}`, v]));

  it('every room works', async () => {
    answerWith(f({
      recent: { ok: true, forecast: { window_hours: 24, weather, ecology: { trend: 'steady', ecosystem_score: 62 }, drift: { likely_kind: 'rain', severity: 'moderate' }, events: [{ kind: 'storm_cell', summary: 'Cell crosses the hub', confidence: 0.6, eta_hours: 5 }], factions: [] } },
      hourly: { ok: true, breakdown: hourly, base: null }, multiDay: { ok: true, outlook: [{ day_index: 0, date_ts: 1794000000, weather }] },
      regional: { ok: true, regions: [{ id: 'hub', name: 'Hub', hasData: true, weather }] },
      baroDecision: { ok: true, decision: { umbrella: { answer: 'Yes', basis: 'Rain' }, dryWindow: null, confidence: { now: 0.9, later: 0.3, words: 'Less certain later' } } },
      accuracy: { ok: true, summary: { sample_count: 4, kind_accuracy: 0.75, mean_temp_error_c: 2.1 }, comparisons: [] },
      archive: { ok: true, count: 1, entries: [{ composed_at: 1794000000, weather_kind: 'rain', temperature_c: 11, humidity_pct: 81, ecosystem_score: 62, drift_kind: 'rain', event_count: 1 }], trend: [{ temperature_c: 10 }, { temperature_c: 12 }] },
      listAlerts: { ok: true, subscriptions: [{ id: 'a1', kind: 'weather', minConfidence: 0.6, weatherKinds: ['rain'], lastFiredAt: null }] },
      baroBoard: { ok: true, places: [{ id: 'p1', name: 'Home field', lat: 41.7, lon: -73.93 }], snapshots: [], observations: [], pairs: [], comparisonSummary: { paired: 0, meanTempAbsErrorC: null, basis: 'Small sample' } },
      realWeather: { ok: false, status: 'unavailable', reason: 'provider timeout' },
      compose: { ok: true, forecast: { weather } }, checkAlerts: { ok: true, triggered: [] }, subscribeAlert: done, updateAlert: done, unsubscribeAlert: done, baroPlaceSave: done, baroPlaceDelete: done, baroSnapshotSave: done, baroObservationAdd: done, baroCalendar: done, baroExport: { ok: true, export: {} },
    }));
    show(<Barograph />);
    const nav = await screen.findByRole('navigation', { name: 'Forecast rooms' });
    const rooms = Array.from(nav.querySelectorAll('button'));
    for (const b of rooms) { await act(async () => { fireEvent.click(b); }); await settle(); await work(rooms.map((r) => r.textContent || ''), [[/temp/i, '12'], [/date/i, '2027-06-10']]); }
    expect(await screen.findByRole('navigation', { name: 'Forecast rooms' })).toBeInTheDocument();
    sound();
  }, 60_000);
});

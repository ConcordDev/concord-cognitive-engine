/**
 * The browser half of the safety fixes from the 2026-12-25 walk: what a person
 * actually sees. The server half is server/tests/safe-answers.test.js.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const lensRun = vi.fn();
const runDomain = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } }, api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));

import * as web from '@/lib/aviation/flight-category';
// @ts-expect-error plain JS module, no types
import * as srv from '../../server/lib/flight-category.js';
import { WeatherOpsCard } from '@/components/aviation/aviation-cards';
import { WeatherOpsEditor } from '@/components/aviation/aviation-editors';
import { CrisisCard, FIRST_LINES } from '@/components/mental-health/CrisisCard';
import { DailyJournal } from '@/components/daily/DailyJournal';
import { JournalStudio as DailyStudio } from '@/components/daily/JournalStudio';
import { RfEntriesPanel } from '@/components/reflection/RfEntriesPanel';
import { RfEntryDetailModal } from '@/components/reflection/RfEntryDetailModal';
import { EarthquakeList } from '@/components/geology/EarthquakeList';

const CARD = { role: 'alertdialog', name: 'Support is available' } as const;
const ok = (result: unknown) => ({ data: { ok: true, result } });

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, a: string) => {
    if (a === 'entry-create' || a === 'entry-update') return ok({ entry: { id: 'e1', date: '2026-12-25', title: '', text: 'x', body: 'x', mood: null, tags: [] }, riskFlag: true });
    if (a === 'entry-detail') return ok({ entry: { id: 'e1', date: '2026-12-25', title: '', text: 'x', mood: null, tags: [], media: [], photos: [] } });
    return ok({ entries: [], journals: [], templates: [], tags: [] });
  });
});

describe('flight category', () => {
  const METARS: Array<[string, string]> = [
    ['KSFO 221456Z 00000KT 1/4SM FG VV002 12/12 A3001', 'LIFR'],
    ['KSFO 221456Z 00000KT M1/4SM FG OVC001 12/12 A3001', 'LIFR'],
    ['KBOS 221456Z 09010KT 1 1/2SM BR OVC008 08/07 A2990', 'IFR'],
    ['KBOS 221456Z 09010KT 5SM BR BKN040 08/07 A2990', 'MVFR'],
    ['KJFK 221456Z 27015G25KT 10SM FEW250 08/M04 A3012 RMK AO2 OVC002', 'VFR'],
    ['EGLL 221450Z 24010KT CAVOK 08/04 Q1012', 'VFR'],
    ['EGLL 221450Z 24010KT 0800 FG OVC002 08/08 Q1012', 'LIFR'],
    ['KXYZ 221456Z AUTO 27015KT 08/M04 A3012', 'UNK'],
    ['', 'UNK'],
  ];
  it('reads real METAR shapes the same in the browser and on the server', () => {
    for (const [raw, want] of METARS) {
      for (const m of [web, srv]) {
        const r = m.readMetar(raw);
        expect(m.flightCategory(r.visibilitySM, r.ceilingFt), raw).toBe(want);
      }
    }
  });
  it('agrees with the server on every pair of numbers, including missing ones', () => {
    for (const vis of [null, 0, 0.5, 1, 2.9, 3, 5, 5.1, 10]) {
      for (const ceil of [null, 0, 499, 500, 999, 1000, 3000, 3001, Infinity]) {
        expect(web.flightCategory(vis, ceil)).toBe(srv.flightCategory(vis, ceil));
      }
    }
    for (const v of ['10+', 'P6SM', '1/2', '1 1/2', 'M1/4', 'abc', '', '1 2', '1/0', -1, NaN]) {
      expect(web.parseVisibilitySM(v)).toBe(srv.parseVisibilitySM(v));
    }
    expect(web.NOT_A_BRIEFING).toBe(srv.NOT_A_BRIEFING);
  });
  const item = (data: Record<string, unknown>) => ({ id: 'w', title: 'KPOU', data, meta: {} }) as never;
  it('a record saved as VFR at 1 SM and 400 ft shows LIFR', () => {
    render(<WeatherOpsCard item={item({ stationId: 'KPOU', visibility: 1, ceiling: 400, flightCategory: 'VFR' })} onOpen={() => {}} />);
    expect(screen.getByText('LIFR')).toBeInTheDocument();
    expect(screen.queryByText('VFR')).toBeNull();
    expect(screen.getByText(web.NOT_A_BRIEFING)).toBeInTheDocument();
  });
  it('a record with no numbers says unknown and never "CLR"', () => {
    render(<WeatherOpsCard item={item({ stationId: 'KPOU', flightCategory: 'VFR' })} onOpen={() => {}} />);
    expect(screen.getByText('Category unknown')).toBeInTheDocument();
    expect(screen.queryByText('CLR')).toBeNull();
  });
  it('the form works the category out and keeps an emptied box empty, not zero', () => {
    const setField = vi.fn();
    render(<WeatherOpsEditor form={{ visibility: 10, ceiling: 800 }} setField={setField} />);
    expect(screen.getByLabelText('Flight category')).toHaveTextContent('IFR');
    fireEvent.change(screen.getByPlaceholderText('25000'), { target: { value: '' } });
    expect(setField).toHaveBeenCalledWith('ceiling', undefined);
    fireEvent.change(screen.getByPlaceholderText('10'), { target: { value: '0.25' } });
    expect(setField).toHaveBeenCalledWith('visibility', 0.25);
  });
});

describe('support card', () => {
  it('the built-in lines match the server list', () => {
    const src = readFileSync(resolve(__dirname, '../../server/domains/mentalhealth.js'), 'utf8');
    for (const l of Object.values(FIRST_LINES)) {
      expect(src).toContain(`primary: { name: "${l.name}", phone: "${l.phone}"`);
    }
  });
  it('shows a number even when the server is down', async () => {
    lensRun.mockRejectedValue(new Error('offline'));
    render(<CrisisCard onDismiss={() => {}} />);
    expect(screen.getByRole('link', { name: /Call 988/ })).toBeInTheDocument();
    await waitFor(() => expect(lensRun).toHaveBeenCalled());
    expect(screen.getByRole('link', { name: /Call 988/ })).toBeInTheDocument();
  });
  it("puts the person's own safety plan before the phone lines", async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => (a === 'safety-plan-get' ? ok({ plan: { sections: { people: ['Call Sam'] } }, sections: [{ key: 'people', label: 'People' }] }) : ok({})));
    render(<CrisisCard onDismiss={() => {}} />);
    const plan = await screen.findByTestId('crisis-card-plan');
    const call = screen.getByRole('link', { name: /Call 988/ });
    expect(plan.compareDocumentPosition(call) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Daily journal: saves with no mood nobody picked, then offers support', async () => {
    render(<DailyJournal />);
    fireEvent.change(await screen.findByPlaceholderText('What happened today?'), { target: { value: 'everything feels hopeless' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByRole(CARD.role, { name: CARD.name })).toBeInTheDocument();
    const input = lensRun.mock.calls.find((c) => c[1] === 'entry-create')?.[2] as { mood?: number };
    expect(input.mood).toBeUndefined();
  });
  it('Daily studio: same', async () => {
    render(<DailyStudio />);
    fireEvent.change(await screen.findByPlaceholderText('What happened today?'), { target: { value: 'everything feels hopeless' } });
    fireEvent.click(screen.getByRole('button', { name: /save entry/i }));
    expect(await screen.findByRole(CARD.role, { name: CARD.name })).toBeInTheDocument();
    const input = lensRun.mock.calls.find((c) => c[1] === 'entry-create')?.[2] as { mood?: number };
    expect(input.mood).toBeUndefined();
  });
  it('Reflection entries and the entry window offer it too', async () => {
    const { container, unmount } = render(<RfEntriesPanel onChange={() => {}} />);
    await waitFor(() => expect(container.querySelector('textarea')).toBeTruthy());
    fireEvent.change(container.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'everything feels hopeless' } });
    fireEvent.click(screen.getByRole('button', { name: /save entry|add entry|save/i }));
    expect(await screen.findByRole(CARD.role, { name: CARD.name })).toBeInTheDocument();
    unmount();
    const modal = render(<RfEntryDetailModal entryId="e1" onClose={() => {}} onChange={() => {}} />);
    await waitFor(() => expect(modal.container.querySelector('textarea')).toBeTruthy());
    fireEvent.change(modal.container.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'everything feels hopeless' } });
    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
    expect(await screen.findByRole(CARD.role, { name: CARD.name })).toBeInTheDocument();
  });
});

it('a quake flagged for tsunami information says it is not a warning', async () => {
  runDomain.mockResolvedValue(ok({ events: [{ id: 'q', magnitude: 4.1, place: 'Yakutat', time: null, tsunami: true, longitude: 0, latitude: 0, depthKm: 5 }], count: 1 }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EarthquakeList /></QueryClientProvider>);
  const btn = screen.queryAllByRole('button')[0];
  if (btn && !screen.queryByText(/This is not a warning/)) fireEvent.click(btn);
  expect(await screen.findByText(/This is not a warning/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'check tsunami.gov' })).toHaveAttribute('href', 'https://www.tsunami.gov');
});

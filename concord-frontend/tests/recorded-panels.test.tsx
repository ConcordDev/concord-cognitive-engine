/**
 * The ordinary panels, pressed the way a person presses them: every field
 * filled, every button tried, against answers a real Concord server gave.
 * Then again with every request refused, and again with the network gone.
 *
 * A panel must never break the page, never print a hole ("undefined gwei"),
 * and never take a press, fail, and say nothing. Working tools must not publish
 * or message anybody either.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { visit, type Mode } from './helpers/recorded-answers';
import { KeyboardProvider } from '@/lib/keyboard';
import { EstateProvider } from '@/components/inheritance/EstateContext';
import { FarmDeskProvider } from '@/components/agriculture/FarmDeskContext';
import { FRONTIER_ENGINES } from '@/lib/frontier-engines';

vi.mock('@react-three/fiber', () => ({ Canvas: () => <div data-testid="webgl" />, useThree: () => ({ gl: {}, scene: {}, camera: {} }) }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null, ContactShadows: () => null, Grid: () => null, Bounds: () => null, Center: () => null, Environment: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));

const PANELS = [
  'accounting/AccountingActionPanel',
  'admin/AccessPanel',
  'admin/AuditPanel',
  'agents/AgentRuntime',
  'agents/FleetPanel',
  'agriculture/AgricultureActionPanel',
  'agriculture/RecordsPanel',
  'astronomy/AstronomyActionPanel',
  'atlas/AtlasActionPanel',
  'atlas/DistanceMatrixPanel',
  'atlas/RegionStatsTool',
  'audit/AuditActionPanel',
  'automotive/AutomotiveActionPanel',
  'calendar/ScheduleAnalyzer',
  'commonsense/CommonsenseActionPanel',
  'conkay/designs/StlViewer',
  'cri/CrisisActionPanel',
  'crypto/CryptoActionPanel',
  'eco/ObservationFeed',
  'eco/WeatherPanel',
  'economy/BountiesAndFutures',
  'electrical/MaterialPriceList',
  'electrical/OneLineDiagram',
  'emergency-services/EmergencyServicesActionPanel',
  'energy/EiaPanel',
  'energy/EnergyActionStack',
  'environment/AirQualityActionStack',
  'environment/EnviroPanel',
  'expert-mode/AnswerActionPanel',
  'fashion/FashionResalePanel',
  'finance/FinanceActionPanel',
  'frontier/panels/SafetyEnvelopePanel',
  'game/GameDesignLab',
  'geology/StratigraphicColumnPanel',
  'healthcare/HealthcareActionPanel',
  'household/HouseholdActionPanel',
  'inheritance/WillsPanel',
  'insurance/InsuranceActionPanel',
  'landscaping/PermitReferencePanel',
  'landscaping/ProLandscape',
  'manufacturing/ManufacturingActionPanel',
  'marketing/MarketingActionPanel',
  'marketplace/StatsPanel',
  'neuro/NeuroActionPanel',
  'observe/ObserveActionPanel',
  'ocean/NoaaStationExplorer',
  'ops/OpsActionPanel',
  'pharmacy/RxMedicationsPanel',
  'photography/EditingPanel',
  'physics/PhysicsActionPanel',
  'plumbing/CodeReferencePanel',
  'questmarket/QuestBoard',
  'realestate/RealEstateActionPanel',
  'retail/RetailActionPanel',
  'robotics/RoboticsActionPanel',
  'security/ThreatVulnPanel',
  'services/RevenueRetentionPanel',
  'sim/SimConsole',
  'sports/ActivityActionPanel',
  'supplychain/SupplyChainActionPanel',
  'tournaments/TournamentDetailPanel',
  'wallet/WalletActionPanel',
];

interface Setup { props?: Record<string, unknown>; around?: (el: ReactElement) => ReactNode; fields?: [RegExp, string][]; skip?: RegExp; answers?: Record<string, unknown>; reopen?: RegExp }

const MONTHS = [{ period: '2026-03', priceCentsPerKwh: 16.4 }, { period: '2026-02', priceCentsPerKwh: 16.1 }];
const RATES = { state: 'CA', sector: 'RES', latest: MONTHS[0], yearOverYearChangePct: 2.4, monthlySeries: MONTHS };
const AIR = { observations: [{ dateObserved: '2026-06-15', hourObserved: 9, reportingArea: 'San Francisco', stateCode: 'CA', parameterName: 'PM2.5', aqi: 42, category: 'Good' }] };
const keys = (el: ReactElement) => <KeyboardProvider>{el}</KeyboardProvider>;
const RUN = { id: 'r1', agentId: 'a1', agentName: 'Scout', goal: 'Sum the week', status: 'completed', stoppedReason: 'done', stepCount: 1, totalLatencyMs: 40, totalTokens: 120, startedAt: '2026-06-14T10:00:00Z', finishedAt: '2026-06-14T10:00:01Z', steps: [{ index: 0, tool: 'notes', toolKind: 'lens', input: 'week', output: { found: 3 }, latencyMs: 40, tokens: 120, status: 'ok', ts: '2026-06-14T10:00:00Z' }] };
const entrant = (id: string, seed: number) => ({ id, name: `Team ${id}`, seed, rating: 1200, checkedIn: seed === 1, eliminated: seed === 2, roster: ['Ada'] });

/** What a panel needs before it can be used, and answers for the outside sources a test server cannot reach. */
const SETUP: Record<string, Setup> = {
  AgentRuntime: { props: { agents: [{ id: 'a1', name: 'Scout' }, { id: 'a2', name: 'Editor' }] }, answers: {
    'agents.listRuns': { runs: [RUN], total: 1 }, 'agents.startRun': { run: RUN }, 'agents.getRun': { run: RUN },
    'agents.listGraphs': { graphs: [{ id: 'g1', name: 'Weekly', nodes: [{ id: 'n1', agentId: 'a1', label: 'Scout', role: 'gather' }, { id: 'n2', agentId: 'a2', label: 'Editor', role: 'write' }], edges: [{ from: 'n1', to: 'n2', label: 'notes' }], createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z' }], total: 1 },
    'agents.listSchedules': { schedules: [{ id: 's1', agentId: 'a1', agentName: 'Scout', kind: 'interval', spec: '60', goal: 'Sum the week', enabled: true, createdAt: '2026-06-01T00:00:00Z', lastFiredAt: null, fireCount: 0 }], total: 1, runner: { on: false, minIntervalMinutes: 15, maxRunsPerDay: 24 } },
    'agents.getThread': { thread: { agentId: 'a1', agentName: 'Scout', createdAt: null, messages: [{ id: 'm1', role: 'user', text: 'Hello', ts: '2026-06-14T10:00:00Z' }] } },
    'agents.getBudget': { budget: { agentId: 'a1', tokenLimit: 1000, costPer1k: 0, enforce: true, tokensUsed: 120, updatedAt: '2026-06-14T10:00:00Z' }, remaining: 880, pctUsed: 12, estimatedCost: 0, exceeded: false } } },
  AirQualityActionStack: { fields: [[/./, '94103']], answers: { 'environment.airnow-current': AIR } },
  AnswerActionPanel: { props: { query: 'Why is the sky blue?', answer: 'Rayleigh scattering [1].', provider: 'own key', model: 'any', sources: [{ idx: 1, id: 'dtu_1', title: 'Light in air', creatorId: 'u1', scope: 'public' }] } },
  EiaPanel: { answers: { 'energy.eia-electricity-rates': RATES, 'energy.eia-generation-mix': { region: 'US', mix: [{ fuel: 'Gas', mwh: 60, sharePct: 60 }, { fuel: 'Wind', mwh: 40, sharePct: 40 }], totalMWh: 100 } } },
  EditingPanel: { answers: { 'photography.photo-list': { photos: [{ id: 'p1', title: 'Harbour', develop: { exposure: 1 } }] }, 'photography.preset-list': { presets: [{ id: 's1', name: 'Dusk', adjustments: { contrast: 5 } }] }, 'photography.mask-list': { masks: [{ id: 'm1', name: 'Sky', kind: 'gradient', adjustments: {} }] } } },
  EnergyActionStack: { answers: { 'energy.eia-electricity-rates': RATES } },
  EnviroPanel: { answers: { 'environment.airnow-current': AIR, 'environment.epa-superfund-search': { sites: [] }, 'environment.usgs-water-realtime': { readings: [] }, 'environment.noaa-climate-stations': { stations: [] } } },
  FashionResalePanel: { props: { onChange: () => {} }, answers: {
    'fashion.declutter-suggestions': { flagged: [{ id: 'g1', name: 'Wool coat', category: 'outerwear', brand: 'Acme', cost: 200, timesWorn: 1, reasons: ['Worn once'], resaleEstimate: 80, listed: false }], potentialResale: 80, tooNew: 1 },
    'fashion.resale-listings': { listings: [{ id: 'g2', name: 'Boots', category: 'shoes', askingPrice: 40, channel: 'local', condition: 'good', note: null }], totalAsking: 40 } } },
  FleetPanel: { around: keys, reopen: /^all$/ },
  SimConsole: { around: keys, reopen: /^Scenarios$/ },
  GameDesignLab: { reopen: /^Balance Calculators$/ },
  ManufacturingActionPanel: { fields: [[/planned/i, '480'], [/downtime/i, '30'], [/cycle/i, '1'], [/total/i, '400'], [/good/i, '390'],
    [/incidentstext/, '{"hoursWorked":200000,"incidents":[{"type":"laceration","oshaRecordable":true}]}'], [/jobstext/, '{"workOrders":[{"id":"WO-1","priority":1,"dueDate":"2026-07-01"}]}']] },
  InsuranceActionPanel: { reopen: /^Tools$/ },
  QuestBoard: { props: { kind: 'quest' }, answers: { 'questmarket.listQuests': { allTags: ['maps'], quests: [
    { id: 'q1', kind: 'quest', title: 'Map the pier', description: 'Walk it', reward: 0, difficulty: 'easy', tags: ['maps'], maxClaimants: 2, posterName: 'Ada', isMine: true, status: 'open', claimCount: 0, myClaimStatus: null, myClaimId: null, guildId: null, createdAt: '2026-06-01T00:00:00Z' },
    { id: 'q2', kind: 'quest', title: 'Count the gulls', description: 'All of them', reward: 0, difficulty: 'hard', tags: [], maxClaimants: 1, posterName: 'Bo', isMine: false, status: 'open', claimCount: 0, myClaimStatus: null, myClaimId: null, guildId: null, createdAt: '2026-06-01T00:00:00Z' }] } } },
  RecordsPanel: { props: { kind: 'fields' }, around: (el) => <FarmDeskProvider>{el}</FarmDeskProvider> },
  RegionStatsTool: { fields: [[/name/i, 'North shore']] },
  RetailActionPanel: { fields: [
    [/productstext/, '{"products":[{"sku":"A1","name":"Mug","onHand":2,"reorderPoint":10,"dailyUsage":1,"leadTimeDays":7}]}'],
    [/dealstext/, '{"deals":[{"name":"Cafe","value":900,"probability":50,"stage":"quote"}]}'], [/incidentstext/, '{"incidents":[{"id":"i1","responseMinutes":30,"slaMinutes":60}]}'], [/aov|freqyr|span-yr|cac/, '12']] },
  RoboticsActionPanel: { fields: [
    [/joint/i, '[{"name":"base","length":300,"angle":30},{"name":"elbow","length":200,"angle":45}]'], [/waypoint/i, '[{"x":0,"y":0,"z":0},{"x":100,"y":50,"z":0}]'],
    [/sensor.*json|sensors/i, '[{"name":"lidar","value":10,"confidence":90},{"name":"sonar","value":11,"confidence":60}]'], [/ Wh?$| W /, '20']] },
  RxMedicationsPanel: { props: { onChange: () => {} } },
  SafetyEnvelopePanel: { around: keys, props: { engine: FRONTIER_ENGINES.find((e) => e.id === 'safety-envelope') } },
  StatsPanel: { answers: { 'marketplace.analytics-by-listing': { listings: [{ listingId: 'l1', title: 'A long name for one listing', status: 'active', views: 10, orders: 2, revenueUsd: 30, conversionRatePct: 20 }] } } },
  StlViewer: { props: { url: 'http://127.0.0.1:1/none.stl' } },
  SupplyChainActionPanel: { fields: [
    [/order.*\|/i, 'PO-1 | Acme | 2026-06-01 | 2026-06-08'], [/demand.*\|/i, 'Bolts | 5 | 7 | 40 | 25 | 1'], [/quality.*\|/i, 'Acme | 90 | 95 | 70 | 80']] },
  TournamentDetailPanel: { props: { busy: false, run: async () => null, onRefresh: () => {}, t: {
    id: 't1', title: 'Friday bracket', game: 'Chess', format: 'single_elimination', mode: 'solo', teamSize: 1, status: 'in_progress', maxEntrants: 8, prizePoolCc: 0, payoutSplit: [100], swissRounds: 0,
    startsAt: 1781539200000, checkinOpensAt: null, shareSlug: 'friday', createdAt: 1781539200000, completedAt: null, winnerId: null, entrants: [entrant('a', 1), entrant('b', 2)],
    matches: [{ id: 'm1', bracket: 'main', round: 1, slotIndex: 0, aId: 'a', bId: 'b', scoreA: 0, scoreB: 0, winnerId: null, status: 'pending' }],
    standings: [{ rank: 1, entrantId: 'a', name: 'Team a', wins: 1, losses: 0, scoreFor: 2, scoreAgainst: 1, diff: 1 }], payouts: [], locked: false, log: [{ at: 1781539200000, msg: 'Started' }] } } },
  WalletActionPanel: { fields: [[/holdings/i, 'BTC 0.5 60000'], [/transactions/i, 'Coffee 4.50 2026-05-02\nGroceries 60 2026-06-02'], [/budget/i, 'food 400']] },
  WillsPanel: { around: (el) => <EstateProvider>{el}</EstateProvider> },
};

const HOLE = /\bundefined\b|\bNaN\b|\[object Object\]|\bInfinity\b/;

async function open(file: string, mode: Mode) {
  const name = file.split('/').pop()!;
  const mod = (await import(/* @vite-ignore */ `../components/${file}.tsx`)) as Record<string, ComponentType<Record<string, unknown>>>;
  const Panel = mod[name] ?? mod.default;
  const { props, around = (el: ReactElement) => el, ...opts } = SETUP[name] ?? {};
  return { name, seen: await visit(name, <>{around(<Panel {...props} />)}</>, mode, opts) };
}

afterEach(() => { window.history.replaceState(null, '', '/'); });

describe('every ordinary panel', () => {
  it.each(PANELS)('%s works, and says so when it cannot', async (file) => {
    for (const mode of ['recorded', 'refused', 'offline'] as const) {
      const { name, seen } = await open(file, mode);
      expect({ mode, crashes: seen.crashes, holes: seen.text.split('\n').filter((l) => HOLE.test(l)).map((l) => l.match(/.{0,40}\b(undefined|NaN|Infinity)\b.{0,20}/)?.[0]) }).toEqual({ mode, crashes: [], holes: [] });
      if (mode !== 'recorded') expect({ mode, silent: seen.silent }).toEqual({ mode, silent: [] });
      if (/ActionPanel$/.test(name)) {
        expect(seen.labels.filter((l) => /^(publish|dm|send (a )?dm)\b/i.test(l))).toEqual([]);
        expect(seen.sent.filter((s) => /publish|social\.(dm|post)|messages?\/send/i.test(`${s.url} ${s.body.domain}.${s.body.name ?? s.body.action}`))).toEqual([]);
      }
    }
  }, 60_000);
});

/**
 * The Policy Folder, used as a person would, against the real server actions.
 * Its honesty rules are pinned here too: records only, no selling, pricing,
 * advice or claim filing, and an unwritten stretch is never called uninsured.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

type Handler = (ctx: unknown, artifact: unknown, params: unknown) => unknown;
const actions = vi.hoisted(() => new Map<string, unknown>());
const net = vi.hoisted(() => ({ down: false }));
vi.mock('../../server/lib/ssrf-guard.js', () => ({ validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }), fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); } }));
vi.mock('../../server/lib/email-service.js', () => ({ sendEmail: async () => ({ ok: false }), emailConfigured: () => false }));
vi.mock('next/font/google', () => { const f = () => ({ variable: 'f' }); return { Reddit_Sans: f, Cousine: f }; });
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (d: string, n: string, i?: unknown) => {
    if (net.down) throw new Error('No connection.');
    return { data: JSON.parse(JSON.stringify(await (actions.get(`${d}.${n}`) as Handler)({ actor: { userId: 'u1' }, userId: 'u1' }, { data: {} }, i || {}))) };
  }),
}));

// @ts-expect-error the server domains are plain JavaScript
import registerInsurance from '../../server/domains/insurance.js';
// @ts-expect-error the server domains are plain JavaScript
import registerCalendar from '../../server/domains/calendar.js';
// @ts-expect-error the server domains are plain JavaScript
import registerAutomotive from '../../server/domains/automotive.js';
// @ts-expect-error the server libraries are plain JavaScript
import { createMediaDTU, getMediaDTU } from '../../server/lib/media-dtu.js';
import PolicyFolder, { ROOMS, type Room } from '@/components/insurance/PolicyFolder';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = async (n: string, input: unknown = {}, d = 'insurance') => { const r = await (actions.get(`${d}.${n}`) as Handler)({ actor: { userId: 'u1' }, userId: 'u1' }, { data: {} }, input) as any; if (!r.ok) throw new Error(r.message || r.error); return r.result; };
const folder = () => call('folder-summary');
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const g = globalThis as Record<string, any>;
beforeEach(() => {
  actions.clear(); net.down = false;
  g._concordSTATE = { dtus: new Map() }; g._concordSaveStateDebounced = () => {}; g.__concordLensActions = actions;
  const reg = (d: string, n: string, f: unknown) => actions.set(`${d}.${n}`, f);
  registerInsurance(reg); registerCalendar(reg); registerAutomotive(reg);
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  g.fetch = vi.fn(async (url: string, init: any) => {
    if (init?.method === 'DELETE') { g._concordSTATE.dtus.delete(url.split('/').pop()); return { ok: true, json: async () => ({ ok: true }) }; }
    const q = new URL(url, 'http://x').searchParams;
    expect(q.get('privacy')).toBe('private');
    return { ok: true, status: 200, json: async () => createMediaDTU(g._concordSTATE, { authorId: 'u1', title: q.get('title'), mediaType: q.get('mediaType'), mimeType: init.body.type, fileSize: init.body.size || 1, originalFilename: q.get('filename'), privacy: 'private' }) };
  });
});

const policy = (more = {}) => call('policy-add', { carrier: 'Oak Mutual', policyNumber: 'OAK-1', kind: 'home', effectiveDate: day(-345), renewalDate: day(20), annualPremium: 1200, premiumEvery: 'monthly', claimsPhone: '0800 111', ...more }).then((r) => r.policy);
function Open({ at = 'cover' }: { at?: Room }) { const [room, setRoom] = useState<Room>(at); return <PolicyFolder room={room} onRoomChange={setRoom} />; }
const open = async (at?: Room) => { const v = render(<Open at={at} />); await screen.findByRole('navigation', { name: 'Insurance rooms' }); return v; };
const btn = (name: string | RegExp, i = 0) => screen.getAllByRole('button', { name })[i];
const press = async (name: string | RegExp, i = 0) => { await waitFor(() => expect(btn(name, i)).not.toBeDisabled()); fireEvent.click(btn(name, i)); };
const type = (label: string | RegExp, value: string, box: { getAllByLabelText: typeof screen.getAllByLabelText } = screen) => fireEvent.change(box.getAllByLabelText(label)[0], { target: { value } });
const said = (t: string | RegExp) => waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(t));
const refused = (t: string | RegExp) => waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(t));
const drop = (box: HTMLElement, ...files: File[]) => fireEvent.change(within(box).getByLabelText('Choose files'), { target: { files } });
const pdf = () => new File(['%PDF'], 'schedule.pdf', { type: 'application/pdf' });
const photo = () => new File(['x'], 'damage.png', { type: 'image/png' });
const sheet = (name: string | RegExp) => screen.getByRole('region', { name });

describe('Policy Folder: what it promises', () => {
  it('says it is a record and offers nothing to buy, quote or pay, in every room', async () => {
    await policy();
    await open();
    expect(screen.getByText(/Your own records, not advice\. Concord does not sell insurance or send claims to an insurer\./)).toBeInTheDocument();
    for (const [, word] of ROOMS) {
      await press(new RegExp(`^${word}`));
      expect(screen.queryByRole('button', { name: /quote|buy|checkout|pay now|get covered|file claim/i })).toBeNull();
      expect(screen.queryByText(/uninsured|you are covered|likely to be approved|expected payout/i)).toBeNull();
    }
  });

  it('tells written cover, an empty stretch and a policy that has not begun apart, and its dates agree', async () => {
    await policy(); await policy({ carrier: 'Later Co', policyNumber: 'T-1', kind: 'travel', effectiveDate: day(3), renewalDate: day(200) }); await policy({ carrier: 'Dateless', policyNumber: 'D-1', kind: 'life', effectiveDate: null, renewalDate: null });
    await open();
    expect(screen.getByText(/No policy written down, check your papers/)).toBeInTheDocument();
    expect(screen.getAllByText('Renews in 20 days').length).toBeGreaterThan(0);
    expect((await folder()).nextRenewal.renewalDate).toBe(day(20));
    expect(screen.getByText(/Dateless needs its start and renewal dates/)).toBeInTheDocument();
    await press('Year after'); await press('Year before');
    await press(/^Policies/);
    expect(screen.getByRole('button', { name: /Later Co/ })).toHaveTextContent('Not yet started');
  });

  it('is listed as a real workspace with no advice or quote actions', () => {
    const m = LENS_MANIFESTS.find((x: any) => x.domain === 'insurance') as any;
    expect(m.dataTier).toBe('REAL_WORKSPACE');
    expect(m.actions.join(' ')).not.toMatch(/coverageGap|riskScore|fraud|quote|benefitComparison|renewalForecast|lossRun/);
    expect(m.emptyState.caption).toMatch(/not advice/);
    for (const a of m.actions) expect(actions.has(`insurance.${a}`), a).toBe(true);
  });
});

describe('Policy Folder: policies', () => {
  it('starts an empty folder with the first policy and keeps every field', async () => {
    await open();
    type('Insurer', 'Oak Mutual'); type('Policy number', 'OAK-1'); type('Kind', 'home'); type('Starts', day(-100)); type('Renews or ends', day(265)); type('Premium for a year', '1200'); type('You pay', 'monthly'); type('Claims phone', '0800 111');
    await press('Add a cover'); type('Cover 1', 'Fire'); type('Limit for cover 1', '250000');
    await press('Add policy'); await said('Oak Mutual added');
    expect((await folder()).policies[0]).toMatchObject({ carrier: 'Oak Mutual', premiumEvery: 'monthly', claimsPhone: '0800 111', covers: [{ label: 'Fire', limit: 250000 }] });
    type('Show amounts in', 'GBP'); await said('GBP');
    expect(screen.getByText('£1,200 a year, £100 a month')).toBeInTheDocument();
  });

  it('edits, says why a bad edit is refused, copies, downloads and deletes', async () => {
    await policy(); const writeText = vi.fn(async () => {}); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await open('policies');
    await press('Copy details'); await said('copied'); expect(writeText).toHaveBeenCalledWith(expect.stringContaining('OAK-1'));
    await press('Download list'); expect(click).toHaveBeenCalled(); click.mockRestore();
    await press('Edit'); type('Renews or ends', day(-400)); fireEvent.submit(btn('Save policy').closest('form')!); await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect((await folder()).policies[0].renewalDate).toBe(day(20));
    type('Renews or ends', day(30)); type('Notes', 'Blue box'); await press('Save policy'); await said('Policy saved'); expect(screen.getByText('Blue box')).toBeInTheDocument();
    type('Find a policy', 'zzz'); expect(screen.queryByRole('button', { name: /Oak Mutual.*OAK-1/ })).toBeNull(); type('Find a policy', '');
    await press('Delete the Oak Mutual policy'); await press('Yes, remove the Oak Mutual policy'); await said('Oak Mutual deleted'); expect((await folder()).policies).toHaveLength(0);
  });

  it('records payments and who a life policy is for', async () => {
    await policy({ kind: 'life' }); await open('policies');
    type('Date paid', day(-3)); await press('Write down payment'); await said('written down'); expect((await folder()).payments[0].amount).toBe(100);
    await press(/^Remove payment/); await press(/^Yes, remove payment/); await said('Payment removed');
    type('Beneficiary name', 'Kit'); type('Relationship', 'child'); type('Share in percent', '100'); await press('Add person'); await said('Kit added'); expect(screen.getByText('100% shared out')).toBeInTheDocument();
    await press('Remove Kit'); await press('Yes, remove Kit'); await said('Kit removed');
  });

  it('keeps a private file and a link, and refuses the wrong file and a script address', async () => {
    await policy(); await open('policies');
    drop(sheet('Papers'), new File(['x'], 'a.txt', { type: 'text/plain' })); await refused('Choose a PDF or a photo');
    drop(sheet('Papers'), pdf()); await said('Only you can open it');
    const kept = (await folder()).documents[0].file.mediaId; expect(getMediaDTU(g._concordSTATE, kept).mediaDTU.privacy).toBe('private');
    expect(screen.getByRole('link', { name: 'schedule' })).toHaveAttribute('href', `/api/media/${kept}/stream`);
    fireEvent.click(within(sheet('Papers')).getByRole('button', { name: 'Add a link' }));
    type('Name of the document', 'Portal'); type('Web address', 'javascript:alert(1)'); fireEvent.submit(screen.getByLabelText('Web address').closest('form')!); await refused('web address');
    type('Web address', 'https://example.com/p'); await press('Add link'); await said('Link added');
  });

  it('takes an upload back when the record could not be kept', async () => {
    const p = await policy(); await open('policies'); await call('policy-delete', { id: p.id });
    drop(sheet('Papers'), pdf()); await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(g.fetch).toHaveBeenLastCalledWith(expect.stringMatching(/^\/api\/media\//), expect.objectContaining({ method: 'DELETE' }));
  });
});

describe('Policy Folder: when something happens', () => {
  it('goes from the cover to a claim record, with belongings, steps, notes and photos', async () => {
    const p = await policy(); await call('asset-add', { name: 'Cello', value: 5200, policyId: p.id }); await open();
    await press('Start a claim record'); type('What happened', 'Pipe burst');
    type('Add from your belongings', (await folder()).assets[0].id); await press('Start record'); await said('Claim record started');
    expect(screen.getAllByText('Only in this folder').length).toBeGreaterThan(0);
    await press('Photos and papers'); await said('done');
    type(/^Status/, 'submitted'); type('Sent on', day(0)); type('Claim number', 'CL-5'); await press('Save'); await said('Claim saved');
    type('New note', 'Spoke to Ana'); await press('Add note'); await said('Note added');
    await press('Add an item'); type('Item 2', 'Rug'); type('Cost of item 2', '300'); await press('Save list'); await said('Item list saved');
    drop(sheet('Photos and papers'), photo()); await said('File added');
    expect((await folder()).claims[0]).toMatchObject({ status: 'submitted', claimNumber: 'CL-5', items: [{ name: 'Cello', amount: 5200 }, { name: 'Rug', amount: 300 }], notes: [{ text: 'Spoke to Ana' }], checklist: { documentsGathered: true } });
    await press(/^Documents/); expect(screen.getByRole('link', { name: 'damage' })).toBeInTheDocument();
    await press(/^Claims/); await press('Delete this claim'); await press('Yes, remove this claim'); await said('deleted'); expect((await folder()).claims).toHaveLength(0);
  });
});

describe('Policy Folder: documents, belongings and renewals', () => {
  it('names the policies with no papers and adds several files to the one picked', async () => {
    await policy(); await policy({ carrier: 'Pet Co', policyNumber: 'PET-9', kind: 'pet' }); await open('documents');
    await press('Add papers for Pet Co'); drop(sheet('Add to a policy'), pdf(), photo()); await said('2 files added');
    expect(screen.queryByRole('button', { name: 'Add papers for Pet Co' })).toBeNull(); expect(screen.getByRole('button', { name: 'Add papers for Oak Mutual' })).toBeInTheDocument();
    type('Find a document', 'nothing like it'); expect(screen.getByText('No document matches that.')).toBeInTheDocument(); type('Find a document', '');
    await press('Remove damage'); await press('Yes, remove damage'); await said('damage removed');
  });

  it('keeps belongings by room, shows which are on no policy, and brings vehicles from Automotive', async () => {
    const p = await policy(); await call('vehicles-create', { name: 'Blue van', make: 'Ford', model: 'Transit', year: 2020 }, 'automotive');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await open('belongings'); const add = () => within(sheet('Add a belonging'));
    type('What is it', 'Cello', add()); type('Worth', '5200', add()); type('Room or place', 'Study', add()); await press('Add belonging'); await said('Cello added');
    await press('Cello'); const list = within(sheet('1 belonging')); type('Serial number', 'SN-7', list); type('Policy it is on', p.id, list); fireEvent.click(list.getByRole('button', { name: 'Save' })); await said('Cello saved');
    expect((await folder()).assets[0]).toMatchObject({ serialNumber: 'SN-7', policyId: p.id, room: 'Study' });
    await press('Add it'); await said('1 vehicle added'); await press('Not on a policy (1)'); expect(screen.queryByRole('button', { name: 'Cello' })).toBeNull(); expect(btn('Blue van')).toBeInTheDocument(); await press('Not on a policy (1)');
    await press('Download list'); expect(click).toHaveBeenCalled(); click.mockRestore();
    await press('Cello'); await press('Delete Cello'); await press('Yes, remove Cello'); await said('Cello deleted');
  });

  it('sets the renewal reminder and one Calendar entry, then renews and keeps the old term', async () => {
    await policy(); await open();
    await press('Add renewal reminder'); await said('Reminder set for'); expect((await folder()).reminders[0].dueDate < day(20)).toBe(true);
    await press('Add to Calendar'); await said('in your Calendar'); expect(screen.getByRole('link', { name: 'In your Calendar' })).toHaveAttribute('href', '/lenses/calendar');
    await press(/^Renewals/); await press('Renew'); type('New premium for a year', '1320'); expect(screen.getByText(/120 more than last term \(\+10%\)/)).toBeInTheDocument();
    await press('Save new term'); await said('Oak Mutual runs to'); await press('Move in Calendar'); await said('in your Calendar');
    const events = (await call('events-list', { rangeStart: day(0), rangeEnd: day(500) }, 'calendar')).events.filter((e: any) => /Oak/.test(e.title)); expect(events).toHaveLength(1);
    expect((await folder()).policies[0].terms[0].annualPremium).toBe(1200);
    type('Remind me to', 'Ask about the roof'); type('On', day(2)); await press('Set reminder'); await said('Reminder set');
    fireEvent.click(screen.getByRole('checkbox', { name: /roof/ })); await said('Done.'); await press(/^Remove .*roof/); await press(/^Yes, remove .*roof/); await waitFor(async () => expect((await folder()).reminders.some((r: any) => /roof/.test(r.title))).toBe(false));
  });
});

describe('Policy Folder: when the server cannot be reached', () => {
  it('says so and opens on a second try, and keeps what is on screen if a save fails', async () => {
    net.down = true; render(<Open />); expect(await screen.findByRole('alert')).toHaveTextContent('Your folder would not open. No connection.');
    net.down = false; await policy(); fireEvent.click(screen.getByRole('button', { name: 'Try again' })); await screen.findByRole('navigation', { name: 'Insurance rooms' });
    net.down = true; await press('Add to Calendar'); await refused('No connection.'); expect(screen.getByRole('button', { name: 'Add to Calendar' })).toBeInTheDocument();
  });
});

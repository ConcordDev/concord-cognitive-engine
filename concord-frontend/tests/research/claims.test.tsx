import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { bad, good, makeServer, show, source, type Server } from './server';

let server: Server;
const gdelt = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => (a[0] === 'grounding' ? gdelt(...a) : server.lensCall(...a)) }));
import { Claims } from '@/components/research/desk/Claims';
import type { Claim, Passage, Point } from '@/components/research/desk/claims';

const point = (over: Partial<Point> = {}): Point => ({ id: 'root', parentId: null, side: 'claim', text: 'Moss grows north', prompt: null, backing: [], standing: 'bare', ...over });
const passage = (over: Partial<Passage> = {}): Passage => ({ id: 'b1', side: 'supports', quote: 'Moss was found north.', page: 4, from: 'highlight', title: 'Moss study', authors: 'Oak, Mary', year: 2020, url: null, referenceId: 'r1', check: null, gone: false, inMyLibrary: true, ...over });
let claim: Claim;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const props = { sources: [source()], onOpen: vi.fn(), onOpenSource: vi.fn(), onFind: vi.fn() };
const open = async (over = {}) => { show(<Claims {...props} claimId="c1" share={null} {...over} />); await screen.findByLabelText('The claim and its reasons'); };
const save = (change: (c: Claim) => Claim) => { claim = change(claim); return good({ claim }); };

beforeEach(() => {
  vi.clearAllMocks(); server = makeServer();
  claim = { id: 'c1', mine: true, can: 'edit', owner: null, questions: [], updatedAt: '2026-12-22T10:00:00Z', token: null, people: [], nodes: [point(), point({ id: 'n1', parentId: 'root', side: 'for', text: 'It likes shade' })] };
  server.on['claims-list'] = () => good({ claims: [{ id: 'c1', text: 'Moss grows north', standing: 'backed', reasons: 1, backed: 1, passages: 1, mine: true, owner: null, shared: true, updatedAt: claim.updatedAt }] });
  server.on['claim-templates'] = () => good({ templates: [{ id: 'cause', name: 'One thing causes another' }] });
  server.on['claim-get'] = () => good({ claim });
  server.on['claim-add'] = (i) => save((c) => ({ ...c, nodes: [...c.nodes, point({ id: `n${c.nodes.length}`, parentId: i.parentId, side: i.side, text: i.text })] }));
  server.on['claim-edit'] = (i) => save((c) => ({ ...c, nodes: c.nodes.map((n) => (n.id === i.nodeId ? { ...n, ...(i.text ? { text: i.text } : {}), ...(i.side ? { side: i.side } : {}) } : n)) }));
  server.on['claim-back'] = (i) => save((c) => ({ ...c, nodes: c.nodes.map((n) => (n.id === i.nodeId ? { ...n, standing: 'unchecked', backing: [passage({ quote: i.quote, side: i.side })] } : n)) }));
});

describe('starting', () => {
  const start = async (text: string) => { show(<Claims {...props} claimId={null} share={null} />); fireEvent.change(await screen.findByLabelText('What do you want to show?'), { target: { value: text } }); press('Start the claim'); };
  it('starts one claim, with a shape when picked', async () => {
    server.on['claim-split'] = ({ text }) => good({ claims: [text], reason: null }); server.on['claim-start'] = () => good({ claim });
    show(<Claims {...props} claimId={null} share={null} />); await screen.findByRole('option', { name: 'One thing causes another' }); type('How it’s argued', 'cause'); type('What do you want to show?', 'Moss grows north'); press('Start the claim');
    await waitFor(() => expect(props.onOpen).toHaveBeenCalledWith('c1')); expect(server.sent('claim-start')).toEqual([{ text: 'Moss grows north', template: 'cause' }]);
  });
  it('offers to split a sentence that makes two claims, and lets you say no', async () => {
    server.on['claim-split'] = () => good({ claims: ['Moss grows north', 'Lichen grows south'], reason: 'Light differs' }); let n = 0; server.on['claim-start'] = ({ text }) => good({ claim: { ...claim, id: `c${(n += 1)}`, nodes: [point({ id: `root${n}`, text })] } });
    await start('Moss grows north and lichen grows south because light differs'); expect(await screen.findByText(/That’s 2 claims/)).toBeInTheDocument(); type('Claim 2', 'Lichen likes sun'); press('Start 2 claims');
    await waitFor(() => expect(props.onOpen).toHaveBeenCalledWith('c1')); expect(server.sent('claim-start').map((x) => x.text)).toEqual(['Moss grows north', 'Lichen likes sun']); expect(server.sent('claim-add')).toEqual([{ claimId: 'c2', parentId: 'root2', side: 'for', text: 'Light differs' }]);
  });
  it('shows a refusal and keeps your words', async () => { server.on['claim-split'] = ({ text }) => good({ claims: [text], reason: null }); server.on['claim-start'] = () => bad('You can keep 300 claims.'); await start('Moss'); expect(await screen.findByText('You can keep 300 claims.')).toBeInTheDocument(); expect(screen.getByLabelText('What do you want to show?')).toHaveValue('Moss'); expect(props.onOpen).not.toHaveBeenCalled(); });
  it('lists your claims in words, not just marks', async () => { show(<Claims {...props} claimId={null} share={null} />); const row = await screen.findByRole('button', { name: /Moss grows north/ }); expect(row).toHaveTextContent('Backed by a checked source'); expect(row).toHaveTextContent('1 reason, 1 backed'); expect(row).toHaveTextContent('Shared'); fireEvent.click(row); expect(props.onOpen).toHaveBeenCalledWith('c1'); });
});

describe('an open claim', () => {
  it('adds reasons for and against whichever point is picked', async () => {
    await open(); press(/It likes shade/); expect(screen.getByText('Answer this reason')).toBeInTheDocument(); type('A new reason', 'Not in deserts'); press('Against'); await screen.findByRole('button', { name: /Not in deserts/ });
    expect(server.sent('claim-add')).toEqual([{ claimId: 'c1', parentId: 'n1', side: 'against', text: 'Not in deserts' }]); expect(screen.getByLabelText('A new reason')).toHaveValue('');
    type('Which way it points', 'against'); await waitFor(() => expect(server.sent('claim-edit')[0]).toEqual({ claimId: 'c1', nodeId: 'n1', side: 'against' }));
  });
  it('keeps your wording when saving fails', async () => { server.on['claim-edit'] = () => bad('Offline'); await open(); type('The claim', 'New words'); press('Save the wording'); expect(await screen.findByText('Offline')).toBeInTheDocument(); expect(screen.getByLabelText('The claim')).toHaveValue('New words'); });
  it('finds passages in your library, and you say which way they point', async () => {
    server.on['claim-find'] = () => good({ passages: [{ referenceId: 'r1', title: 'Moss study', quote: 'Moss was found north.', page: 4, from: 'highlight' }], looked: { sources: 3, noAbstract: 1, highlights: 1 } });
    await open(); press('In your library'); expect(await screen.findByText('Moss was found north.')).toBeInTheDocument(); expect(screen.getByText(/abstracts of 2 sources. 1 source had no abstract/)).toBeInTheDocument(); press('Goes against it');
    await waitFor(() => expect(server.sent('claim-back')).toEqual([{ claimId: 'c1', nodeId: 'root', referenceId: 'r1', quote: 'Moss was found north.', page: 4, side: 'disputes' }])); press('Search for papers about this'); expect(props.onFind).toHaveBeenCalledWith('Moss grows north');
  });
  it('inks the tick only after the source checks out', async () => {
    claim.nodes[0] = point({ standing: 'unchecked', backing: [passage()] }); await open(); const mark = () => screen.getByRole('button', { name: /Moss grows north/ }); expect(mark()).toHaveTextContent('Its source isn’t checked yet'); expect(mark().querySelector('[data-state="verified"]')).toBeNull();
    const was = server.on['reference-verify']; server.on['reference-verify'] = (i) => { claim = { ...claim, nodes: [point({ standing: 'backed', backing: [passage({ check: 'verified' })] })] }; return was(i); };
    press('Check the source'); await waitFor(() => expect(mark()).toHaveTextContent('Backed by a checked source')); expect(mark().querySelector('[data-state="verified"]')).not.toBeNull(); expect(screen.queryByRole('button', { name: 'Check the source' })).toBeNull();
    press('Moss study'); expect(props.onOpenSource).toHaveBeenCalledWith('r1'); server.on['claim-unback'] = () => save((c) => ({ ...c, nodes: [point()] })); press('Remove the passage from Moss study'); await waitFor(() => expect(mark()).toHaveTextContent('No source yet'));
  });
  it('takes a passage you paste, either way', async () => {
    await open(); press('Add your own'); expect(screen.getByRole('button', { name: 'Supports it' })).toBeDisabled(); type('Which source it’s from', 'r1'); type('The passage', 'Exact words'); press('Goes against it');
    await waitFor(() => expect(server.sent('claim-back')[0]).toMatchObject({ referenceId: 'r1', quote: 'Exact words', side: 'disputes' })); expect(screen.getByLabelText('The passage')).toHaveValue('');
  });
  it('adds a news story as a source to quote from, and says when the index is down', async () => {
    gdelt.mockResolvedValueOnce({ ok: false, error: 'GDELT unreachable: 429' }); await open(); press('In the news'); expect(await screen.findByText(/isn’t answering right now/)).toBeInTheDocument(); expect(screen.queryByText(/429/)).toBeNull();
    press(/It likes shade/); gdelt.mockResolvedValueOnce({ ok: true, result: { articles: [{ title: 'Moss news', url: 'https://n.example/1', sourceName: 'n.example', publishedAt: '2026-12-01T00:00:00Z' }] } }); press('In the news'); fireEvent.click(await screen.findByRole('button', { name: 'Quote Moss news' }));
    await screen.findByLabelText('The passage'); expect(server.sent('reference-add')).toEqual([{ title: 'Moss news', type: 'webpage', url: 'https://n.example/1', journal: 'n.example', year: 2026 }]);
  });
  it('removes a reason, and deletes a claim, on the second press', async () => {
    server.on['claim-remove'] = () => save((c) => ({ ...c, nodes: [c.nodes[0]] })); server.on['claim-delete'] = () => good(); await open(); press(/It likes shade/); press('Remove this reason'); expect(server.sent('claim-remove')).toHaveLength(0); press('Remove it and everything under it'); await waitFor(() => expect(screen.queryByRole('button', { name: /It likes shade/ })).toBeNull());
    press('Delete'); expect(server.sent('claim-delete')).toHaveLength(0); press('Delete it for good'); await waitFor(() => expect(props.onOpen).toHaveBeenCalledWith(null));
  });
  it('saves an outline in the citation style you use', async () => {
    window.localStorage.setItem('concord:research:cite-style', 'mla'); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); server.on['claim-export'] = () => good({ filename: 'moss.md', content: '# Moss' }); await open(); press('Save as an outline'); await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled()); expect(server.sent('claim-export')).toEqual([{ claimId: 'c1', style: 'mla' }]); window.localStorage.clear();
  });
  it('shares with a person by username and by link, and takes both back', async () => {
    server.on['claim-share'] = (i) => (i.name === 'zed' ? bad('Nobody here is called zed.') : save((c) => ({ ...c, ...(i.link !== undefined ? { token: i.link ? 'tok123' : null } : i.remove ? { people: [] } : { people: [{ userId: 'u2', name: i.name, can: i.can }] }) })));
    await open(); press('Share'); const box = within(await screen.findByRole('dialog')); const tap = (name: string) => fireEvent.click(box.getByRole('button', { name })); fireEvent.change(box.getByLabelText('Their username'), { target: { value: 'zed' } }); tap('Share'); expect(await box.findByText('Nobody here is called zed.')).toBeInTheDocument();
    fireEvent.change(box.getByLabelText('Their username'), { target: { value: 'bo' } }); fireEvent.change(box.getByLabelText('What they can do'), { target: { value: 'edit' } }); tap('Share'); fireEvent.click(await box.findByRole('button', { name: 'Stop sharing with bo' })); await waitFor(() => expect(box.queryByText('bo')).toBeNull());
    tap('Make a link to it'); expect(((await box.findByLabelText('Link to this claim')) as HTMLInputElement).value).toMatch(/\/lenses\/research\?tab=claims&share=tok123$/); tap('Turn the link off'); expect(await box.findByRole('button', { name: 'Make a link to it' })).toBeInTheDocument();
  });
  it('someone who can only read gets nothing to change', async () => {
    claim = { ...claim, mine: false, can: 'read', owner: 'Ann', saved: false, questions: ['Is it shade?'], nodes: [point({ backing: [passage({ inMyLibrary: false, url: 'https://x.example', from: 'typed' })], standing: 'unchecked' })] }; server.on['claim-shared'] = () => good({ claim }); await open({ claimId: null, share: 'tok' });
    expect(server.sent('claim-shared')).toEqual([{ token: 'tok' }]); expect(screen.getByText(/By Ann/)).toBeInTheDocument(); expect(screen.getByText('Is it shade?')).toBeInTheDocument(); expect(screen.getByText(/Typed in by hand/)).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Moss study' })).toHaveAttribute('href', 'https://x.example');
    for (const name of ['Share', 'Delete', 'In your library', 'For', 'Check the source', 'Save as an outline']) expect(screen.queryByRole('button', { name })).toBeNull(); expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('explains a link that no longer works', async () => { server.on['claim-shared'] = () => bad('This link was turned off, or was never right.'); show(<Claims {...props} claimId={null} share="old" />); expect(await screen.findByText(/turned off/)).toBeInTheDocument(); press('All claims'); expect(props.onOpen).toHaveBeenCalledWith(null); });
});

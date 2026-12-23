import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { bad, good, makeServer, note, show, source, type Server } from './server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
vi.mock('@/components/common/AutoSourceButton', () => ({ AutoSourceButton: () => null }));
import { Group, type GroupView } from '@/components/research/desk/Group';
import { ALL, LibraryRail } from '@/components/research/desk/LibraryRail';
import { NotesDesk } from '@/components/research/desk/NotesDesk';
import { SourceSheet } from '@/components/research/desk/SourceSheet';
import { Upkeep } from '@/components/research/desk/Upkeep';

let group: GroupView;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => {
  server = makeServer();
  group = { id: 'g1', name: 'Moss club', mine: true, code: 'ABCD1234', people: [{ userId: 'u1', name: 'Ann', owner: true, me: true }, { userId: 'u2', name: 'Bo', owner: false, me: false }], papers: [{ id: 'p1', title: 'Moss', authors: 'Oak, Mary', year: 2019, doi: null, url: null, by: 'Bo', addedAt: '2026-12-20T00:00:00Z', canRemove: true, libraryId: null }] };
  server.on['group-get'] = () => good({ group });
  server.on['groups-list'] = () => good({ groups: [{ id: 'g1', name: group.name, mine: group.mine, people: 2, papers: 1 }] });
});

describe('a group', () => {
  const props = { id: 'g1', onOpenSource: vi.fn(), onClose: vi.fn() };
  const open = async () => { vi.clearAllMocks(); show(<Group {...props} />); await screen.findByRole('heading', { name: 'Moss club' }); };
  it('lets you take a copy, then opens yours', async () => {
    server.on['group-take'] = () => { group = { ...group, papers: [{ ...group.papers[0], libraryId: 'r9' }] }; return good({ group }); }; await open(); press('Add Moss to your library'); fireEvent.click(await screen.findByRole('button', { name: 'Open Moss' })); expect(props.onOpenSource).toHaveBeenCalledWith('r9'); expect(server.sent('group-take')).toEqual([{ groupId: 'g1', paperId: 'p1' }]);
  });
  it('asks twice before putting someone out or deleting it', async () => {
    server.on['group-leave'] = ({ userId }) => { if (!userId) return good({ deleted: 'g1' }); group = { ...group, people: group.people.slice(0, 1) }; return good({ group }); }; await open(); press('Remove Bo from the group'); expect(server.sent('group-leave')).toHaveLength(0); press('Remove Bo from the group'); await waitFor(() => expect(screen.queryByText('Bo')).toBeNull()); press('Delete this group'); expect(props.onClose).not.toHaveBeenCalled(); press('Delete it for everyone'); await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  });
  it('a member sees no code and only their own Remove', async () => { group = { ...group, mine: false, code: null, papers: [{ ...group.papers[0], canRemove: false }] }; await open(); expect(screen.queryByText(/can join/)).toBeNull(); expect(screen.queryByRole('button', { name: /from the group/ })).toBeNull(); expect(screen.getByRole('button', { name: 'Leave this group' })).toBeInTheDocument(); });
  it('says when it’s gone, and shows a refusal', async () => { server.on['group-drop'] = () => bad('Someone removed that paper already.'); await open(); press('Remove Moss from the group'); expect(await screen.findByText('Someone removed that paper already.')).toBeInTheDocument(); server.on['group-get'] = () => bad('That group isn’t here, or you’re not in it.'); show(<Group {...props} id="g2" />); expect(await screen.findByText(/you’re not in it/)).toBeInTheDocument(); });
});

describe('groups from the library', () => {
  const rail = (over = {}) => { const p = { openId: null, onOpen: vi.fn(), scope: ALL, onScope: vi.fn(), chosen: null, onChosen: vi.fn(), onAdd: vi.fn(), onGroup: vi.fn(), ...over }; show(<LibraryRail {...p} />); return p; };
  it('opens one, starts one and joins one', async () => {
    const p = rail(); await screen.findByRole('option', { name: 'Moss club (1)' }); const pick = (value: string) => fireEvent.change(screen.getByLabelText('Show'), { target: { value } }); pick('group:g1'); expect(p.onGroup).toHaveBeenCalledWith('g1'); expect(p.onScope).not.toHaveBeenCalled();
    server.on['group-join'] = ({ code }) => (code === 'GOOD' ? good({ group }) : bad('No group has that code.')); pick('newgroup:'); const box = within(await screen.findByRole('dialog')); const code = box.getByLabelText('Or join one'); fireEvent.change(code, { target: { value: 'nope' } }); fireEvent.click(box.getByRole('button', { name: 'Join' })); expect(await box.findByText('No group has that code.')).toBeInTheDocument(); fireEvent.change(code, { target: { value: 'GOOD' } }); fireEvent.click(box.getByRole('button', { name: 'Join' })); await waitFor(() => expect(p.onGroup).toHaveBeenCalledTimes(2)); expect(screen.queryByRole('dialog')).toBeNull();
    server.on['group-create'] = () => good({ group }); pick('newgroup:'); const again = within(await screen.findByRole('dialog')); fireEvent.change(again.getByLabelText('Start a new group'), { target: { value: 'Fern club' } }); fireEvent.click(again.getByRole('button', { name: 'Start it' })); await waitFor(() => expect(server.sent('group-create')).toEqual([{ name: 'Fern club' }]));
  });
  it('gives the chosen sources to a group', async () => { server.on['group-add'] = () => good({ added: 1, group }); const p = rail({ chosen: new Set(['r1']) }); await screen.findByRole('option', { name: 'Moss club (group)' }); fireEvent.change(screen.getByLabelText('Add the chosen sources to a collection'), { target: { value: 'group:g1' } }); await waitFor(() => expect(p.onGroup).toHaveBeenCalledWith('g1')); expect(server.sent('group-add')).toEqual([{ groupId: 'g1', ids: ['r1'] }]); });
  it('marks a retracted paper, even one that was checked', async () => { server.db.sources = [source({ retracted: true, check: { state: 'verified', at: 'now', by: 'Crossref' } })]; rail(); expect(await screen.findByRole('img', { name: 'Retracted' })).toBeInTheDocument(); show(<SourceSheet source={server.db.sources[0]} onRead={vi.fn()} onGone={vi.fn()} />); expect(screen.getByText(/lists this paper as retracted/)).toBeInTheDocument(); });
});

describe('upkeep', () => {
  const two = [source(), source({ id: 'r2' })];
  it('combines twins into the one you pick, starting from the checked one', async () => {
    const twin = (id: string, over = {}) => ({ id, title: 'Attention', authors: 'Oak, Mary', year: 2017, doi: null, journal: null, highlights: 0, hasPdf: false, checked: false, ...over }); server.on['reference-twins'] = () => good({ groups: [[twin('r1'), twin('r2', { checked: true, highlights: 2 })]] }); server.on['reference-merge'] = () => { server.on['reference-twins'] = () => good({ groups: [] }); return good(); };
    show(<Upkeep references={two} onOpen={vi.fn()} />); expect(await screen.findByText('One paper is filed twice')).toBeInTheDocument(); expect(screen.getByRole('radio', { name: /2 highlights/ })).toBeChecked(); fireEvent.click(screen.getAllByRole('radio')[0]); press('Combine into the one I picked'); await waitFor(() => expect(screen.queryByText('One paper is filed twice')).toBeNull()); expect(server.sent('reference-merge')).toEqual([{ keep: 'r1', ids: ['r1', 'r2'] }]);
  });
  it('reports retractions and new citations, and what it could not look at', async () => {
    const onOpen = vi.fn(); server.on['library-changes'] = () => good({ retracted: [{ id: 'r1', title: 'Attention' }], cited: [{ id: 'r2', title: 'Moss', from: 4, to: 9 }], looked: 2, missed: 0, noDoi: 1 }); show(<Upkeep references={two} onOpen={onOpen} />); press('Check now'); fireEvent.click(await screen.findByRole('button', { name: 'Attention' })); expect(onOpen).toHaveBeenCalledWith('r1'); expect(screen.getByText('5 new citations, 9 in all')).toBeInTheDocument(); expect(screen.getByText('1 source has no DOI to look up.')).toBeInTheDocument();
    server.on['library-changes'] = () => good({ retracted: [], cited: [], looked: 2, missed: 0, noDoi: 0 }); press('Check now'); expect(await screen.findByText(/None of the 2 sources/)).toBeInTheDocument(); server.on['library-changes'] = () => bad('OpenAlex isn’t answering right now.'); press('Check now'); expect(await screen.findByText(/isn’t answering/)).toBeInTheDocument();
  });
});

it('a note saves as Markdown or LaTeX', async () => {
  server.db.notes = [note()]; server.on['note-export'] = ({ format }) => (format === 'tex' ? bad('That note was deleted.') : good({ filename: 'n.md', mime: 'text/markdown', content: '# N' })); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  show(<NotesDesk noteId="n1" onOpen={vi.fn()} sources={[]} onOpenSource={vi.fn()} />); fireEvent.click(await screen.findByRole('button', { name: 'Markdown' })); await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled()); expect(server.sent('note-export')).toEqual([{ noteId: 'n1', format: 'md', style: 'apa' }]); press('LaTeX with its references'); expect(await screen.findByText('That note was deleted.')).toBeInTheDocument();
});

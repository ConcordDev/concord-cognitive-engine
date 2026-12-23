import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { bad, good, makeServer, note, show, source, type Server } from './server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
import { Board, spot, type Card } from '@/components/research/desk/Board';

const card = (over: Partial<Card> = {}): Card => ({ id: 'a', kind: 'text', noteId: null, referenceId: null, text: 'Alpha', x: 24, y: 24, w: 200, h: 130, color: 'slate', ...over });
type Doc = { id: string; name: string; cards: Card[]; edges: { id: string; from: string; to: string }[] };
let kept: Doc[];
const openSource = vi.fn(); const openNote = vi.fn();
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const saved = () => kept[0];
beforeEach(() => {
  server = makeServer(); server.db.notes = [note({ preview: 'First lines' })]; kept = [{ id: 'b1', name: 'Wall', cards: [card(), card({ id: 'b', text: 'Beta', x: 300 })], edges: [] }];
  server.on['canvas-list'] = () => good({ canvases: kept.map((k) => ({ id: k.id, name: k.name, cardCount: k.cards.length, edgeCount: k.edges.length })) });
  server.on['canvas-get'] = ({ id }) => { const k = kept.find((x) => x.id === id); return k ? good({ canvas: k }) : bad('canvas not found'); };
  server.on['canvas-save'] = (i) => { const k = { id: i.id || `b${kept.length + 1}`, name: i.name, cards: i.cards, edges: i.edges } as Doc; kept = i.id ? kept.map((x) => (x.id === i.id ? k : x)) : [...kept, k]; return good({ canvas: k }); };
  server.on['canvas-delete'] = ({ id }) => { kept = kept.filter((k) => k.id !== id); return good(); };
});
const open = async () => { show(<Board sources={[source()]} onOpenNote={openNote} onOpenSource={openSource} />); fireEvent.click(await screen.findByRole('button', { name: 'Wall' })); await screen.findByLabelText('Move Alpha'); };

describe('a board', () => {
  it('moves a card with the arrow keys, further with shift, never off the edge', async () => {
    await open(); const grip = screen.getByLabelText('Move Alpha'); fireEvent.keyDown(grip, { key: 'ArrowRight' }); fireEvent.keyDown(grip, { key: 'ArrowDown', shiftKey: true }); fireEvent.keyDown(grip, { key: 'ArrowUp' });
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    await waitFor(() => expect(saved().cards[0]).toMatchObject({ x: 0, y: 104 }), { timeout: 2000 }); expect(server.sent('canvas-save')).toHaveLength(1);
  });
  it('moves a card by dragging', async () => {
    HTMLElement.prototype.setPointerCapture = vi.fn(); await open(); const grip = screen.getByLabelText('Move Alpha');
    fireEvent.pointerDown(grip, { button: 0, clientX: 30, clientY: 30 }); fireEvent.pointerMove(grip, { clientX: 80, clientY: 60 }); fireEvent.pointerUp(grip); fireEvent.pointerMove(grip, { clientX: 500, clientY: 500 });
    await waitFor(() => expect(saved().cards[0]).toMatchObject({ x: 74, y: 54 }), { timeout: 2000 });
  });
  it('saves what you type without a Save button, and keeps it when saving fails', async () => {
    const works = server.on['canvas-save']; server.on['canvas-save'] = () => bad('Offline'); await open(); const box = screen.getAllByLabelText('Card text')[0]; fireEvent.change(box, { target: { value: 'Rewritten' } }); fireEvent.blur(box);
    expect(await screen.findByText('Not saved: Offline')).toBeInTheDocument(); expect(screen.getAllByLabelText('Card text')[0]).toHaveValue('Rewritten'); server.on['canvas-save'] = works; press('Save again'); await waitFor(() => expect(saved().cards[0].text).toBe('Rewritten')); expect(await screen.findByText('Saved')).toBeInTheDocument();
  });
  it('joins two cards once, removes the line, and drops lines with their card', async () => {
    await open(); const joinUp = () => { press('Join Alpha to another card'); press('Join here'); }; joinUp(); joinUp(); expect(screen.getAllByLabelText(/Remove the line between Alpha and Beta/)).toHaveLength(1); press(/Remove the line/); expect(screen.queryByLabelText(/Remove the line/)).toBeNull();
    joinUp(); press('Remove Beta'); await waitFor(() => expect(saved()).toMatchObject({ edges: [], cards: [{ id: 'a' }] }), { timeout: 2000 });
  });
  it('pins sources and notes that open, and says when one is gone', async () => {
    kept[0].cards = [card(), card({ id: 'g', kind: 'reference', referenceId: 'gone', x: 300 })]; await open(); expect(screen.getByText(/isn’t in your library any more/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Add a source'), { target: { value: 'r1' } }); press('Attention Is All You Need'); expect(openSource).toHaveBeenCalledWith('r1');
    await screen.findByRole('option', { name: 'Residual notes' }); fireEvent.change(screen.getByLabelText('Add a note'), { target: { value: 'n1' } }); expect(screen.getByText('First lines')).toBeInTheDocument(); press('Residual notes'); expect(openNote).toHaveBeenCalledWith('n1');
    fireEvent.change(screen.getByLabelText('Colour of Alpha'), { target: { value: 'amber' } }); press('Add a card'); press('All boards'); await waitFor(() => expect(saved().cards).toHaveLength(5)); expect(saved().cards[0].color).toBe('amber');
  });
});

describe('the list of boards', () => {
  it('makes one and opens it; deletes on the second press; shows a refusal', async () => {
    show(<Board sources={[]} onOpenNote={openNote} onOpenSource={openSource} />); await screen.findByText('2 cards, 0 lines'); fireEvent.change(screen.getByLabelText('Name for a new board'), { target: { value: 'Plan' } }); press('Make a board'); expect(await screen.findByRole('heading', { name: 'Plan' })).toBeInTheDocument(); expect(screen.getByText(/Add a card, then drag/)).toBeInTheDocument();
    press('All boards'); fireEvent.click(await screen.findByRole('button', { name: 'Delete Wall' })); expect(kept).toHaveLength(2); server.on['canvas-delete'] = () => bad('Busy'); press('Delete Wall for good'); expect(await screen.findByText('Busy')).toBeInTheDocument();
  });
  it('explains a board that is no longer there', async () => { show(<Board sources={[]} onOpenNote={openNote} onOpenSource={openSource} />); const b = await screen.findByRole('button', { name: 'Wall' }); kept = []; fireEvent.click(b); expect(await screen.findByText(/canvas not found/)).toBeInTheDocument(); press('All boards'); expect(await screen.findByLabelText('Name for a new board')).toBeInTheDocument(); });
});

it('puts new cards where nothing is', () => {
  const cards: Card[] = [];
  for (let i = 0; i < 12; i += 1) cards.push(card({ id: `${i}`, ...spot(cards, 200, 130, 700) }));
  for (const a of cards) for (const b of cards) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
  expect(Math.max(...cards.map((c) => c.x + c.w))).toBeLessThanOrEqual(700); expect(spot([], 200, 130, 100)).toEqual({ x: 24, y: 24 });
});

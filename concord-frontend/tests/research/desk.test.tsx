/** The Research screen as a whole: where you are lives in the address, and the first visit leads somewhere. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { bad, highlight, makeServer, note, show, type Server } from './server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const move = (how: 'pushState' | 'replaceState') => (to: string) => { window.history[how](null, '', to); window.dispatchEvent(new Event('moved')); };
  const router = { push: move('pushState'), replace: move('replaceState') };
  const watch = (tell: () => void) => { window.addEventListener('moved', tell); return () => window.removeEventListener('moved', tell); };
  return { useRouter: () => router, usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(useSyncExternalStore(watch, () => window.location.search)) };
});
import { KeyboardProvider } from '@/lib/keyboard';
import { ResearchDesk } from '@/components/research/desk/ResearchDesk';

const press = (name: string | RegExp, within_: HTMLElement = document.body) => fireEvent.click(within(within_).getByRole('button', { name }));
const open = (at = '') => { window.history.replaceState(null, '', `/lenses/research${at}`); return show(<KeyboardProvider><ResearchDesk /></KeyboardProvider>); };
const at = () => Object.fromEntries(new URLSearchParams(window.location.search));

beforeEach(() => { server = makeServer(); });

describe('a first visit', () => {
  beforeEach(() => { server.db.sources = []; });
  it('asks what you are researching, and searches for exactly that', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'What are you researching?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Find papers' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What are you researching?'), { target: { value: '  moss and light ' } });
    fireEvent.submit(screen.getAllByRole('search')[0]);
    await waitFor(() => expect(at()).toEqual({ q: 'moss and light' }));
  });
  it('opens each other way in: your own files, a group, or a note', async () => {
    open();
    press('Bring in PDFs or a Zotero library', await screen.findByRole('list'));
    expect((await screen.findAllByRole('dialog')).length).toBe(1);
  });
  it('starts a group', async () => {
    open(); await screen.findByRole('list'); press('Start or join a group');
    expect(await screen.findByRole('dialog')).toHaveTextContent(/group/i);
  });
  it('makes a real note and takes you to it', async () => {
    open(); await screen.findByRole('list'); press('Write a note');
    await waitFor(() => expect(at()).toEqual({ tab: 'notes', note: 'n1' }));
    expect(server.sent('note-create')).toHaveLength(1);
  });
  it('says so when the note could not be made, and stays put', async () => {
    server.on['note-create'] = () => bad('You can keep 5000 notes.');
    open(); await screen.findByRole('list'); press('Write a note');
    expect(await screen.findByText(/You can keep 5000 notes/)).toBeInTheDocument();
    expect(at()).toEqual({});
  });
});

describe('a library with papers in it', () => {
  it('opens a paper from the shelf, with its margin beside it, and goes back', async () => {
    open();
    expect(await screen.findByText('Pick a source to open it')).toBeInTheDocument();
    press(/Attention Is All You Need/);
    expect(at()).toEqual({ source: 'r1' });
    expect(await screen.findByRole('complementary', { name: 'The margin' })).toBeInTheDocument();
    expect(screen.getByText('We propose the Transformer.')).toBeInTheDocument();
    press('Back to your library');
    expect(at()).toEqual({});
  });
  it('collects what you marked, and opens the paper at that mark', async () => {
    server.db.highlights = [highlight()];
    open();
    fireEvent.click(await screen.findByRole('button', { name: /attention alone/ }));
    expect(at()).toEqual({ source: 'r1', read: '1' });
  });
  it('is honest about a paper that is not in your library', async () => {
    open('?source=gone');
    expect(await screen.findByText(/isn.t in your library/)).toBeInTheDocument();
    press('Back to your library');
    expect(at()).toEqual({});
  });
  it('moves between views by click and by arrow key, and the address follows', async () => {
    server.db.notes = [note()];
    open(); await screen.findByText('Pick a source to open it');
    const tab = (name: string) => screen.getByRole('tab', { name });
    fireEvent.click(tab('Notes'));
    expect(tab('Notes')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(at()).toEqual({ tab: 'claims' });
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'End' });
    expect(tab('Review')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
    expect(at()).toEqual({});
    fireEvent.click(tab('Maps'));
    press('Board');
    expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => {});
  });
  it('opens the tools at the top', async () => {
    open(); await screen.findByText('Pick a source to open it');
    press('Export library');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    press('Connect');
    expect(at()).toEqual({ connect: '1' });
  });
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PublicShareView, { type ShareKind } from '@/components/share/PublicShareView';

/** What someone with a shared link and no account sees. */
const net = vi.fn();
const reply = (body: unknown, ok = true) => ({ ok, json: async () => body });
const open = (kind: ShareKind, result: unknown) => { net.mockResolvedValue(reply({ ok: true, result })); return render(<PublicShareView kind={kind} id="a/b" />); };

beforeEach(() => { net.mockReset(); vi.stubGlobal('fetch', net); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a shared link', () => {
  it('says plainly when the link is dead or the network is', async () => {
    net.mockResolvedValue(reply({ ok: false }, false)); render(<PublicShareView kind="docs" id="gone" />); expect((await screen.findByRole('alert')).textContent).toMatch(/invalid, was turned off/); cleanup();
    net.mockRejectedValue(new Error('offline')); render(<PublicShareView kind="docs" id="gone" />); expect((await screen.findByRole('alert')).textContent).toMatch(/Network error/);
  });
  it('shows a page with every kind of block, and asks for exactly the shared one', async () => {
    const types = ['heading2', 'heading3', 'bulleted_list', 'numbered_list', 'quote', 'code', 'callout', 'text'];
    open('docs', { title: 'Plans', icon: '*', blocks: [{ type: 'heading1', text: 'Top' }, ...types.map((type) => ({ type, text: `a ${type}` })), { type: 'todo', text: 'Paint', checked: true }, { type: 'divider' }, { type: 'table', rows: [['Wood', 'Count'], ['Oak', '4']] }, { type: 'table' }, { type: 'text' }] });
    expect(await screen.findByRole('heading', { name: /Plans/ })).toBeTruthy(); expect(net.mock.calls[0][0]).toBe('/api/public-share/docs/a%2Fb');
    for (const t of types) expect(screen.getByText(`a ${t}`)).toBeTruthy(); expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true); expect(screen.getAllByRole('table')).toHaveLength(1); expect(screen.getByText('Oak')).toBeTruthy();
  });
  it('takes a comment on a proof, keeps the words when it is refused, and shows it once saved', async () => {
    const proof = { label: 'Cut 2', allowComments: true, asset: { kind: 'video', src: '/v.mp4' }, comments: [{ id: '1', authorName: 'Bo', body: 'Too dark', timestampSec: 65 }] };
    open('proof', proof); expect(await screen.findByText(/Bo · at 1:05/)).toBeTruthy(); const post = screen.getByRole('button', { name: 'Post comment' }) as HTMLButtonElement; expect(post.disabled).toBe(true);
    const box = screen.getByPlaceholderText('Leave feedback') as HTMLTextAreaElement; fireEvent.change(box, { target: { value: ' Love it ' } }); fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: 'Ana' } }); fireEvent.change(screen.getByPlaceholderText(/Timestamp/), { target: { value: '12' } });
    net.mockResolvedValueOnce(reply({ ok: false, error: 'Slow down' }, false)); fireEvent.click(post); expect((await screen.findByRole('alert')).textContent).toBe('Slow down'); expect(box.value).toBe(' Love it ');
    net.mockResolvedValueOnce(reply({ ok: true })).mockResolvedValueOnce(reply({ ok: true, result: { ...proof, comments: [...proof.comments, { id: '2', authorName: 'Ana', body: 'Love it' }] } })); fireEvent.click(post); expect(await screen.findByText('Love it')).toBeTruthy();
    expect(JSON.parse(net.mock.calls[2][1].body)).toEqual({ body: 'Love it', authorName: 'Ana', timestampSec: 12 }); await waitFor(() => expect((screen.getByPlaceholderText('Leave feedback') as HTMLTextAreaElement).value).toBe(''));
  });
  it('hides the comment box when comments are off', async () => { open('proof', { asset: { name: 'Poster' }, comments: [] }); expect(await screen.findByText(/Commenting is turned off/)).toBeTruthy(); expect(screen.getByText(/No preview/)).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull(); });
  it('shows a client their job, and where the estimate stands', async () => {
    open('carpentry', { share: { client: 'Ana', jobName: 'Deck', estimateId: 'E1', estimateAmount: 1200, progressPct: 40, milestones: [{ label: 'Frame', done: true }] } }); expect(await screen.findByText('Estimate E1 · $1,200')).toBeTruthy(); expect(screen.getByText('40%')).toBeTruthy(); expect(screen.getByText(/reply to your contractor/)).toBeTruthy(); cleanup();
    open('carpentry', { share: { client: 'Ana', clientDecision: { decision: 'approved', signedBy: 'Ana R', respondedAt: '2026-12-20T12:00:00Z' } } }); expect(await screen.findByText(/Estimate approved by Ana R/)).toBeTruthy();
  });
  it('shows a campaign without offering to take money', async () => { open('give', { page: { title: 'New roof', goal: 5000, raised: 1250, donorCount: 9, progressPct: 25, story: 'It leaks.' } }); expect(await screen.findByText('$1,250 raised of $5,000')).toBeTruthy(); expect(screen.getByText(/does not take payments/)).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull(); });
  it('shows a clip, or a reel with its length', async () => {
    const clip = { label: 'The drop', startMs: 5000, endMs: 65000, sentiment: 'joy', note: 'Loud' }; open('experience', { kind: 'clip', clip }); expect(await screen.findByText('0:05–1:05 · joy')).toBeTruthy(); cleanup();
    open('experience', { kind: 'reel', reel: { name: 'Night one', totalDurationMs: 60000, clips: [clip] } }); expect(await screen.findByText(/Highlight reel · 1:00/)).toBeTruthy(); expect(screen.getByText('The drop')).toBeTruthy();
  });
});

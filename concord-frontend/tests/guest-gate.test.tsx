/** A visitor's press on a control that changes something: nothing happens, their words are kept, sign-in opens. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/components/auth/GuestAuthModal', () => ({ GuestAuthModal: ({ mode, returnTo, onClose }: { mode: string; returnTo: string; onClose: () => void }) => <div role="dialog" aria-label={mode}>{returnTo}<button onClick={onClose}>Close</button></div> }));

import { GuestAuthProvider, GuestGate, GuestProvider, useGuestAction, useGuestAuth, useRestoredDraft } from '@/lib/guest';

function Act({ fn }: { fn: () => void }) { const run = useGuestAction(); return <button onClick={() => run(fn, { draft: { note: 'mine' }, returnTo: '/lenses/daily' })}>Save</button>; }
function SignIn() { const { openAuth } = useGuestAuth(); return <button onClick={() => openAuth('signin', '/lenses/daily')}>Sign in</button>; }
function Draft() { const d = useRestoredDraft(); return <p>{d ? JSON.stringify(d) : 'nothing kept'}</p>; }

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('acting without an account', () => {
  it('runs the action for a member and never for a visitor', () => {
    const fn = vi.fn();
    const { unmount } = render(<GuestProvider value={false}><Act fn={fn} /></GuestProvider>);
    fireEvent.click(screen.getByText('Save'));
    expect(fn).toHaveBeenCalledOnce();
    unmount();
    render(<GuestProvider value><GuestAuthProvider><Act fn={fn} /></GuestAuthProvider></GuestProvider>);
    fireEvent.click(screen.getByText('Save'));
    expect(fn).toHaveBeenCalledOnce();
  });

  it('keeps what a visitor typed for after they sign up, and gives it back once', async () => {
    const save = vi.fn();
    const { unmount } = render(<GuestProvider value><GuestAuthProvider><GuestGate><input name="note" defaultValue="call the plumber" /><button onClick={save}>Save</button></GuestGate></GuestAuthProvider></GuestProvider>);
    fireEvent.click(screen.getByText('Save'));
    expect(save).not.toHaveBeenCalled();
    unmount();
    const first = render(<GuestProvider value={false}><Draft /></GuestProvider>);
    await waitFor(() => expect(screen.getByText('{"note":"call the plumber"}')).toBeInTheDocument());
    first.unmount();
    render(<GuestProvider value={false}><Draft /></GuestProvider>);
    expect(screen.getByText('nothing kept')).toBeInTheDocument();
  });

  it('is invisible to a member', () => {
    const save = vi.fn();
    render(<GuestProvider value={false}><GuestGate><button onClick={save}>Save</button></GuestGate></GuestProvider>);
    fireEvent.click(screen.getByText('Save'));
    expect(save).toHaveBeenCalledOnce();
  });

  it('opens sign-in over the page and returns to the button when closed', async () => {
    render(<GuestProvider value><GuestAuthProvider><SignIn /></GuestAuthProvider></GuestProvider>);
    const b = screen.getByText('Sign in'); b.focus(); fireEvent.click(b);
    expect(await screen.findByRole('dialog', { name: 'signin' })).toHaveTextContent('/lenses/daily');
    fireEvent.click(screen.getByText('Close'));
    await waitFor(() => expect(b).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

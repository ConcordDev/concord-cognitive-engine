import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'ptok' }) }));
import ProposalSignPage from '@/app/portal/proposal/[token]/page';

const proposal = { title: 'Strategy sprint', client: 'Acme', value: 5000, status: 'sent', sections: [{ key: 'scope-of-work', content: 'Six weeks.' }], signature: null, expiresAt: null };
const json = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

describe('proposal signing page', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('needs a name and consent, then records the client\'s own signature', async () => {
    const f = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => json(200, { ok: true, result: { proposal } }))
      .mockImplementationOnce(() => json(200, { ok: true, result: { proposal: { ...proposal, status: 'accepted', signature: { signerName: 'Jane Client', signedAt: '2026-12-18T00:00:00Z' } } } }));
    render(<ProposalSignPage />);
    await screen.findByText('Strategy sprint');
    expect(screen.getByText('Six weeks.')).toBeTruthy();
    fireEvent.click(screen.getByText('Sign proposal'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Type your full name/);
    fireEvent.change(screen.getByLabelText('Your full name'), { target: { value: 'Jane Client' } });
    fireEvent.click(screen.getByText('Sign proposal'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Tick the box/);
    expect(f).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('Sign proposal'));
    await waitFor(() => expect(screen.getByTestId('signed-line')).toHaveTextContent(/Signed by Jane Client/));
    expect(JSON.parse((f.mock.calls[1][1] as RequestInit).body as string)).toEqual({ signerName: 'Jane Client', consent: true });
    expect(screen.queryByText('Sign proposal')).toBeNull();
  });

  it('says plainly when the link has expired', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => json(410, { ok: false, error: 'link_expired' }));
    render(<ProposalSignPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/);
  });
});

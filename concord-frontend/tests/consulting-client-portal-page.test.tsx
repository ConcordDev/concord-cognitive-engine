import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'tok123' }) }));
import ClientPortalPage from '@/app/portal/[token]/page';

const share = { title: 'Phase 1 Report', client: 'Acme', engagementName: '', summary: 'Findings', link: '', sharedAt: '', approvalStatus: 'awaiting', approvalNote: '', approvedBy: '', approvedAt: null, expiresAt: null };
const json = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

describe('client portal page', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('shows the deliverable and records the client\'s own answer with their name', async () => {
    const f = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => json(200, { ok: true, result: { share } }))
      .mockImplementationOnce(() => json(200, { ok: true, result: { share: { ...share, approvalStatus: 'approved', approvedBy: 'Pat', approvedAt: '2026-12-18T00:00:00Z' } } }));
    render(<ClientPortalPage />);
    await screen.findByText('Phase 1 Report');
    fireEvent.click(screen.getByText('Approve'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Type your name/);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } });
    fireEvent.click(screen.getByText('Approve'));
    await waitFor(() => expect(screen.getByTestId('portal-status')).toHaveTextContent(/You approved this — Pat/));
    expect(JSON.parse((f.mock.calls[1][1] as RequestInit).body as string)).toMatchObject({ decision: 'approved', name: 'Pat' });
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('says plainly when a link is revoked', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => json(410, { ok: false, error: 'link_revoked' }));
    render(<ClientPortalPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/turned this link off/);
  });
});

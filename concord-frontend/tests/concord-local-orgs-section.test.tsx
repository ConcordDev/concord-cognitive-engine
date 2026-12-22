import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as mod from '@/components/concord-local/OrgsSection';

const OrgsSection = ((mod as Record<string, unknown>).default ?? (mod as Record<string, unknown>).OrgsSection) as React.ComponentType<{ fetchFn?: typeof fetch }>;
const org = (over: Record<string, unknown> = {}) => ({
  id: 'o1', name: 'Oak School', ownerId: 'me', myRole: 'owner',
  members: [{ userId: 'me', role: 'owner' }],
  cohorts: [{ id: 'c1', name: 'Year 9', memberIds: ['me'], amMember: true }],
  policyCaps: { execAllowed: false }, ...over,
});

/** A small orgs server: it keeps what is posted, so the list shows what was really saved. */
function server(orgs: ReturnType<typeof org>[], refuse?: string) {
  const posts: [string, Record<string, unknown>][] = [];
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, orgs }) };
    const sentBody = JSON.parse(String(init.body));
    posts.push([url, sentBody]);
    if (refuse) return { ok: false, status: 403, json: async () => ({ ok: false, error: refuse }) };
    if (url.endsWith('/members')) orgs[0].members.push({ userId: sentBody.memberId, role: sentBody.role });
    else if (url.endsWith('/cohorts')) orgs[0].cohorts.push({ id: 'c2', name: sentBody.name, memberIds: [], amMember: false });
    else orgs.push(org({ id: 'o2', name: sentBody.name }));
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, posts };
}

describe('Orgs and cohorts', () => {
  it('adds a member with the chosen role and shows them', async () => {
    const s = server([org()]);
    render(<OrgsSection fetchFn={s.fetchFn} />);
    fireEvent.change(await screen.findByLabelText('User id to add to Oak School'), { target: { value: 'sam' } });
    fireEvent.change(screen.getByLabelText('Role in Oak School'), { target: { value: 'teacher' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add / set role' }));
    expect(await screen.findByText('sam — teacher')).toBeTruthy();
    expect(s.posts).toEqual([['/api/local/orgs/o1/members', { memberId: 'sam', role: 'teacher' }]]);
    expect(screen.getByText(/commands off/)).toBeTruthy();
    expect(screen.getByText(/you are in it/)).toBeTruthy();
  });

  it('creates a cohort and an org, clearing each box once saved', async () => {
    const s = server([org()]);
    render(<OrgsSection fetchFn={s.fetchFn} />);
    const cohort = await screen.findByLabelText('New cohort name in Oak School');
    fireEvent.change(cohort, { target: { value: 'Year 10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create cohort' }));
    expect(await screen.findByText(/Cohort Year 10: 0 member/)).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText('New cohort name in Oak School') as HTMLInputElement).value).toBe(''));
    fireEvent.change(screen.getByLabelText('New org name'), { target: { value: 'Elm School' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Create org' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Create org' }));
    expect(await screen.findByText(/Org Elm School created/)).toBeTruthy();
  });

  it('shows a refusal, and never claims it was saved', async () => {
    const s = server([org()], 'Only an owner can do that.');
    render(<OrgsSection fetchFn={s.fetchFn} />);
    fireEvent.change(await screen.findByLabelText('User id to add to Oak School'), { target: { value: 'sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add / set role' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only an owner can do that.');
    expect(screen.queryByText(/set to member/)).toBeNull();
    expect(screen.queryByText('sam — member')).toBeNull();
  });

  it('offers a plain member no management forms, and handles an absent or broken server', async () => {
    const s = server([org({ myRole: 'member' })]);
    const a = render(<OrgsSection fetchFn={s.fetchFn} />);
    await screen.findByText(/you are member/);
    expect(screen.queryByRole('button', { name: 'Add / set role' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create cohort' })).toBeNull();
    a.unmount();
    const b = render(<OrgsSection fetchFn={(async () => ({ ok: false, status: 404, json: async () => null })) as unknown as typeof fetch} />);
    expect(await screen.findByText(/not available on this server yet/)).toBeTruthy();
    b.unmount();
    render(<OrgsSection fetchFn={(async () => { throw new Error('offline'); }) as unknown as typeof fetch} />);
    expect((await screen.findByRole('alert')).textContent).toBe('offline');
  });
});

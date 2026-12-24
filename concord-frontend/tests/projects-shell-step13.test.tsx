import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';

const replace = vi.fn();
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/lenses/projects',
  useSearchParams: () => new URLSearchParams(search),
  redirect: vi.fn(),
}));
vi.mock('next/font/google', () => {
  const f = () => ({ variable: 'font-var', className: 'font' });
  return { Saira_Condensed: f, Albert_Sans: f, Spline_Sans_Mono: f };
});
vi.mock('@/components/projects/ProjectsSection', () => ({ ProjectsSection: () => <div>work-room</div> }));
vi.mock('@/components/projects/ProjectMgmtRepos', () => ({ ProjectMgmtRepos: () => null }));
vi.mock('@/components/projects/PjSaveState', () => ({ PjSaveState: () => null }));
vi.mock('@/components/services/ServicesWorkspace', () => ({ ServicesWorkspace: () => <div>bookings-room</div> }));
vi.mock('@/components/consulting/ConsultingWorkspace', () => ({
  ConsultingWorkspace: ({ scope }: { scope: { initial: string } }) => <div>consulting-{scope.initial}</div>,
}));

import { ProjectsShell, ROOM_SCOPES } from '@/components/projects/ProjectsShell';

beforeEach(() => {
  replace.mockClear();
  search = '';
  window.localStorage.clear();
});

describe('Projects shell — one shell, six rooms', () => {
  it('asks what you run first, and remembers the answer', async () => {
    const r = render(<ProjectsShell />);
    expect(await r.findByText('What do you run?')).toBeTruthy();
    fireEvent.click(r.getByText('A team shipping software or projects'));
    expect(r.getByText('work-room')).toBeTruthy();
    expect(window.localStorage.getItem('concord:projects:run')).toBe('team');
  });

  it('a link to one project opens it without asking first', async () => {
    search = 'project=p1';
    const r = render(<ProjectsShell />);
    expect(await r.findByText('work-room')).toBeTruthy();
    expect(r.queryByText('What do you run?')).toBeNull();
  });

  it('hides rooms you do not run, but Show all rooms brings them back', async () => {
    window.localStorage.setItem('concord:projects:run', 'team');
    const r = render(<ProjectsShell />);
    await r.findByText('work-room');
    expect(r.queryByText('Bookings')).toBeNull();
    fireEvent.click(r.getByText('Show all rooms'));
    expect(r.getByText('Bookings')).toBeTruthy();
  });

  it('opens the room named in ?room= even when the run kind would hide it', async () => {
    window.localStorage.setItem('concord:projects:run', 'team');
    search = 'room=billing';
    const r = render(<ProjectsShell />);
    expect(await r.findByText('consulting-engagements')).toBeTruthy();
  });

  it('number keys switch rooms but not while typing', async () => {
    window.localStorage.setItem('concord:projects:run', 'everything');
    const r = render(
      <div>
        <input aria-label="t" />
        <ProjectsShell />
      </div>,
    );
    await r.findByText('work-room');
    const input = r.getByLabelText('t');
    input.focus();
    fireEvent.keyDown(input, { key: '5' });
    expect(r.queryByText('bookings-room')).toBeNull();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: '5' });
    });
    expect(r.getByText('bookings-room')).toBeTruthy();
    expect(replace).toHaveBeenCalledWith('/lenses/projects?room=bookings', { scroll: false });
  });

  it('New menu: Issue goes to Work and fires the new-issue event; Booking goes to Bookings', async () => {
    window.localStorage.setItem('concord:projects:run', 'everything');
    const seen = vi.fn();
    window.addEventListener('projects:new-issue', seen);
    const r = render(<ProjectsShell />);
    await r.findByText('work-room');
    fireEvent.click(r.getByText('New'));
    await act(async () => {
      fireEvent.click(r.getByText('Issue'));
    });
    expect(seen).toHaveBeenCalled();
    fireEvent.click(r.getByText('New'));
    fireEvent.click(r.getByText('Booking'));
    expect(r.getByText('bookings-room')).toBeTruthy();
    window.removeEventListener('projects:new-issue', seen);
  });

  it('every consulting tool lives in exactly one room', () => {
    const all = Object.values(ROOM_SCOPES).flatMap((s) => s.tools);
    expect(new Set(all).size).toBe(all.length);
    for (const s of Object.values(ROOM_SCOPES)) expect(s.tools).toContain(s.initial);
  });
});

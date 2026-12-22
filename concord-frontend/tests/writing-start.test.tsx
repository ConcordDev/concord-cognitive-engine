import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
const push = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { WritingStart } from '@/components/creative-writing/WritingStart';

beforeEach(() => { lensRun.mockReset(); push.mockReset(); });

describe('WritingStart', () => {
  it('one click on the novel card makes manuscript, chapter and scene and opens it', async () => {
    lensRun.mockImplementation(async (_d: string, n: string) => {
      if (n === 'project-create') return { data: { ok: true, result: { project: { id: 'p1' } } } };
      if (n === 'chapter-add') return { data: { ok: true, result: { chapter: { id: 'c1' } } } };
      return { data: { ok: true, result: { scene: { id: 's1' } } } };
    });
    const created = vi.fn();
    render(<WritingStart onManuscriptCreated={created} />);
    expect(screen.getByText('What are you writing?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('writing-start-novel'));
    await waitFor(() => expect(created).toHaveBeenCalledWith('p1'));
    expect(lensRun.mock.calls.map((c) => c[1])).toEqual(['project-create', 'chapter-add', 'scene-add']);
    expect(lensRun.mock.calls[2][2]).toMatchObject({ projectId: 'p1', chapterId: 'c1' });
  });

  it('says so and does not open anything when the manuscript could not be made', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'STATE unavailable' } });
    const created = vi.fn();
    render(<WritingStart onManuscriptCreated={created} />);
    fireEvent.click(screen.getByTestId('writing-start-novel'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('STATE unavailable'));
    expect(created).not.toHaveBeenCalled();
  });

  it('poems card makes a starter poem then goes to Poetry; reading card goes to the reader', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { poem: { id: 'x' } } } });
    render(<WritingStart onManuscriptCreated={() => {}} />);
    fireEvent.click(screen.getByTestId('writing-start-poems'));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/lenses/poetry'));
    expect(lensRun).toHaveBeenCalledWith('poetry', 'poem-create', { title: 'Untitled poem', body: '' });
  });

  it('reading card goes to Literary', () => {
    render(<WritingStart onManuscriptCreated={() => {}} />);
    fireEvent.click(screen.getByTestId('writing-start-reading'));
    expect(push).toHaveBeenCalledWith('/lenses/literary');
  });
});

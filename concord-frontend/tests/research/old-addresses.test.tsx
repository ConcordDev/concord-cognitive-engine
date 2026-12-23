import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const went = vi.hoisted(() => ({ to: '' }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { went.to = to; throw new Error('NEXT_REDIRECT'); } }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/grounding/SensorGroundingPanel', () => ({ SensorGroundingPanel: () => <p>your readings</p> }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));

import Paper from '@/app/lenses/paper/page';
import Grounding from '@/app/lenses/grounding/page';
import Reasoning from '@/app/lenses/reasoning/page';
import Philosophy from '@/app/lenses/philosophy/page';
import Debate from '@/app/lenses/debate/page';
import Sensors from '@/app/lenses/grounding/sensors/page';

const CLAIMS = '/lenses/research?tab=claims';

describe('the addresses that became part of Research', () => {
  it.each([[Paper, '/lenses/research'], [Grounding, CLAIMS], [Reasoning, CLAIMS], [Philosophy, CLAIMS]])('%o', (Page, to) => { expect(() => Page()).toThrow('NEXT_REDIRECT'); expect(went.to).toBe(to); });
  it('a debate link someone shared opens that debate', async () => {
    await expect(Debate({ searchParams: Promise.resolve({ share: 'a b&c' }) })).rejects.toThrow('NEXT_REDIRECT'); expect(went.to).toBe(`${CLAIMS}&share=a%20b%26c`);
    await expect(Debate({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT'); expect(went.to).toBe(CLAIMS);
  });
  it('sensors keep a page of their own, and it says where claim checking went', () => { render(<Sensors />); expect(screen.getByText('your readings')).toBeInTheDocument(); expect(screen.getByRole('link', { name: /in Research/ })).toHaveAttribute('href', CLAIMS); });
});

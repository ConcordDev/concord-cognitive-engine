import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FounderPage from '@/app/admin/founder/page';

const { letsIn } = vi.hoisted(() => ({ letsIn: vi.fn() }));
vi.mock('@/lib/founder/gate', () => ({ founderLetsIn: letsIn }));
vi.mock('next/headers', () => ({ cookies: async () => ({ toString: () => 'concord_auth=abc' }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
vi.mock('@/components/founder/FounderApp', () => ({ FounderApp: () => <p>the founder’s screens</p> }));

describe('the founder’s page', () => {
  beforeEach(() => letsIn.mockReset());
  it('is the same "not found" for everyone the server doesn’t let in', async () => {
    letsIn.mockResolvedValue(false);
    await expect(FounderPage()).rejects.toThrow('NOT_FOUND');
  });
  it('asks with this visitor’s cookies, and opens for the founder', async () => {
    letsIn.mockResolvedValue(true);
    render(await FounderPage());
    expect(screen.getByText('the founder’s screens')).toBeInTheDocument();
    expect(letsIn).toHaveBeenCalledWith('concord_auth=abc');
  });
});

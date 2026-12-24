/** A link from a thread, a calendar day or a search opens the very record it names, in the right room. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

let search = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/lenses/x' }));
/** The page with its rooms as they are, and a stand-in that says which room and record it was handed. */
async function desk(real: () => Promise<object>) {
  return { ...(await real()), default: ({ room, start, onRoomChange }: { room: string; start: string | null; onRoomChange: (r: string) => void }) => <button type="button" onClick={() => onRoomChange('chart')}>{`${room} ${start}`}</button> };
}
vi.mock('@/components/realestate/AgentWindow', desk);
vi.mock('@/components/marketing/CampaignBoard', desk);
vi.mock('@/components/crypto/CoinCabinet', desk);

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));

import RealEstate from '@/app/lenses/realestate/page';
import Marketing from '@/app/lenses/marketing/page';
import Crypto from '@/app/lenses/crypto/page';

describe('links into the desks', () => {
  beforeEach(() => { search = ''; });
  it.each([
    ['Real Estate, a home', RealEstate, 'home=lst_1', 'listings lst_1'],
    ['Real Estate, a viewing', RealEstate, 'room=viewings&home=lst_1', 'viewings lst_1'],
    ['Real Estate, a room that does not exist', RealEstate, 'room=attic', 'listings null'],
    ['Marketing, a campaign', Marketing, 'campaign=cmp_1', 'campaigns cmp_1'],
    ['Crypto, a coin', Crypto, 'coin=bitcoin', 'holdings bitcoin'],
    ['Crypto, no link', Crypto, '', 'holdings null'],
  ])('%s', (_name, Page, q, want) => { search = q; render(<Page />); expect(screen.getByText(want)).toBeInTheDocument(); });

  it('leaves the person free to go to another room afterwards', () => {
    search = 'coin=bitcoin'; render(<Crypto />);
    fireEvent.click(screen.getByText('holdings bitcoin'));
    expect(screen.getByText('chart bitcoin')).toBeInTheDocument();
  });
});

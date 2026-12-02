// FIX-sub-worlds-010 gate, residual leg (fixer-authored, BUILDER-RULES §6
// flagged): a stored thumbnail that is not a URL at all (a sweep harness
// wrote free text into the field) was rendered straight into <img src>,
// so the browser resolved it against the page and 404'd on every render
// before the onError fallback could engage. The cure only emits the
// request for values that can be image URLs (http(s), root-relative,
// data:image) and takes the designed no-thumbnail state directly for
// anything else. Pristine: the junk value renders an <img>. Fixed: no
// <img> for the junk value; a real URL still renders one.
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { WorldCard, type SubWorld } from '@/components/sub-worlds/WorldCard';

function world(thumbnail: string): SubWorld {
  return {
    world_id: 'w1', forge_app_dtu_id: null, name: 'Probe World', description: '',
    thumbnail, kind: 'research_zone', privacy: 'public', status: 'live',
    capacity: 10, spawned_by_user_id: '0a6c582d-5029-4372-b249-530a9675509c',
    spawned_at: 0, updated_at: 0, visits: 0, unique_visitors: 0, favorites: 0,
    editors: [], popularity: 0, is_owner: false, can_edit: false,
  };
}

const props = { favorited: false, onVisit: vi.fn(), onFavorite: vi.fn() };

describe('FIX-sub-worlds-010 — junk thumbnail values never become requests', () => {
  it('renders no <img> for a free-text thumbnail value', () => {
    const { container } = render(<WorldCard world={world('tz1026220427mi thumbnail harness value')} {...props} />);
    expect(container.querySelector('img')).toBeNull();
  });

  it('still renders the <img> for a real image URL', () => {
    const { container } = render(<WorldCard world={world('https://example.com/thumb.png')} {...props} />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://example.com/thumb.png');
  });

  it('renders no <img> for an empty thumbnail', () => {
    const { container } = render(<WorldCard world={world('')} {...props} />);
    expect(container.querySelector('img')).toBeNull();
  });
});

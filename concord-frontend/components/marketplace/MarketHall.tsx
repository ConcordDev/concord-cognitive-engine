'use client';
/**
 * The Market Hall. Shoppers walk the shelves; shopkeepers run a shop from the
 * same place. Purchases are not open: a price is never shown, only "Free", and
 * no cart, checkout, fee or payout is wired here until the owner opens money.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useLensCommand } from '@/hooks/useLensCommand';
import { hallFonts } from './hall/hallFonts';
import { useHall } from './hall/useHall';
import { HallRoom } from './hall/HallRoom';
import { MyShop } from './hall/MyShop';
import { ListingsRoom } from './hall/ListingsRoom';
import { OrdersRoom } from './hall/OrdersRoom';
import { StatsRoom } from './hall/StatsRoom';
import { CodesRoom } from './hall/CodesRoom';
import { ReviewsRoom } from './hall/ReviewsRoom';
import { MessagesRoom } from './hall/MessagesRoom';
import s from './hall/hall.module.css';

const ROOMS = [['shop', 'Shop'], ['listings', 'Listings'], ['orders', 'Orders'], ['analytics', 'Analytics'], ['promotions', 'Promotions'], ['reviews', 'Reviews'], ['messages', 'Messages']] as const;
type Room = (typeof ROOMS)[number][0];

export default function MarketHall() {
  const hall = useHall();
  const { user } = useAuth();
  const [from] = useState(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));
  const asked = from.get('room') as Room | null;
  const [room, setRoom] = useState<Room>(ROOMS.some(([r]) => r === asked) ? asked! : 'shop');
  const [aim, setAim] = useState({ id: from.get('id') ?? undefined, n: 0 });
  const [mine, setMine] = useState(from.get('view') === 'mine');
  const [seller, setSeller] = useState(from.get('shop') ?? '');
  const go = (to: string, id?: string) => { setRoom(to as Room); setAim((a) => ({ id, n: a.n + 1 })); if (to === 'shop') setMine(false); hall.setSaid(null); };
  useLensCommand([
    { id: 'hall-new', keys: 'n', description: 'New listing', category: 'actions', action: () => go('listings', 'new') },
    ...ROOMS.map(([r, label], i) => ({ id: `hall-${r}`, keys: `${i + 1}`, description: `Go to ${label}`, category: 'navigation' as const, action: () => go(r) })),
  ], { lensId: 'marketplace' });
  const badge: Partial<Record<Room, number>> = { orders: hall.selling.filter((o) => o.status === 'paid').length, messages: hall.threads.filter((t) => t.unread).length };
  const key = `${room}-${aim.n}`;

  return (
    <div className={`${s.hall} ${hallFonts}`}>
      <nav className={s.rooms} aria-label="Market Hall">
        <div>{ROOMS.map(([r, label]) => <button key={r} type="button" aria-current={room === r ? 'page' : undefined} onClick={() => go(r)}>{label}{badge[r] ? <span className={s.badge}>{badge[r]}</span> : null}</button>)}</div>
      </nav>
      <div className={s.awning} aria-hidden="true" />
      <p className={s.closed}>Purchases are not open yet — listings and orders are a record here. Free listings stay free.</p>
      {hall.said && <p className={s.said} data-bad={hall.said.bad || undefined} role={hall.said.bad ? 'alert' : 'status'}>{hall.said.text}<button type="button" className={s.close} aria-label="Dismiss" onClick={() => hall.setSaid(null)}>×</button></p>}
      <div className={s.room}>
        {room === 'shop' && <div className={s.shopTabs}><button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>The hall</button><button type="button" aria-pressed={mine} onClick={() => setMine(true)}>My shop</button></div>}
        {room === 'shop' && !mine ? <HallRoom key={key} hall={hall} me={user?.id} goTo={go} first={aim.n ? aim.id : from.get('listing') ?? undefined} seller={seller} setSeller={setSeller} />
          : hall.state === 'loading' ? <p className={s.wait} role="status">Opening your shop…</p>
            : hall.state === 'failed' ? <UnlessVisitor because={hall.failure}><div className={s.wait}><p>{hall.failure}</p><button type="button" className={s.quiet} onClick={hall.retry}>Try again</button></div></UnlessVisitor>
              : room === 'shop' ? <MyShop hall={hall} goTo={go} />
                : room === 'listings' ? <ListingsRoom key={key} hall={hall} first={aim.id} />
                  : room === 'orders' ? <OrdersRoom key={key} hall={hall} goTo={go} first={aim.id} />
                    : room === 'analytics' ? <StatsRoom hall={hall} goTo={go} />
                      : room === 'promotions' ? <CodesRoom hall={hall} />
                        : room === 'reviews' ? <ReviewsRoom hall={hall} />
                          : <MessagesRoom key={key} hall={hall} first={aim.id} />}
      </div>
    </div>
  );
}

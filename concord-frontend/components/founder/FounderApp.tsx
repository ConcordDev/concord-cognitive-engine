'use client';
import { useCallback, useEffect, useState } from 'react';
import { workshopFontVars } from '@/components/conkay/workshop/workshopFonts';
import { useLoad } from '@/lib/founder/api';
import type { Screen, Today, Todo } from '@/lib/founder/types';
import { clock, when } from '@/lib/founder/words';
import { ClientsScreen } from './ClientsScreen';
import { KayBar } from './KayBar';
import { MoneyScreen } from './MoneyScreen';
import { OperatorsScreen } from './OperatorsScreen';
import { PeopleScreen } from './PeopleScreen';
import { ServicesScreen } from './ServicesScreen';
import { SystemScreen } from './SystemScreen';
import { TodayScreen } from './TodayScreen';
import { useApprove } from './useApprove';
import './founder.css';

const SCREENS: [Screen, string][] = [['today', 'Today'], ['money', 'Money'], ['people', 'People'], ['clients', 'Clients'], ['services', 'Services'], ['operators', 'Operators'], ['system', 'System']];
const fromAddress = (): Screen => SCREENS.find(([s]) => s === window.location.hash.slice(1))?.[0] ?? 'today';

/** The founder's private screens. The page only renders this after the server has let them in. */
export function FounderApp() {
  const [screen, setScreen] = useState<Screen>('today');
  const [focus, setFocus] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [now, setNow] = useState(0); // set after the page opens, so server and browser agree
  const [round, setRound] = useState(0); // goes up after anything is approved, so the open screen loads again
  const today = useLoad<Today>('/today', 30_000);
  const list = useLoad<{ todos: Todo[] }>('/todos', 10_000);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000)), moved = () => { setScreen(fromAddress()); setMenu(false); };
    tick(); moved();
    const timer = setInterval(tick, 15_000);
    window.addEventListener('hashchange', moved);
    return () => { clearInterval(timer); window.removeEventListener('hashchange', moved); };
  }, []);

  const open = useCallback((s: Screen, f: string | null = null) => {
    setScreen(s); setFocus(f); setMenu(false);
    if (window.location.hash.slice(1) !== s) window.history.pushState(null, '', `#${s}`);
    window.scrollTo?.(0, 0);
  }, []);
  const reloadToday = today.reload;
  const { ask, dialog, waiting } = useApprove({ after: () => { setRound((n) => n + 1); void reloadToday(); }, setUp: () => open('system') });
  const props = { ask, now, focus, round, busy: waiting };
  const todos = list.data?.todos ?? [];
  const day = now ? new Date(now * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';

  return (
    <main className={`founder ${workshopFontVars} ${screen === 'today' ? 'fd-glowing' : ''}`}>
      <header className="fd-head">
        <button type="button" className="fd-menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Close' : 'Menu'}</button>
        <nav className={`fd-nav ${menu ? 'fd-open' : ''}`} aria-label="Dashboard">
          {SCREENS.map(([s, name]) => <button key={s} type="button" aria-current={screen === s ? 'page' : undefined} onClick={() => open(s)}>{name}</button>)}
        </nav>
        <span className="fd-clock fd-num">{now ? `${day}, ${clock(now)}` : ''}</span>
      </header>
      {today.data && today.error && <p className="fd-stale" role="status">{today.error} These numbers are from {when(today.data.at, now || today.data.at)}.</p>}

      {screen === 'today' && (today.data && now ? <TodayScreen today={today.data} list={list} now={now} open={open} /> : <div className="fd-page"><p role="status">{today.error || 'Getting today’s numbers'}</p></div>)}
      {screen === 'money' && <MoneyScreen {...props} />}
      {screen === 'people' && <PeopleScreen {...props} />}
      {screen === 'clients' && <ClientsScreen {...props} />}
      {screen === 'services' && <ServicesScreen {...props} />}
      {screen === 'operators' && <OperatorsScreen {...props} />}
      {screen === 'system' && <SystemScreen {...props} />}

      <KayBar today={today.data} todos={todos} now={now} open={open} reload={list.reload} refresh={reloadToday} />
      {dialog}
    </main>
  );
}

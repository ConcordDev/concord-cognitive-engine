'use client';

/**
 * Wallet — The Ledger (approved 2026-12-20).
 * One view union: home / activity / pay / receive / earnings / cashout.
 * Money stays off: purchases closed, cash-out earned-only behind the
 * existing Stripe gate. Ledger + Stripe live on /api/economy/*.
 */

import { Suspense, useState, type ComponentType } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  BarChart3,
  BookOpen,
  History,
  QrCode,
  Send,
} from 'lucide-react';
import '@/components/wallet/ledger.css';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { WalletHomePanel } from '@/components/wallet/WalletHomePanel';
import { WalletActivityPanel } from '@/components/wallet/WalletActivityPanel';
import { WalletPayPanel } from '@/components/wallet/WalletPayPanel';
import { WalletCashOutPanel } from '@/components/wallet/WalletCashOutPanel';
import { WalletReceivePanel } from '@/components/wallet/WalletReceivePanel';
import { WalletEarningsPanel } from '@/components/wallet/WalletEarningsPanel';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import type { WalletPanelProps, WalletView } from '@/components/wallet/wallet-model';

const TABS: { id: WalletView; label: string; keys: string; icon: typeof BookOpen }[] = [
  { id: 'home', label: 'Ledger', keys: '1', icon: BookOpen },
  { id: 'activity', label: 'Entries', keys: '2', icon: History },
  { id: 'pay', label: 'Send', keys: '3', icon: Send },
  { id: 'receive', label: 'Receive', keys: '4', icon: QrCode },
  { id: 'earnings', label: 'Earnings', keys: '5', icon: BarChart3 },
  { id: 'cashout', label: 'Cash Out', keys: '6', icon: ArrowDownToLine },
];

const PANELS: Record<WalletView, ComponentType<WalletPanelProps>> = {
  home: WalletHomePanel,
  activity: WalletActivityPanel,
  pay: WalletPayPanel,
  receive: WalletReceivePanel,
  earnings: WalletEarningsPanel,
  cashout: WalletCashOutPanel,
};

function WalletPageInner() {
  useLensNav('wallet');
  useLensIdentity('wallet');
  const [active, setActive] = useState<WalletView>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('pay')
      ? 'pay'
      : 'home',
  );

  useLensCommand(
    [
      { id: 'wallet-home', keys: '1', description: 'Ledger', category: 'navigation', action: () => setActive('home') },
      { id: 'wallet-activity', keys: '2', description: 'Entries', category: 'navigation', action: () => setActive('activity') },
      { id: 'wallet-pay', keys: '3', description: 'Send', category: 'navigation', action: () => setActive('pay') },
      { id: 'wallet-receive', keys: '4', description: 'Receive', category: 'navigation', action: () => setActive('receive') },
      { id: 'wallet-earnings', keys: '5', description: 'Earnings', category: 'navigation', action: () => setActive('earnings') },
      { id: 'wallet-cashout', keys: '6', description: 'Cash Out', category: 'navigation', action: () => setActive('cashout') },
      // FIX-wallet-009: the b/s/w actions are NOT global. A global lens
      // command bypasses the editable-target guard in useLensCommand, so
      // these letters fired Add/Pay/Cash Out from inside form fields and
      // never reached the text (typing "wallet" saved "allet"). As plain
      // lens commands they still switch views from page chrome, and field
      // keystrokes belong to the field.
      { id: 'wallet-buy', keys: 'b', description: 'Add cash', category: 'actions', action: () => setActive('home') },
      { id: 'wallet-send', keys: 's', description: 'Send', category: 'actions', action: () => setActive('pay') },
      { id: 'wallet-withdraw', keys: 'w', description: 'Cash Out', category: 'actions', action: () => setActive('cashout') },
      { id: 'wallet-search-tx', keys: '/', description: 'Search entries', category: 'navigation', action: () => setActive('activity') },
    ],
    { lensId: 'wallet' },
  );

  const Panel = PANELS[active];


  return (
    <MotionConfig reducedMotion="user">
      <NorthStarFrame
        lensId="wallet"
        crumb="Wallet"
        subtitle="Concord Coin, kept honestly — every entry names who, how much, what fee"
        tabs={TABS}
        activeTab={active}
        onTab={(id) => setActive(id as WalletView)}
        tabsLabel="Wallet views"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            <div className="ledger">
              <Panel onNavigate={setActive} />
            </div>
          </motion.div>
        </AnimatePresence>
      </NorthStarFrame>
    </MotionConfig>
  );
}

export default function WalletPage() {
  return (
    <LensShell lensId="wallet" asMain={false}>

      <DepthBadge lensId="wallet" size="sm" className="ml-2" />
      <Suspense
        fallback={
          <div className="px-4 pt-6 sm:px-6 lg:px-8">
            <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Wallet</h1>
            <div className="h-48 animate-pulse rounded-2xl border border-white/10 bg-[#111]" />
          </div>
        }
      >
        <WalletPageInner />
      </Suspense>
    </LensShell>
  );
}

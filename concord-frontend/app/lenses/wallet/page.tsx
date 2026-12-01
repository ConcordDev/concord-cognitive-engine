'use client';

/**
 * Wallet — Cash App home for Concord Coin.
 * One view union: home / activity / pay / cashout / tools.
 * Ledger + Stripe live on /api/economy/*; P2P macros live in WalletParityHub.
 */

import { Suspense, useState, type ComponentType } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  BarChart3,
  History,
  Send,
  Wallet,
} from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { WalletBadge } from '@/components/economy/WalletBadge';
import { WalletWidget } from '@/components/wallet/WalletWidget';
import { WalletHomePanel } from '@/components/wallet/WalletHomePanel';
import { WalletActivityPanel } from '@/components/wallet/WalletActivityPanel';
import { WalletPayPanel } from '@/components/wallet/WalletPayPanel';
import { WalletCashOutPanel } from '@/components/wallet/WalletCashOutPanel';
import { WalletToolsPanel } from '@/components/wallet/WalletToolsPanel';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import type { WalletPanelProps, WalletView } from '@/components/wallet/wallet-model';

const TABS: { id: WalletView; label: string; keys: string; icon: typeof Wallet }[] = [
  { id: 'home', label: 'Home', keys: '1', icon: Wallet },
  { id: 'activity', label: 'Activity', keys: '2', icon: History },
  { id: 'pay', label: 'Pay', keys: '3', icon: Send },
  { id: 'cashout', label: 'Cash Out', keys: '4', icon: ArrowDownToLine },
  { id: 'tools', label: 'Tools', keys: '5', icon: BarChart3 },
];

const PANELS: Record<WalletView, ComponentType<WalletPanelProps>> = {
  home: WalletHomePanel,
  activity: WalletActivityPanel,
  pay: WalletPayPanel,
  cashout: WalletCashOutPanel,
  tools: WalletToolsPanel,
};

function WalletPageInner() {
  useLensNav('wallet');
  useLensIdentity('wallet');
  const [active, setActive] = useState<WalletView>('home');

  useLensCommand(
    [
      { id: 'wallet-home', keys: '1', description: 'Home', category: 'navigation', action: () => setActive('home') },
      { id: 'wallet-activity', keys: '2', description: 'Activity', category: 'navigation', action: () => setActive('activity') },
      { id: 'wallet-pay', keys: '3', description: 'Pay', category: 'navigation', action: () => setActive('pay') },
      { id: 'wallet-cashout', keys: '4', description: 'Cash Out', category: 'navigation', action: () => setActive('cashout') },
      { id: 'wallet-tools', keys: '5', description: 'Tools', category: 'navigation', action: () => setActive('tools') },
      // FIX-wallet-009: the b/s/w actions are NOT global. A global lens
      // command bypasses the editable-target guard in useLensCommand, so
      // these letters fired Add/Pay/Cash Out from inside form fields and
      // never reached the text (typing "wallet" saved "allet"). As plain
      // lens commands they still switch views from page chrome, and field
      // keystrokes belong to the field.
      { id: 'wallet-buy', keys: 'b', description: 'Add cash', category: 'actions', action: () => setActive('home') },
      { id: 'wallet-send', keys: 's', description: 'Pay', category: 'actions', action: () => setActive('pay') },
      { id: 'wallet-withdraw', keys: 'w', description: 'Cash Out', category: 'actions', action: () => setActive('cashout') },
      { id: 'wallet-search-tx', keys: '/', description: 'Search activity', category: 'navigation', action: () => setActive('activity') },
    ],
    { lensId: 'wallet' },
  );

  const Panel = PANELS[active];


  return (
    <MotionConfig reducedMotion="user">
      <NorthStarFrame
        lensId="wallet"
        crumb="Wallet"
        subtitle="Concord Coin balance, ledger, peer payments and cash-out"
        actions={
          <>
            <WalletBadge />
            <WalletWidget compact />
          </>
        }
        tabs={TABS}
        activeTab={active}
        onTab={(id) => setActive(id as WalletView)}
        tabsLabel="Wallet views"
        cta={{ label: 'Pay someone', icon: Send, onClick: () => setActive('pay'), title: 'Send Concord Coin (S)' }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
          >
            <Panel onNavigate={setActive} />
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

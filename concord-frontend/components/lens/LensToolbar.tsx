'use client';

/**
 * LensToolbar — the right side of every lens header row.
 *
 * Lens north stars (docs/lens-northstar) keep lens chrome nearly empty: no Ask
 * button, DTU count or tool strip competing with the lens. So the toolbar is
 * one "⋯" menu (Ask, Kay, and every MOUNTED lens tool from lib/lens-dock —
 * capture, assistant, agent, connections, cross-lens panels, activity) plus
 * share and export, which own their own dialogs. Shortcuts are unchanged and
 * listed in the menu. Nothing here is decorative: a tool only appears when it
 * is mounted and will actually open.
 */

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bot, CircleDot, History, LayoutPanelLeft, MessageCircle, MoreHorizontal, Network, Plus, Sparkles,
} from 'lucide-react';
import { useConkayInitiativeStore } from '@/components/conkay/conkayInitiativeStore';
import { apiHelpers } from '@/lib/api/client';
import { openLensTool, useAvailableLensTools, type LensTool } from '@/lib/lens-dock';
import { ContentPublisher } from '@/components/lens/ContentPublisher';
import { useLensPublishTarget } from '@/lib/lens-publish-target';
import { ExportMenu } from '@/components/common/ExportMenu';
import { useAuth } from '@/hooks/useAuth';
import { canViewRepairTelemetry } from '@/components/repair-telemetry/repair-access';
import { rememberOverlayOpener } from '@/lib/a11y/overlay-keyboard';

const TOOLS: Array<{ tool: LensTool; icon: ComponentType<{ className?: string }>; label: string; shortcut?: string }> = [
  { tool: 'capture', icon: Plus, label: 'Quick capture', shortcut: '⌘N' },
  { tool: 'assistant', icon: Sparkles, label: 'Assistant', shortcut: '⌘/' },
  { tool: 'agent', icon: Bot, label: 'Agent mode' },
  { tool: 'connections', icon: Network, label: 'Cross-domain connections' },
  { tool: 'panels', icon: LayoutPanelLeft, label: 'Cross-lens panels' },
  { tool: 'activity', icon: History, label: 'Activity' },
];

const itemCls =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-50';

function PublisherForLens({ domain }: { domain: string }) {
  const saved = useLensPublishTarget(domain);
  return (
    <ContentPublisher
      domain={domain}
      artifactId={saved?.id}
      title={saved?.title || ''}
      compact
      className="[&>button]:h-11 [&>button]:w-11 [&>button]:justify-center [&>button]:px-0"
    />
  );
}

export function LensToolbar({ domain, domainLabel }: { domain: string; domainLabel: string }) {
  const available = useAvailableLensTools();
  const { user } = useAuth();
  // repair-telemetry-001: an operator-gated surface shows no
  // Export to a viewer the gate turns away.
  const exportGated = domain === 'repair-telemetry' && !canViewRepairTelemetry(user);
  const kayPending = useConkayInitiativeStore((s) => s.pending.length);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery<{ items?: unknown[]; total?: number }>({
    queryKey: ['domain-context', domain],
    queryFn: () =>
      apiHelpers.lens
        .list(domain, { limit: 5 })
        .then((r) => r.data as { items?: unknown[]; total?: number })
        .catch(() => ({ items: [], total: 0 })),
    staleTime: 30_000,
    retry: 0,
    enabled: open,
  });
  // The lens's DTU total (lens.list's `total`). Rendered WITH its noun in
  // the menu — a bare number beside "Ask about …" counted nothing named
  // (Commonsense F9's badge "2"; the Badge Settlement, register A2).
  const dtuCount = data?.total || data?.items?.length || 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const run = (fn: () => void) => () => { setOpen(false); fn(); };

  // Menu-button keyboard contract (FIX-energy-010): opening the menu
  // moves focus to its first item; Tab closes the menu and lets focus
  // proceed (a menu never holds Tab the way a dialog does — WAI-ARIA
  // menu-button pattern); arrows cycle the items; Escape closes and
  // returns focus to the trigger.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open ]);

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      // FIX-plugins-002: closing on keydown unmounts the focused item,
      // so the browser's default Tab restarts from the first page
      // control (the skip link). Close and move focus to the next
      // (or previous, with Shift) control after the trigger instead.
      e.preventDefault();
      setOpen(false);
      const focusables = Array.from(document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => !menuRef.current?.contains(el));
      const idx = buttonRef.current ? focusables.indexOf(buttonRef.current) : -1;
      const ordered = e.shiftKey ? focusables.slice(0, idx).reverse() : focusables.slice(idx + 1);
      let landed = false;
      for (const el of ordered) { el.focus(); if (document.activeElement === el) { landed = true; break; } }
      if (!landed) buttonRef.current?.focus();
      return;
    }
    if (e.key === 'Escape') {
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || []);
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown'
      ? items[(idx + 1) % items.length]
      : items[(idx - 1 + items.length) % items.length];
    next?.focus();
  };

  return (
    <div className="flex flex-shrink-0 items-center gap-0.5">
      <PublisherForLens domain={domain} />
      {!exportGated && <ExportMenu domain={domain} />}
      <div className="relative" ref={ref} onKeyDown={open ? onMenuKeyDown : undefined}>
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="relative flex h-11 w-11 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
          aria-label="Lens tools"
          aria-expanded={open}
          aria-haspopup="menu"
          title="Lens tools"
          data-testid="lens-tools-menu"
        >
          <MoreHorizontal className="h-4 w-4" />
          {kayPending > 0 && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-teal-400" aria-hidden="true" />}
        </button>
        {open && (
          <div ref={menuRef} role="menu" onClickCapture={() => rememberOverlayOpener(buttonRef.current)} className="absolute right-0 top-full z-50 mt-1.5 w-60 rounded-xl border border-white/10 bg-[#141414] p-1 shadow-2xl">
            {/* Finding 9 (FIX-market-007): "Ask about {lens}" used to be a
              plain link to /lenses/chat?context={lens} — a full navigation
              away from the lens, and the question (and the lens's own
              state) was lost. The lens already mounts an in-lens Agent
              panel (LensAgentFab, scoped to this lens by lensId +
              lensPrompt) reachable through the lens dock's 'agent' tool,
              which this menu already lists. So Ask opens that panel in
              place — the user stays in the lens and asks there. Only when
              the agent tool is not mounted (a lens without the panel) does
              Ask fall back to the chat-lens link, which still carries the
              lens context. */}
            {available.has('agent') ? (
              <button role="menuitem" type="button" className={itemCls} onClick={run(() => openLensTool('agent'))} data-testid="lens-tool-ask">
                <MessageCircle className="h-4 w-4 text-zinc-500" />
                <span className="flex-1">Ask about {domainLabel}</span>
                {dtuCount > 0 && <span className="font-mono text-[11px] text-zinc-500">{dtuCount.toLocaleString()} DTUs</span>}
              </button>
            ) : (
              <a role="menuitem" href={`/lenses/chat?context=${encodeURIComponent(domain)}`} className={itemCls}>
                <MessageCircle className="h-4 w-4 text-zinc-500" />
                <span className="flex-1">Ask about {domainLabel}</span>
                {dtuCount > 0 && <span className="font-mono text-[11px] text-zinc-500">{dtuCount.toLocaleString()} DTUs</span>}
              </a>
            )}
            {domain !== 'chat' && (
              <button role="menuitem" type="button" className={itemCls} onClick={run(() => window.dispatchEvent(new Event('conkay:summon')))} data-testid="lens-tool-kay">
                <CircleDot className="h-4 w-4 text-zinc-500" />
                <span className="flex-1">Kay{kayPending > 0 ? ` · ${kayPending} waiting` : ''}</span>
                <kbd className="font-mono text-[11px] text-zinc-500">⌘J</kbd>
              </button>
            )}
            {TOOLS.filter((t) => available.has(t.tool)).map(({ tool, icon: Icon, label, shortcut }) => (
              <button key={tool} role="menuitem" type="button" className={itemCls} onClick={run(() => openLensTool(tool))} data-testid={`lens-tool-${tool}`}>
                <Icon className="h-4 w-4 text-zinc-500" />
                <span className="flex-1">{label}</span>
                {shortcut && <kbd className="font-mono text-[11px] text-zinc-500">{shortcut}</kbd>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default LensToolbar;

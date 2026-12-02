// concord-frontend/app/lenses/dx-platform/page.tsx
//
// DX Platform onboarding lens — step-by-step install → sign-in → first
// detector → first wallet debit. Replaces the old "paste a key from
// /api-keys" instructions with the new OAuth flow shipped in phase 7.4.
// Doubles as marketing collateral; the screenshots used in the VS Code
// Marketplace + JetBrains Marketplace listings come from this page.

"use client";

import { useEffect, useState, useCallback } from "react";
import { useLensCommand } from '@/hooks/useLensCommand';
import { Rocket, SlidersHorizontal, Terminal, Activity } from 'lucide-react';
import Link from "next/link";
import { LensShell } from "@/components/lens/LensShell";
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { DevToolingPulse } from "@/components/dx-platform/DevToolingPulse";
import { DxWorkbench } from "@/components/dx-platform/DxWorkbench";
import { SeverityWeightsPanel } from "@/components/dx-platform/SeverityWeightsPanel";
import { ShadowsPanel } from "@/components/dx-platform/ShadowsPanel";
import { IdeWindowChrome } from "@/components/dx-platform/IdeWindowChrome";
import { JsonSyntaxBlock } from "@/components/dx-platform/JsonSyntaxBlock";

interface OnboardingProgress {
  installed?: { vscode?: boolean; jetbrains?: boolean };
  signedIn?: boolean;
  firstDetector?: boolean;
  firstDebit?: boolean;
}

type DxView = 'start' | 'tune' | 'workbench' | 'pulse';

const VIEWS: { id: DxView; label: string; keys: string; hint: string; icon: typeof Rocket }[] = [
  { id: 'start', label: 'Get started', keys: '1', hint: 'Install, sign in, first detector, first debit', icon: Rocket },
  { id: 'tune', label: 'Tune', keys: '2', hint: 'Per-codebase severity weights and shadow DTUs', icon: SlidersHorizontal },
  { id: 'workbench', label: 'Workbench', keys: '3', hint: 'Chat with a codebase, review diffs, search, CI gate', icon: Terminal },
  { id: 'pulse', label: 'Pulse', keys: '4', hint: 'Live developer-tooling pulse', icon: Activity },
];


export default function DxPlatformPage() {
  const [view, setView] = useState<DxView>('start');
  useLensCommand([
    ...VIEWS.map((v) => ({
      id: `dx-platform-${v.id}`,
      keys: v.keys,
      description: `${v.label} — ${v.hint}`,
      category: 'navigation' as const,
      action: () => setView(v.id),
    })),
  ], { lensId: 'dx-platform' });

  const [progress, setProgress] = useState<OnboardingProgress>({});

  // Pull live progress from the server when available — falls back to
  // localStorage hint so anonymous browsers can still see the steps.
  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/lens/run", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: "dx", name: "onboarding_progress" }),
      });
      if (r.ok) {
        const data = await r.json();
        // The outer `ok` from POST /api/lens/run is just a transport flag —
        // the macro's own payload lives under `.result`.
        if (data?.result?.progress) setProgress(data.result.progress);
      }
    } catch { /* anonymous user — skip */ }
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  return (
    <LensShell lensId="dx-platform" asMain={false}>

      <DepthBadge lensId="dx-platform" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="dx-platform"
        crumb="DX Platform"
        subtitle={view === 'start' ? `Detectors, repair-cortex proposals, per-codebase severity tuning, and shadow-DTU cross-file context, streamed live to your editor. Pay-as-you-go via your Concord Coin wallet.` : VIEWS.find((v) => v.id === view)!.hint}
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, icon: v.icon, keys: v.keys, hint: v.hint }))}
        activeTab={view}
        onTab={(id) => setView(id as DxView)}
        tabsLabel="DX views"
        cta={{ label: 'Index a codebase', icon: Terminal, onClick: () => setView('workbench'), title: 'Open the DX workbench' }}
      >
        <div className="max-w-4xl space-y-8">
{view === 'start' && (<>
        {/* Real IDE-chrome visual identity — this product IS an editor
            extension, so its landing page should read as one. The JSON
            snippet is a real, hand-written example of the exact shape
            dx.weighted_findings returns (server/lib/dx/severity-evo.js),
            explicitly labeled as illustrative, not live/personalized data. */}
        <IdeWindowChrome title="Concord DX — VS Code" tabs={[{ label: 'detector-output.json', active: true }, { label: 'settings.json' }]}>
          <JsonSyntaxBlock
            value={{
              id: 'no-unused-vars:src/api/client.ts:42',
              category: 'code-quality',
              severity: 'high',
              _baseSeverity: 'medium',
              _codebaseWeight: 1.6,
              message: 'Unused import "legacyFetch" — dead since the fetch-wrapper migration',
            }}
            caption="Example detector finding — shape matches what streams to your editor via dx.weighted_findings. Not live data."
          />
        </IdeWindowChrome>

        {/* Step-by-step onboarding */}
        <section aria-labelledby="onboarding-heading" className="space-y-3">
          <h2 id="onboarding-heading" className="text-lg font-medium">Get started in 4 steps</h2>

          <Step
            n={1}
            title="Install the extension for your editor"
            done={Boolean(progress.installed?.vscode || progress.installed?.jetbrains)}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <ExtCard
                title="VS Code"
                unavailable="The Concord DX extension is not published yet — use the web editor (no install) to try DX now. When it ships it will be listed on the VS Code Marketplace as 'Concord DX'."
                helper="search 'Concord DX' in the Extensions tab"
              />
              <ExtCard
                title="JetBrains"
                unavailable="The Concord DX plugin is not published yet — use the web editor (no install) to try DX now. When it ships it will be listed on the JetBrains Marketplace."
                helper="IntelliJ / WebStorm / PyCharm / GoLand / etc."
              />
              <ExtCard
                title="Web editor (no install)"
                href="/lenses/dx-platform/web-editor"
                helper="Monaco in browser; for trial + demo only"
              />
            </div>
          </Step>

          <Step n={2} title="Click 'Sign in with Concord'" done={Boolean(progress.signedIn)}>
            <p className="text-zinc-400">
              In your IDE, click the Concord status-bar item (VS Code) or
              <code className="mx-1 px-1 rounded bg-zinc-900">Tools → Concord → Sign in</code>
              (JetBrains). Your browser opens; sign in to your Concord account
              and click <strong>Allow</strong>.
            </p>
            <p className="text-zinc-400 text-sm mt-2">
              Token lands in your OS keychain (vscode.SecretStorage / JetBrains
              PasswordSafe). No file on disk; no plaintext settings; nothing
              synced to the cloud beyond the token grant itself.
            </p>
          </Step>

          <Step n={3} title="Run your first detector pass" done={Boolean(progress.firstDetector)}>
            <p className="text-zinc-400">
              Open any file. Within seconds the Concord side panel populates
              with detector findings — stale code, orphan modules, perf
              hotspots, secret leaks, citation-consent gaps, and more. Click
              a finding to see the repair-cortex preview.
            </p>
            <p className="text-zinc-400 text-sm mt-2">
              The first pass per codebase runs the full grid (22 detectors). After
              that, only changed-file findings recompute on save — typically &lt;200ms.
            </p>
          </Step>

          <Step n={4} title="See your first wallet debit" done={Boolean(progress.firstDebit)}>
            <p className="text-zinc-400">
              Each macro call your editor makes debits your Concord Coin wallet.
              Reads cost a fraction of a cent; the first 10,000 reads/month and
              1,000 writes/month are free. Watch the debit appear in the
              <Link href="/lenses/dx-platform/billing" className="underline mx-1">billing dashboard</Link>
              live.
            </p>
            <p className="text-zinc-400 text-sm mt-2">
              The platform pays for itself in proportion to how much you use it.
              Royalty cascade applies: every fix accepted writes a citation back
              to the substrate; if your fix-flow becomes a popular pattern, you
              earn perpetual royalties from downstream users.
            </p>
          </Step>
        </section>

        {/* Quick-link grid (kept from the old page so external bookmarks still resolve) */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Card title="Billing dashboard" href="/lenses/dx-platform/billing">
            CC balance, last-7d usage, top macros, current-minute quota.
          </Card>
          {/* FIX-expert-mode-008: this card linked to /api-keys, a page
              retired when phase 7.4 replaced pasted keys with the OAuth
              flow (see this file's header). No such route exists, so
              Next.js prefetch 404'd on every render of the grid. The
              card now opens the onboarding view that documents the
              current flow instead of promising a dead page. */}
          <button
            type="button"
            onClick={() => setView('start')}
            className="block rounded-2xl border border-white/10 bg-[#111] p-4 text-left hover:border-white/20"
          >
            <div className="font-medium">API access</div>
            <div className="mt-1 text-sm text-zinc-400">Connect tools with the OAuth sign-in flow — pasted plugin keys were retired in phase 7.4.</div>
          </button>
          <button
            type="button"
            onClick={() => setView('tune')}
            className="block rounded-2xl border border-white/10 bg-[#111] p-4 text-left hover:border-white/20"
          >
            <div className="font-medium">Per-codebase severity</div>
            <div className="mt-1 text-sm text-zinc-400">How weights tune over time — your fixes shape your team&apos;s lints.</div>
          </button>
        </section>

        {/* How it works (architecture, for the curious) */}
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <h2 className="text-lg font-medium mb-2">How it works</h2>
          <ol className="list-decimal pl-5 space-y-1 text-zinc-400">
            <li>You sign in once via the browser (RFC 8252 loopback redirect to <code>/oauth/dx</code>).</li>
            <li>The IDE plugin spawns the bundled <code>concord-lsp</code> server locally.</li>
            <li>Plugin opens a workspace → <code>dx.register_codebase</code> stamps a codebase id.</li>
            <li>File save → <code>detectors.runAll(codebaseId)</code> runs (mostly local; council macros call the cloud).</li>
            <li>Findings stream over the LSP → gutter diagnostics + side-panel rows.</li>
            <li>Repair-cortex proposes fixes → Accept / Ignore / Reject buttons.</li>
            <li>Decisions feed <code>dx.record_fix_decision</code> → severity weights tune per-codebase.</li>
            <li>Each macro call debits your CC wallet via the existing royalty cascade.</li>
            <li>Fix patterns published as DTUs earn perpetual royalties when downstream teams cite them.</li>
          </ol>
        </section>

        {/* Privacy */}
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <h2 className="text-lg font-medium mb-2">Privacy</h2>
          <ul className="list-disc pl-5 space-y-1 text-zinc-400">
            <li><strong>Code never leaves your machine</strong> in the LSP path. Findings are computed locally by the bundled <code>concord-lsp</code>.</li>
            <li><strong>DTU citations</strong> sync to the substrate only when you choose to publish — never automatically.</li>
            <li><strong>Tokens</strong> live in OS keychain (<code>vscode.SecretStorage</code> / JetBrains <code>PasswordSafe</code>), not in workspace settings or sync.</li>
            <li><strong>Council macros</strong> (the small subset that consult the conscious brain for repair suggestions) round-trip to the cloud; you can disable them per-rule via severity weights.</li>
          </ul>
        </section>

</>)}
{view === 'tune' && (<>
        {/* Per-codebase severity weights — the real dx.list_codebases /
            dx.list_weights registry the "Per-codebase severity" quick-link
            card above points at (id="severity"). */}
        <SeverityWeightsPanel />

        {/* Shadow DTUs — the real `dx.list_shadows` cross-file-context store
            the plugin writes via `dx.upsert_shadow`. Previously computed
            with no frontend surface at all. */}
        <ShadowsPanel />

</>)}
{view === 'workbench' && (
            <section aria-labelledby="workbench-heading" className="space-y-3">
              <h2 id="workbench-heading" className="text-lg font-medium">DX workbench</h2>
              <p className="text-sm text-zinc-400">
                Index a codebase by pasting files, then ask questions about it,
                review diffs, search across files, share findings with a team,
                tune detectors, track usage, and emit a CI gate — all in-browser.
              </p>
              <DxWorkbench />
            </section>
          )}
          {view === 'pulse' && (
            <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
            <DevToolingPulse />
          </section>
          )}
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}

function Step({
  n, title, done, children,
}: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <div className={`rounded rounded-2xl border p-4 ${done ? "border-emerald-700/40 bg-emerald-950/10" : "border-white/10 bg-[#111]"}`}>
      <div className="flex items-center gap-3 mb-2">
        <span className={`grid place-items-center w-7 h-7 rounded-full font-semibold text-sm ${done ? "bg-emerald-600 text-zinc-950" : "bg-zinc-800 text-zinc-300"}`}>
          {done ? "✓" : n}
        </span>
        <h3 className="font-medium">{title}</h3>
      </div>
      <div className="ml-10">{children}</div>
    </div>
  );
}

function ExtCard({ title, href, helper, unavailable }: { title: string; href?: string; helper: string; unavailable?: string }) {
  // FIX-dx-platform-011 (Get Started leg): an unpublished extension gets
  // no link at all — the card states the not-published truth and routes
  // to the web editor instead of sending users to a marketplace 404.
  // (The panels' half of this ticket landed in the audit sweep; these
  // cards still carried the dead listings.)
  if (unavailable || !href) {
    return (
      <div className="block rounded-2xl border border-white/10 bg-[#111] p-3 opacity-80">
        <div className="font-medium text-stone-100">{title}</div>
        <div className="text-xs text-zinc-400 mt-1">{unavailable}</div>
        <div className="text-xs text-zinc-500 mt-1">{helper}</div>
      </div>
    );
  }
  const isExternal = href.startsWith("http");
  return (
    <a
      href={href}
      target={isExternal ? "_blank" : undefined}
      rel={isExternal ? "noreferrer" : undefined}
      className="block rounded-2xl border border-white/10 bg-[#111] p-3 hover:border-teal-400/60 transition"
    >
      <div className="font-medium text-stone-100">{title}</div>
      <div className="text-xs text-zinc-400 mt-1">{helper}</div>
    </a>
  );
}

function Card({ title, href, children }: { title: string; href: string; children: React.ReactNode }) {
  const isExternal = href.startsWith("http");
  const Wrapper = isExternal ? "a" : Link;
  return (
    <Wrapper
      href={href}
      target={isExternal ? "_blank" : undefined}
      rel={isExternal ? "noreferrer" : undefined}
      className="block rounded-2xl border border-white/10 bg-[#111] p-4 hover:border-white/20"
    >
      <div className="font-medium">{title}</div>
      <div className="text-sm text-zinc-400 mt-1">{children}</div>
    </Wrapper>
  );
}

'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  MonitorSmartphone,
  QrCode,
  Share,
} from 'lucide-react';
import {
  detectBrowserInstallPlatform,
  isInstalledPwa,
  type InstallPlatform,
  type InstallPromptEvent,
} from '@/lib/pwa/install';

const PairingPanel = dynamic(() => import('./PairingPanel'), {
  ssr: false,
  loading: () => (
    <p className="mt-3 text-sm text-zinc-400">Loading secure pairing…</p>
  ),
});
const PairClaimPanel = dynamic(() => import('./PairClaimPanel'), {
  ssr: false,
  loading: () => (
    <p className="mb-5 rounded-2xl border border-cyan-500/20 p-4 text-sm text-zinc-400">
      Loading secure sign-in…
    </p>
  ),
});

type Props = {
  nextPath: string;
  pairCode?: string;
};

const instructions: Partial<Record<InstallPlatform, { title: string; steps: string[]; note: string }>> = {
  'ios-safari': {
    title: 'Install on iPhone or iPad',
    steps: [
      'Tap the Share button in Safari.',
      'Choose Add to Home Screen.',
      'Tap Add.',
    ],
    note: 'Concord then opens in its own app window.',
  },
  'ios-other': {
    title: 'Open in Safari to install',
    steps: ['Tap Share in this browser.', 'Choose Open in Safari.', 'Follow Add to Home Screen.'],
    note: 'iPhone and iPad web-app installation is controlled by Safari.',
  },
  'desktop-safari': {
    title: 'Install with Safari',
    steps: ['Open File in the macOS menu bar.', 'Choose Add to Dock.', 'Choose Add.'],
    note: 'On Safari versions without Add to Dock, keep concord-os.org as a bookmark.',
  },
  'desktop-firefox': {
    title: 'Install with Firefox',
    steps: [
      'Open the Firefox page actions or main menu.',
      'Choose Install this site as an app when Firefox offers it.',
      'If the install action is not offered, bookmark this page and pin it from your desktop or dock.',
    ],
    note: 'Firefox support for installable web apps depends on the desktop operating system.',
  },
};

export default function DownloadPage({ nextPath, pairCode = '' }: Props) {
  const [platform, setPlatform] = useState<InstallPlatform>('other');
  const [installed, setInstalled] = useState(false);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [showPairing, setShowPairing] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setPlatform(detectBrowserInstallPlatform());
      setInstalled((current) => current || isInstalledPwa());
    });

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
      setPlatform('chromium');
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (response) => {
        if (cancelled) return;
        const body = await response.json().catch(() => null);
        setSignedIn(response.ok && Boolean(body?.user || body?.ok));
      })
      .catch(() => {
        if (!cancelled) setSignedIn(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    setInstalling(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') setInstalled(true);
      setPrompt(null);
    } finally {
      setInstalling(false);
    }
  };

  const browserInstructions = instructions[platform];
  const downloadReturnPath = `/download?next=${encodeURIComponent(nextPath)}`;

  return (
    <main
      className="min-h-screen bg-[#080a0f] px-4 py-10 text-zinc-100 sm:px-6 sm:py-16"
      data-testid="download-page"
    >
      <div className="mx-auto w-full max-w-5xl">
        <header className="max-w-3xl">
          <p className="mb-4 flex items-center gap-2 text-sm font-medium tracking-[0.18em] text-cyan-300">
            <MonitorSmartphone className="h-4 w-4" />
            CONCORD FOR THIS DEVICE
          </p>
          <h1 className="text-4xl font-semibold tracking-tight text-white sm:text-6xl">
            Install Concord. Keep your work one tap away.
          </h1>
          <p className="mt-5 max-w-2xl text-base leading-7 text-zinc-300 sm:text-lg">
            Concord is a full web app. Install it from the browser for an app-like
            window, offline notices, and the same account everywhere.
          </p>
        </header>

        {pairCode && (
          <div className="mt-8">
            <PairClaimPanel initialCode={pairCode} nextPath={nextPath} />
          </div>
        )}

        <div className="mt-10 grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
          <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-7">
            {installed ? (
              <div data-testid="already-installed">
                <CheckCircle2 className="h-9 w-9 text-emerald-300" />
                <h2 className="mt-4 text-2xl font-semibold text-white">Concord is already installed</h2>
                <p className="mt-2 text-sm leading-6 text-zinc-300">
                  This browser recognizes the installed app.
                </p>
                <Link
                  href={nextPath}
                  className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-200"
                >
                  Open Concord <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            ) : (
              <div>
                <Download className="h-9 w-9 text-cyan-300" />
                <p className="mt-4 text-sm text-zinc-400">Progressive web app</p>
                <h2 className="mt-1 text-2xl font-semibold text-white">
                  {browserInstructions?.title || 'Install from your browser'}
                </h2>
                {prompt ? (
                  <>
                    <p className="mt-3 text-sm leading-6 text-zinc-300">
                      Your browser confirms Concord can be installed on this device.
                    </p>
                    <button
                      type="button"
                      onClick={() => void install()}
                      disabled={installing}
                      className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-60"
                    >
                      <Download className="h-4 w-4" />
                      {installing ? 'Opening installer…' : 'Install Concord'}
                    </button>
                  </>
                ) : browserInstructions ? (
                  <div className="mt-5">
                    <ol className="space-y-3">
                      {browserInstructions.steps.map((step, index) => (
                        <li key={step} className="flex gap-3 text-sm leading-6 text-zinc-200">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-cyan-400/10 font-mono text-xs text-cyan-200">
                            {index + 1}
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="mt-4 text-xs leading-5 text-zinc-500">
                      {browserInstructions.note}
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 text-sm leading-6 text-zinc-300">
                    Open this site’s browser menu and look for <strong className="text-white">Install</strong>,
                    {' '}<strong className="text-white">Add to Home Screen</strong>, or{' '}
                    <strong className="text-white">Add to Dock</strong>.
                  </p>
                )}
                <Link
                  href={nextPath}
                  className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-cyan-200 underline decoration-cyan-500/40 underline-offset-4"
                >
                  Continue in the browser <ExternalLink className="h-4 w-4" />
                </Link>
              </div>
            )}
          </section>

          <aside className="rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-7">
            <QrCode className="h-7 w-7 text-cyan-300" />
            <h2 className="mt-4 text-xl font-semibold text-white">Install on your phone</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-300">
              Scan with the phone camera to open the public download page.
            </p>
            <div className="mt-5 flex justify-center rounded-2xl bg-white p-3">
              {/* The QR is generated by server/lib/qr-svg.js, keeping QR code bytes out of this bundle. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/api/pwa/download-qr.svg"
                width={220}
                height={220}
                alt="QR code for https://concord-os.org/download?from=qr"
                className="h-auto w-full max-w-[220px]"
              />
            </div>
            <a
              href="https://concord-os.org/download?from=qr"
              className="mt-4 block break-all text-center font-mono text-xs text-zinc-400 underline underline-offset-4"
            >
              concord-os.org/download?from=qr
            </a>
          </aside>
        </div>

        <section className="mt-5 rounded-3xl border border-white/10 bg-white/[0.025] p-5 sm:p-7">
          <div className="flex items-start gap-3">
            <Share className="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-white">Carry your sign-in to your phone</h2>
              <p className="mt-1 text-sm leading-6 text-zinc-400">
                Create a one-use QR and browser code from this signed-in session.
                Your phone receives normal Concord cookies; no account password is shared.
              </p>
              {signedIn === true && !showPairing && (
                <button
                  type="button"
                  onClick={() => setShowPairing(true)}
                  className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-cyan-400/30 px-4 py-2 text-sm font-medium text-cyan-100 hover:bg-cyan-400/10"
                >
                  Bring sign-in to my phone
                </button>
              )}
              {signedIn === true && showPairing && (
                <div className="mt-4"><PairingPanel nextPath={nextPath} /></div>
              )}
              {signedIn === false && (
                <Link
                  href={`/login?from=${encodeURIComponent(downloadReturnPath)}`}
                  className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-cyan-200 underline underline-offset-4"
                >
                  Sign in to create a phone code <ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </div>
          </div>
        </section>

        <section className="mt-5 grid gap-4 rounded-3xl border border-white/10 bg-white/[0.025] p-5 sm:grid-cols-2 sm:p-7">
          <div>
            <h2 className="text-lg font-semibold text-white">Native app stores</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">
              No Concord iOS or Android app is published yet, so this page does not send you
              to a placeholder store listing.
            </p>
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">Concordia desktop player</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">
              The packaged native player is not built. Concordia currently runs in the browser.
            </p>
            <Link
              href="/lenses/world"
              className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-cyan-200 underline underline-offset-4"
            >
              Open Concordia in the browser <ExternalLink className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}

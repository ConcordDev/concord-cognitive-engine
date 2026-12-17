/* eslint-disable lensManifest/lens-page-uses-shell -- redirect page: it renders no lens body (router.replace to /lenses/legal); there is no shell to mount. */
'use client';

/**
 * Disputes — folded into Chambers (Legal dossier step 13).
 * Old links keep working: this route redirects to the matters room on /lenses/legal.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export default function DisputesLensRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/lenses/legal?room=matters');
  }, [router]);

  return (
    <main className="flex min-h-full items-center justify-center p-8">
      <p className="text-sm text-zinc-400">
        Disputes is now part of Chambers. Taking you there.{' '}
        <Link href="/lenses/legal?room=matters" className="text-cyan-300 underline underline-offset-2">
          Continue to Chambers
        </Link>
      </p>
    </main>
  );
}

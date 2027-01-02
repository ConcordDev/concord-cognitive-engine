'use client';

import dynamic from 'next/dynamic';

// The static splash already owns first paint. Keep the returning visitor's
// dashboard out of the shared public layout's initial chunks on /hub.
const HomeClient = dynamic(() => import('./HomeClient').then((m) => m.HomeClient), { ssr: false });

export function LandingSession() {
  return <HomeClient landing="ssr" />;
}

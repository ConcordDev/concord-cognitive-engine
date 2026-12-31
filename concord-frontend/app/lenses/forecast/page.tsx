'use client';

/**
 * Forecast — The Barograph (approved look 2026-12-22).
 * Thin route shell. LensShell supplies the lens plumbing (active-lens
 * registration, the main landmark, reduced-motion and contrast
 * attributes) and draws nothing; the Barograph draws everything.
 * Previous forecast panels remain in components/forecast unmounted (do
 * not rewire); world compose/hourly/multi-day/regional/accuracy/
 * archive/alerts and real weather read through the forecast macros,
 * plus baro-* places/snapshots/observations in server/lib/world-forecast.js
 * registered beside them in server/server.js.
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import Barograph from '@/components/forecast/Barograph';

export default function ForecastLensPage() {
  useLensNav('forecast');
  return (
    <LensShell lensId="forecast" asMain={false} disableAgentFab={true}>
      <Barograph />
    </LensShell>
  );
}

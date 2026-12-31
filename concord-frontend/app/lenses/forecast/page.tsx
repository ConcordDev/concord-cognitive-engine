'use client';

/**
 * Forecast — The Barograph (approved look 2026-12-22).
 * Thin route shell only. Previous forecast panels remain in
 * components/forecast unmounted for this redesign (do-not-rewire);
 * world compose/hourly/multi-day/regional/accuracy/archive/alerts
 * and real weather read through the existing forecast macros, plus
 * baro-* places/snapshots/observations in server/lib/world-forecast.js
 * registered beside them in server/server.js.
 */
import Barograph from '@/components/forecast/Barograph';

export default function ForecastLensPage() {
  return <Barograph />;
}

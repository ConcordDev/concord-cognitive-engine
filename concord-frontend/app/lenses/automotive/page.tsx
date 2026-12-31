'use client';

/**
 * Automotive — The Glovebox (approved look 2026-12-22 17:43 ET). Thin
 * route shell only. Vehicles/fuel/service/schedule/
 * expenses/trips/documents/renewals/shops/appointments/OBD records
 * read through existing automotive macros plus glove-* in
 * server/domains/automotive.js. The earlier tools are in the Toolbox
 * room (AutomotiveTools.tsx).
 */
import Glovebox from '@/components/automotive/Glovebox';

export default function AutomotiveLensPage() {
  return <Glovebox />;
}

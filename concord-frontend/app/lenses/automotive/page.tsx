'use client';

/**
 * Automotive — The Glovebox (approved look 2026-12-22 17:43 ET).
 * Thin route shell only. Previous automotive panels (GarageSection,
 * AdvancedToolsPanel, VinDecoder, FuelRepairPanel, VehicleHistory,
 * AutomotiveActionPanel) remain in components/automotive unmounted
 * for this redesign (do-not-rewire); vehicles/fuel/service/schedule/
 * expenses/trips/documents/renewals/shops/appointments/OBD records
 * read through existing automotive macros plus glove-* in
 * server/domains/automotive.js.
 */
import Glovebox from '@/components/automotive/Glovebox';

export default function AutomotiveLensPage() {
  return <Glovebox />;
}

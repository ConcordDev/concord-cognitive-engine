'use client';

import { redirect } from 'next/navigation';

/**
 * Consulting is rooms of Projects now (Pipeline, People, Time & billing, Portal). The old
 * address keeps working and opens the billing room.
 */
export default function ConsultingLensPage() {
  redirect('/lenses/projects?room=billing');
}

'use client';

import { redirect } from 'next/navigation';

/**
 * Services is a room of Projects now (Bookings). The old address keeps working: it opens
 * that room, and the Services workspace itself lives in components/services/ServicesWorkspace.
 */
export default function ServicesLensPage() {
  redirect('/lenses/projects?room=bookings');
}

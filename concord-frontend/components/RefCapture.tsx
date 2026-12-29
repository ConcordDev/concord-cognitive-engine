'use client';

import { useEffect } from 'react';
import { captureRefFromUrl } from '@/lib/referral-capture';

/** Captures a first-touch ?ref= on any landing page. Renders nothing. */
export default function RefCapture() {
  useEffect(() => {
    captureRefFromUrl(window.location.search);
  }, []);
  return null;
}

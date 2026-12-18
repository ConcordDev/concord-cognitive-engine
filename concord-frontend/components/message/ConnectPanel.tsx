'use client';

/**
 * ConnectPanel — external mail/chat bridges.
 * Extracted from lenses/message/page.tsx during consolidation.
 */

import { GmailSection } from '@/components/message/GmailSection';
import { SlackSection } from '@/components/message/SlackSection';

export function ConnectPanel() {
  return (
    <div className="space-y-4 px-1 py-2">
      <GmailSection />
      <SlackSection />
    </div>
  );
}

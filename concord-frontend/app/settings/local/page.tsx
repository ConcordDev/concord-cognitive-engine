'use client';

/**
 * /settings/local — Concord Local Tier 1: browser folder grants.
 * See components/concord-local/ConcordLocalPanel.tsx.
 */

import { FolderOpen } from 'lucide-react';
import ConcordLocalPanel from '@/components/concord-local/ConcordLocalPanel';
import { SettingsNav } from '../SettingsNav';
import { UtilityPageShell } from '@/components/shell/UtilityPageShell';

export default function LocalFilesSettingsPage() {
  return (
    <UtilityPageShell
      icon={FolderOpen}
      title="Local files"
      subtitle="Grant a folder · Approve every change · Revoke anytime"
      showBackButton
      belowHeader={<SettingsNav active="local" />}
    >
      <ConcordLocalPanel />
    </UtilityPageShell>
  );
}

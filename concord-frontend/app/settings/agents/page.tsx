'use client';

/** /settings/agents — accounts for your own AI agents. See components/settings/AgentsPanel.tsx. */

import { Bot } from 'lucide-react';
import { AgentsPanel } from '@/components/settings/AgentsPanel';
import { SettingsNav } from '../SettingsNav';
import { UtilityPageShell } from '@/components/shell/UtilityPageShell';

export default function AgentsSettingsPage() {
  return (
    <UtilityPageShell
      icon={Bot}
      title="Your agents"
      subtitle="Give your own AI agent an account here"
      showBackButton
      belowHeader={<SettingsNav active="agents" />}
    >
      <AgentsPanel />
    </UtilityPageShell>
  );
}

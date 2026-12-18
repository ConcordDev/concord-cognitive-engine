'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { MindApp } from '@/components/mind/MindApp';

export default function MindLensPage() {
  useLensNav('mental-health');
  return <MindApp />;
}

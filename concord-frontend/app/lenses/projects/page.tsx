'use client';

import { Suspense } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { SessionRail } from '@/components/lens/SessionRail';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { ProjectsShell } from '@/components/projects/ProjectsShell';
import { useLensNav } from '@/hooks/useLensNav';

export default function ProjectsLensPage() {
  useLensNav('projects');
  return (
    <LensShell lensId="projects" asMain={false}>
      <DepthBadge lensId="projects" size="sm" className="ml-2" />
      <Suspense fallback={null}>
        <ProjectsShell />
      </Suspense>
      <SessionRail lensId="projects" hideWhenEmpty className="mt-4" />
      <CrossLensRecentsPanel lensId="projects" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />
    </LensShell>
  );
}

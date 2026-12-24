'use client';
/** Lab, The Bench: protocols, notebook, samples, analysis, safety and shared benches. Everything is in components/lab. */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import Bench from '@/components/lab/Bench';

export default function LabLensPage() {
  useLensNav('lab');
  useLensIdentity('lab');
  return (
    <LensShell lensId="lab" asMain={false}>
      <Bench />
    </LensShell>
  );
}

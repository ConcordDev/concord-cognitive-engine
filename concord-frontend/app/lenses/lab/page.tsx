'use client';
/** Lab — The Bench (approved look v2 2026-12-22). Rooms Notebook ·
 * Protocols · Samples · Benches · Safety. Old organ/sandbox panels
 * unmounted: the sandbox ran nothing, so it no longer pretends to. */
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

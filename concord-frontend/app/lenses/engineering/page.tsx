'use client';
/** Engineering — The Calc Pad. Sheet is the product; rooms Pad·Frames·Calcs·Tolerance·Robots·BOM. */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { EngineeringFeaProvider } from '@/components/engineering/EngineeringFeaProvider';
import { CalcPad } from '@/components/engineering/CalcPad';

export default function EngineeringPage() {
  useLensNav('engineering');
  useLensIdentity('engineering');
  return (
    <LensShell lensId="engineering" asMain={false}>
      <EngineeringFeaProvider>
        <CalcPad />
      </EngineeringFeaProvider>
    </LensShell>
  );
}

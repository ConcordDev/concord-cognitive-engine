import { notFound } from 'next/navigation';
import WalkFixture from '@/components/model-editor/WalkFixture';

/**
 * TEST fixture route for the model-editor walk. Dev-only: production
 * builds 404 here before any fixture code renders. Parameter rules
 * (own-record stream URL only, local fixture = licence unknown) live
 * in lib/model-editor/walk-fixture.
 */
export default function ModelEditorWalkPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <WalkFixture />;
}

import { redirect } from 'next/navigation';

// Debates are Claims in Research; channels are notes and saved pages are sources there.
export default function PhilosophyRedirect() {
  redirect('/lenses/research?tab=claims');
}

import { redirect } from 'next/navigation';

// Home improvement now lives inside Home (docs/lens-dossiers/home.md): the Projects room.
export default function HomeImprovementRedirect() {
  redirect('/lenses/household?room=Projects');
}

import { redirect } from 'next/navigation';

// forum now lives inside Social (docs/lens-dossiers/social.md).
export default function ForumRedirect() {
  redirect('/lenses/social?view=communities');
}

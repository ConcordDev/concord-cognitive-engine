import { redirect } from 'next/navigation';

// thread now lives inside Social (docs/lens-dossiers/social.md).
export default function ThreadRedirect() {
  redirect('/lenses/social?view=threads');
}

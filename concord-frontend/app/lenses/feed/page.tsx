import { redirect } from 'next/navigation';

// feed now lives inside Social (docs/lens-dossiers/social.md).
export default function FeedRedirect() {
  redirect('/lenses/social');
}

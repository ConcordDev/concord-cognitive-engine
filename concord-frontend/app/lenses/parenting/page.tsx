import { redirect } from 'next/navigation';

// Parenting now lives inside Home (docs/lens-dossiers/home.md): the Kids room.
export default function ParentingRedirect() {
  redirect('/lenses/household?room=Kids');
}

import { redirect } from 'next/navigation';

// DIY now lives inside Home (docs/lens-dossiers/home.md): the Workshop room.
export default function DiyRedirect() {
  redirect('/lenses/household?room=Workshop');
}

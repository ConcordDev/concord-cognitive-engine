import { redirect } from 'next/navigation';

// Mail lives inside Messages as the Gmail tab.
export default function MailRedirect() {
  redirect('/lenses/message?view=gmail');
}

import { redirect } from 'next/navigation';

// One message system: the old standalone page is folded into the Messages lens.
export default function MessagesRedirect() {
  redirect('/lenses/message');
}

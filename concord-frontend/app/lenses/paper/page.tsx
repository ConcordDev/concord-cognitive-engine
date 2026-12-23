import { redirect } from 'next/navigation';

// Papers, notes, highlights, PDFs and groups live in the Research library.
export default function PaperRedirect() {
  redirect('/lenses/research');
}

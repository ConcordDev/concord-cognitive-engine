import { redirect } from 'next/navigation';

/** The redesign is the live page now; old links to the preview land there. */
export default function InsuranceRedesignPage() {
  redirect('/lenses/insurance');
}

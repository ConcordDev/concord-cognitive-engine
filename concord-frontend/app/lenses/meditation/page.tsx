import { redirect } from 'next/navigation';

// Mental health, Meditation and Wellness became one app: Mind.
export default function MeditationRedirect() {
  redirect('/lenses/mind');
}

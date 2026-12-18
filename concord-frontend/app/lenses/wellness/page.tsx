import { redirect } from 'next/navigation';

// Wellness is split: mood, sleep, sessions and thought records are in Mind;
// body measurements and wearable import are in Fitness (Body tab).
export default function WellnessRedirect() {
  redirect('/lenses/mind');
}

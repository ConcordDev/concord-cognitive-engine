import { redirect } from 'next/navigation';

// Checking a claim happens in Research. Sensors and readings stay at /lenses/grounding/sensors.
export default function GroundingRedirect() {
  redirect('/lenses/research?tab=claims');
}

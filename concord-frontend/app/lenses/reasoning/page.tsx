import { redirect } from 'next/navigation';

// Argument maps and reasoning chains are Claims in Research. The AI's own traces stay at /lenses/reasoning/traces.
export default function ReasoningRedirect() {
  redirect('/lenses/research?tab=claims');
}

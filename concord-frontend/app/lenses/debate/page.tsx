import { redirect } from 'next/navigation';

// Debates are Claims in Research. A link someone already shared still opens the debate it was made for.
export default async function DebateRedirect({ searchParams }: { searchParams: Promise<{ share?: string | string[] }> }) {
  const { share } = await searchParams;
  if (typeof share === 'string' && share) redirect(`/lenses/research?tab=claims&share=${encodeURIComponent(share)}`);
  redirect('/lenses/research?tab=claims');
}

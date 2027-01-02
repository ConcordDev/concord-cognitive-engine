/**
 * Where Stripe sends a client after paying for a service, or after leaving without paying.
 * They have no Concord account, so there is nothing to sign in to. The page can't see the
 * payment itself, so it says only what reaching it means.
 */
const WORDS = {
  done: {
    title: 'Thank you',
    lines: ['Your checkout is finished. Your contact takes it from here.', 'Some bank payments take a few days to clear. Questions? Reply to the person who sent you the link.'],
  },
  stopped: {
    title: 'Nothing was charged',
    lines: ['You left before paying. The same link still works until it expires, so you can go back to it.', 'If it has expired, ask the person who sent it for a new one.'],
  },
};

export function AfterPayment({ how }: { how: keyof typeof WORDS }) {
  const { title, lines } = WORDS[how];
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0b0b0c] px-5 text-zinc-100">
      <div className="w-full max-w-md">
        <h1 className="text-3xl font-semibold">{title}</h1>
        {lines.map((l) => <p key={l} className="mt-4 text-[17px] leading-relaxed text-zinc-300">{l}</p>)}
        <p className="mt-8 text-sm text-zinc-400">You can close this page.</p>
      </div>
    </main>
  );
}

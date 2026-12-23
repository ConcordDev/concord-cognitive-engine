'use client';

/** The one thing Marketplace shows while nobody has listed anything. */

import { Plus, Store } from 'lucide-react';
import { useClientConfig } from '@/hooks/useClientConfig';

export function EmptyShop({ onList }: { onList: () => void }) {
  const sellingOff = useClientConfig().flags.moneyLive === false;
  return (
    <section
      aria-labelledby="empty-shop-title"
      className="mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center"
      data-testid="empty-shop"
    >
      <Store className="mb-5 h-10 w-10 text-teal-300" aria-hidden />
      <h2 id="empty-shop-title" className="font-vault text-3xl text-zinc-100">
        {sellingOff ? 'Selling opens soon' : 'Nothing listed yet'}
      </h2>
      <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
        {sellingOff
          ? 'You can put your work up for free today. When selling opens, you set the price and keep what you earn, less a small fee.'
          : 'Music, art, templates, code: put up something you made and it shows here.'}
      </p>
      <button
        type="button"
        onClick={onList}
        className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-full bg-teal-400 px-6 text-[15px] font-medium text-black transition-colors hover:bg-teal-300"
      >
        <Plus className="h-4 w-4" aria-hidden /> {sellingOff ? 'Share something free' : 'List something'}
      </button>
    </section>
  );
}

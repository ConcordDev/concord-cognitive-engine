'use client';

import { useSyncExternalStore } from 'react';
import { quoteForDate, type DailyQuote } from '@/lib/splash/daily-quotes';
import { splashQuoteFont } from './fonts';

// Cached by UTC day so getSnapshot returns a stable object identity.
let cachedDay = '';
let cachedQuote: DailyQuote | null = null;
function quoteForToday(): DailyQuote {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (day !== cachedDay || !cachedQuote) {
    cachedDay = day;
    cachedQuote = quoteForDate(now);
  }
  return cachedQuote;
}

const subscribe = () => () => {};

/**
 * The daily quote, corrected to the visitor's date after mount.
 * The server-rendered quote is the first paint (and what crawlers
 * see); because / is a cached static shell, that copy can be up to
 * a regeneration old, so the client re-derives the quote for today
 * rather than trusting the cached date. useSyncExternalStore's
 * server snapshot is the initial quote, so hydration matches.
 */
export function DailyQuoteFigure({ initialQuote }: { initialQuote: DailyQuote }) {
  const quote = useSyncExternalStore(subscribe, quoteForToday, () => initialQuote);

  return (
    <figure>
      <blockquote className={splashQuoteFont.className}>“{quote.text}”</blockquote>
      <figcaption>{quote.author}</figcaption>
    </figure>
  );
}

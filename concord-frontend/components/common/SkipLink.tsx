'use client';

import type { ReactNode } from 'react';

/**
 * SkipLink — first keyboard stop in a lens, jumping past its header to the
 * content. The target carries tabIndex={-1}; activating the link moves
 * focus there, not just the scroll position, so the next Tab continues
 * from the content instead of walking the header anyway.
 */
export function SkipLink({
  targetId,
  children,
}: {
  targetId: string;
  children: ReactNode;
}) {
  return (
    <a
      href={`#${targetId}`}
      onClick={(event) => {
        const target = document.getElementById(targetId);
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }}
      className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-4 focus:left-4 focus:px-4 focus:py-2 focus:bg-neon-blue focus:text-white focus:rounded-lg focus:outline-none focus:shadow-2xl focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-black"
    >
      {children}
    </a>
  );
}

export default SkipLink;

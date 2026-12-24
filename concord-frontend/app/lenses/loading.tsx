'use client';

import { usePathname } from 'next/navigation';
import { AppMark } from '@/components/threads/AppMark';
import { appAt } from '@/lib/shell/app-lines';
import css from '@/components/Opening.module.css';

/** While an app's code arrives: its own icon and its name. */
export default function LensesLoading() {
  const app = appAt(usePathname());
  return (
    <div className={css.room} role="status">
      {app && <span className={css.lit}><AppMark app={app.id} size={64} /></span>}
      <p>{app ? `Opening ${app.name}` : 'Opening'}</p>
    </div>
  );
}

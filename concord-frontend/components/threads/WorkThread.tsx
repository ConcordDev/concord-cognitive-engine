'use client';

/**
 * The thread of whatever record an app has open, drawn in the bar above it.
 * This is the one line an app adds: `<WorkThread on="docs.page:…" within="docs" />`.
 * Where that bar isn't on the page, neither is this.
 */

import { useSyncExternalStore, type ComponentProps } from 'react';
import { THREAD_SLOT, ThreadLine } from './ThreadLine';

const never = () => () => {};

export function WorkThread(props: ComponentProps<typeof ThreadLine>) {
  const bar = useSyncExternalStore(never, () => !!document.getElementById(THREAD_SLOT), () => false);
  return bar && props.on ? <ThreadLine {...props} /> : null;
}

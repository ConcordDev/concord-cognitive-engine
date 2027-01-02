'use client';

import dynamic from 'next/dynamic';
import { History } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useUIStore } from '@/store/ui';
import styles from './Topbar.module.css';

const UndoTimeline = dynamic(
  () => import('@/components/guidance/UndoTimeline').then((module) => ({ default: module.UndoTimeline })),
  {
    ssr: false,
    loading: () => <div aria-busy="true" className="h-44 animate-pulse rounded-xl bg-white/5" />,
  },
);

export function UndoActivityButton() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const setSidebarOpen = useUIStore((state) => state.setSidebarOpen);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        dismiss();
      }
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const openFullTrail = () => {
    dismiss();
    setSidebarOpen(true, 'activity');
  };

  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        className={`${styles.control} ${styles.activity}`}
        onClick={() => setOpen((current) => !current)}
        aria-label="Agent activity"
        title="Agent activity"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <History className="h-[18px] w-[18px]" aria-hidden />
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          className={`${styles.popover} ${styles.activityPanel}`}
          role="dialog"
          aria-label="Recent agent activity"
        >
          <UndoTimeline compact onViewFull={openFullTrail} />
        </div>
      )}
    </div>
  );
}

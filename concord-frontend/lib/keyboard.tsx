'use client';

import { useEffect, useCallback, createContext, useContext, useRef, useState, ReactNode } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';

import { shouldIgnoreLensHotkey } from '@/lib/a11y/editable-target';
import guide from '@/components/help/GuideSheet.module.css';

// Shortcut definition
export interface Shortcut {
  id: string;
  keys: string;
  description: string;
  category: 'navigation' | 'editing' | 'actions' | 'view' | 'system';
  action: () => void;
  enabled?: boolean;
  global?: boolean;
}

// Shortcut categories
export const SHORTCUT_CATEGORIES = {
  navigation: 'Navigation',
  editing: 'Editing',
  actions: 'Actions',
  view: 'View',
  system: 'System'
};

// Default shortcuts
export const DEFAULT_SHORTCUTS: Omit<Shortcut, 'action'>[] = [
  // Navigation
  { id: 'command-palette', keys: 'mod+k', description: 'Open command palette', category: 'navigation', global: true },
  { id: 'quick-capture', keys: 'mod+shift+n', description: 'Quick capture DTU', category: 'navigation', global: true },
  { id: 'search', keys: 'mod+/', description: 'Focus search', category: 'navigation', global: true },
  { id: 'go-home', keys: 'mod+shift+h', description: 'Go to dashboard', category: 'navigation', global: true },
  { id: 'go-graph', keys: 'mod+shift+g', description: 'Go to graph', category: 'navigation', global: true },
  { id: 'go-chat', keys: 'mod+shift+c', description: 'Go to chat', category: 'navigation', global: true },
  { id: 'toggle-sidebar', keys: 'mod+b', description: 'Toggle sidebar', category: 'navigation', global: true },
  { id: 'next-lens', keys: 'mod+]', description: 'Next lens', category: 'navigation', global: true },
  { id: 'prev-lens', keys: 'mod+[', description: 'Previous lens', category: 'navigation', global: true },

  // Editing
  { id: 'undo', keys: 'mod+z', description: 'Undo', category: 'editing', global: true },
  { id: 'redo', keys: 'mod+shift+z', description: 'Redo', category: 'editing', global: true },
  { id: 'save', keys: 'mod+s', description: 'Save', category: 'editing' },
  { id: 'bold', keys: 'mod+b', description: 'Bold text', category: 'editing' },
  { id: 'italic', keys: 'mod+i', description: 'Italic text', category: 'editing' },
  { id: 'link', keys: 'mod+shift+l', description: 'Insert link', category: 'editing' },
  { id: 'code', keys: 'mod+e', description: 'Inline code', category: 'editing' },

  // Actions
  { id: 'forge-dtu', keys: 'mod+enter', description: 'Forge new DTU', category: 'actions' },
  { id: 'delete', keys: 'mod+backspace', description: 'Delete selected', category: 'actions' },
  { id: 'duplicate', keys: 'mod+d', description: 'Duplicate', category: 'actions' },
  { id: 'archive', keys: 'mod+shift+a', description: 'Archive', category: 'actions' },
  { id: 'export', keys: 'mod+shift+e', description: 'Export', category: 'actions' },

  // View
  { id: 'toggle-focus', keys: 'mod+.', description: 'Toggle focus mode', category: 'view', global: true },
  { id: 'zoom-in', keys: 'mod+=', description: 'Zoom in', category: 'view' },
  { id: 'zoom-out', keys: 'mod+-', description: 'Zoom out', category: 'view' },
  { id: 'zoom-reset', keys: 'mod+0', description: 'Reset zoom', category: 'view' },
  { id: 'toggle-theme', keys: 'mod+shift+t', description: 'Toggle theme', category: 'view', global: true },
  { id: 'split-pane', keys: 'mod+\\', description: 'Split pane', category: 'view' },

  // System
  { id: 'help', keys: 'mod+?', description: 'Show keyboard shortcuts', category: 'system', global: true },
  { id: 'settings', keys: 'mod+,', description: 'Open settings', category: 'system', global: true },
  { id: 'escape', keys: 'escape', description: 'Close/Cancel', category: 'system', global: true },
];

// Context for keyboard shortcuts
interface KeyboardContextType {
  shortcuts: Shortcut[];
  registerShortcut: (shortcut: Shortcut) => void;
  unregisterShortcut: (id: string) => void;
  isShortcutEnabled: (id: string) => boolean;
  enableShortcut: (id: string) => void;
  disableShortcut: (id: string) => void;
  showHelp: boolean;
  setShowHelp: (show: boolean) => void;
}

const KeyboardContext = createContext<KeyboardContextType | null>(null);

export function KeyboardProvider({ children }: { children: ReactNode }) {
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [showHelp, setShowHelp] = useState(false);

  const registerShortcut = useCallback((shortcut: Shortcut) => {
    setShortcuts(prev => {
      const existing = prev.findIndex(s => s.id === shortcut.id);
      if (existing >= 0) {
        const updated = [...prev];
        updated[existing] = shortcut;
        return updated;
      }
      return [...prev, shortcut];
    });
  }, []);

  const unregisterShortcut = useCallback((id: string) => {
    setShortcuts(prev => prev.filter(s => s.id !== id));
  }, []);

  const isShortcutEnabled = useCallback((id: string) => {
    const shortcut = shortcuts.find(s => s.id === id);
    return shortcut?.enabled !== false;
  }, [shortcuts]);

  const enableShortcut = useCallback((id: string) => {
    setShortcuts(prev => prev.map(s =>
      s.id === id ? { ...s, enabled: true } : s
    ));
  }, []);

  const disableShortcut = useCallback((id: string) => {
    setShortcuts(prev => prev.map(s =>
      s.id === id ? { ...s, enabled: false } : s
    ));
  }, []);

  return (
    <KeyboardContext.Provider value={{
      shortcuts,
      registerShortcut,
      unregisterShortcut,
      isShortcutEnabled,
      enableShortcut,
      disableShortcut,
      showHelp,
      setShowHelp
    }}>
      {children}
      {showHelp && <KeyboardShortcutsModal onClose={() => setShowHelp(false)} />}
    </KeyboardContext.Provider>
  );
}

export function useKeyboard() {
  const context = useContext(KeyboardContext);
  if (!context) {
    throw new Error('useKeyboard must be used within KeyboardProvider');
  }
  return context;
}

// FIX-crafting-007: the command palette reads the registered lens
// commands to render them as findable actions. It mounts in surfaces
// that may sit outside the KeyboardProvider (bare palette tests), so
// it must degrade to "no lens actions" instead of throwing.
export function useKeyboardOptional() {
  return useContext(KeyboardContext);
}

// Hook to register a shortcut
export function useShortcut(
  id: string,
  keys: string,
  action: () => void,
  options: Partial<Omit<Shortcut, 'id' | 'keys' | 'action'>> = {}
) {
  const { registerShortcut, unregisterShortcut, isShortcutEnabled } = useKeyboard();

  const description = options.description || id;
  const category = options.category || 'actions';
  const enabled = options.enabled ?? true;
  const global = options.global ?? false;

  useEffect(() => {
    registerShortcut({
      id,
      keys,
      action,
      description,
      category,
      enabled,
      global
    });

    return () => unregisterShortcut(id);
  }, [id, keys, action, description, category, enabled, global, registerShortcut, unregisterShortcut]);

  useHotkeys(keys, (e) => {
    if (!global && shouldIgnoreLensHotkey(e)) return;
    if (isShortcutEnabled(id)) {
      e.preventDefault();
      action();
    }
  }, {
    enableOnFormTags: options.global ? ['INPUT', 'TEXTAREA', 'SELECT'] : false,
    ignoreEventWhen: (e) => !global && shouldIgnoreLensHotkey(e),
    enabled: options.enabled ?? true
  });
}

// Global shortcuts hook
export function useGlobalShortcuts(handlers: Record<string, () => void>) {
  const { setShowHelp } = useKeyboard();

  // Help modal — both `?` (GitHub / Slack / Linear idiom, when not in a
  // text input) and `mod+?` (universal escape hatch from inside an input).
  useHotkeys('mod+?', (e) => {
    e.preventDefault();
    setShowHelp(true);
  });
  useHotkeys('shift+/', (e) => {
    if (shouldIgnoreLensHotkey(e)) return;
    e.preventDefault();
    setShowHelp(true);
  }, {
    enableOnFormTags: false,
    ignoreEventWhen: (e) => shouldIgnoreLensHotkey(e),
  });

  // Escape to close
  useHotkeys('escape', (e) => {
    if (handlers.escape) {
      e.preventDefault();
      handlers.escape();
    }
  });

  // Navigation
  useHotkeys('mod+k', (e) => {
    // A search or label field keeps Ctrl/Cmd+K. The palette stays on the
    // same shortcut everywhere else.
    if (shouldIgnoreLensHotkey(e)) return;
    e.preventDefault();
    handlers['command-palette']?.();
  });

  useHotkeys('mod+shift+n', (e) => {
    e.preventDefault();
    handlers['quick-capture']?.();
  });

  useHotkeys('mod+b', (e) => {
    e.preventDefault();
    handlers['toggle-sidebar']?.();
  });

  // Undo/Redo
  useHotkeys('mod+z', (e) => {
    e.preventDefault();
    handlers.undo?.();
  });

  useHotkeys('mod+shift+z', (e) => {
    e.preventDefault();
    handlers.redo?.();
  });

  // Focus mode
  useHotkeys('mod+.', (e) => {
    e.preventDefault();
    handlers['toggle-focus']?.();
  });
}

/** The palette and sessions already own their keys. Only bind help here. */
export function ShellShortcutHelp() {
  const { shortcuts, setShowHelp } = useKeyboard();
  const appOwnsHelp = shortcuts.some((s) => s.id.startsWith('lens:') && s.enabled !== false
    && ['?', 'shift+/', 'shift+slash'].includes(s.keys));
  const open = useCallback(() => {
    if (!document.querySelector('dialog[open], [aria-modal="true"]')) setShowHelp(true);
  }, [setShowHelp]);
  useShortcut('shell:help', 'shift+slash', open, {
    category: 'system', description: 'Show keyboard shortcuts', enabled: !appOwnsHelp,
  });
  return null;
}

// Keyboard shortcuts help modal
function KeyboardShortcutsModal({ onClose }: { onClose: () => void }) {
  const { shortcuts: allShortcuts } = useKeyboard();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    if (el.showModal) el.showModal();
    else el.open = true;
    return () => el.close?.();
  }, []);
  const inShell = allShortcuts.some((s) => s.id === 'shell:help');
  const shortcuts: Omit<Shortcut, 'action'>[] = allShortcuts.filter((s) => s.keys && s.enabled !== false);
  if (inShell) {
    shortcuts.unshift(
      { id: 'command-palette', keys: 'mod+k', description: 'Open command palette', category: 'navigation' },
      { id: 'quick-capture', keys: 'mod+shift+n', description: 'Quick capture', category: 'navigation' },
      { id: 'sessions', keys: 'mod+shift+s', description: 'Toggle sessions', category: 'navigation' },
      { id: 'close-help', keys: 'escape', description: 'Close shortcuts', category: 'system' },
    );
  }

  // Group by category
  const grouped = shortcuts.reduce((acc, shortcut) => {
    if (!acc[shortcut.category]) acc[shortcut.category] = [];
    acc[shortcut.category].push(shortcut);
    return acc;
  }, {} as Record<string, Omit<Shortcut, 'action'>[]>);

  // Format key display
  const formatKey = (keys: string) => {
    if (keys === ' ') return 'Space';
    if (keys === 'shift+slash') return '?';
    return keys
      .replace('mod', navigator.platform.includes('Mac') ? '⌘' : 'Ctrl')
      .replace('shift', '⇧')
      .replace('alt', '⌥')
      .replace('enter', '↵')
      .replace('backspace', '⌫')
      .replace('escape', 'Esc')
      .replaceAll('+', ' + ')
      .toUpperCase();
  };

  return (
    <dialog ref={dialog} aria-labelledby="keyboard-help-title" onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={guide.sheet}>
      <div className={guide.shortcuts}>
        <header>
          <h2 id="keyboard-help-title">Keyboard Shortcuts</h2>
          <button onClick={onClose}>
            <span className="sr-only">Close</span>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </header>
        {Object.entries(SHORTCUT_CATEGORIES).map(([key, label]) => (!inShell || grouped[key]) && (
          <section key={key}>
            <h3>{label}</h3>
            {(grouped[key] || DEFAULT_SHORTCUTS.filter(s => s.category === key)).map((shortcut) => (
              <div key={shortcut.id} className={guide.row}>
                <span>{shortcut.description}</span>
                <kbd>{formatKey(shortcut.keys)}</kbd>
              </div>
            ))}
          </section>
        ))}
      </div>
    </dialog>
  );
}

export { KeyboardShortcutsModal };

'use client';

/**
 * useLensCommand — register lens-scoped keyboard commands.
 *
 * Wraps the existing KeyboardContext (`lib/keyboard.tsx`) with a
 * lens-lifecycle-aware API: commands register on mount, unregister on
 * unmount, and command IDs are namespaced by lensId so two lenses can
 * declare the same shortcut id without collision.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';

import { shouldIgnoreLensHotkey } from '@/lib/a11y/editable-target';
import { useKeyboard, type Shortcut } from '@/lib/keyboard';

export interface LensCommand {
  /** Local id, namespaced internally by lensId (e.g. "send" → "lens:chat:send"). */
  id: string;
  /**
   * react-hotkeys-hook key string, e.g. "mod+enter", "?", "g h".
   * FIX-crafting-007: optional — a palette-only command (a standing
   * piece's name, found by typing it in Ctrl+K) carries no hotkey and
   * exists to be found by the command palette, not pressed.
   */
  keys?: string;
  /** Human-readable label shown in the help modal + command palette. */
  description: string;
  /** Command palette grouping. Defaults to 'actions'. */
  category?: Shortcut['category'];
  /** Handler invoked when the shortcut fires. */
  action: () => void;
  /** False to leave registered but inert. */
  enabled?: boolean;
  /** Fire even while focus is in inputs/textareas. */
  global?: boolean;
}

export interface UseLensCommandOptions {
  /** Lens identifier; commands are namespaced under it. */
  lensId: string;
}

/**
 * Register an array of commands for the duration of the calling lens's
 * mount. Commands are reconciled (registered / updated / removed) when
 * the input array changes by id+keys+description.
 */
export function useLensCommand(commands: LensCommand[], options: UseLensCommandOptions) {
  const { registerShortcut, unregisterShortcut } = useKeyboard();
  const { lensId } = options;

  const liveActions = useRef<Map<string, () => void>>(new Map());

  const namespacedCommands = useMemo(
    () =>
      commands.map((c) => ({
        ...c,
        namespacedId: `lens:${lensId}:${c.id}`,
      })),
    [commands, lensId]
  );

  // Reconcile on shape changes only, not on every action identity tick.
  // Extracted to its own useMemo so the static dep-checker can see it.
  const commandShapeKey = useMemo(
    () =>
      namespacedCommands
        .map((c) => `${c.namespacedId}|${c.keys}|${c.description}|${c.enabled ?? true}|${c.global ?? false}`)
        .join(','),
    [namespacedCommands]
  );

  // Refs to access the latest namespacedCommands + keyboard hooks inside
  // the registration effect WITHOUT pulling them into the dep array. The
  // contract: re-register only when shape changes; action identity must
  // not trigger re-registration (covered by tests/hooks/useLensCommand.test.tsx).
  const commandsRef = useRef(namespacedCommands);
  commandsRef.current = namespacedCommands;
  const registerRef = useRef(registerShortcut);
  registerRef.current = registerShortcut;
  const unregisterRef = useRef(unregisterShortcut);
  unregisterRef.current = unregisterShortcut;

  useEffect(() => {
    // Snapshot the live-actions Map so the cleanup closes over the same
    // instance even if the ref were reassigned later.
    const liveMap = liveActions.current;
    const cmds = commandsRef.current;
    const register = registerRef.current;
    const unregister = unregisterRef.current;
    cmds.forEach((cmd) => {
      liveMap.set(cmd.namespacedId, cmd.action);
      register({
        id: cmd.namespacedId,
        // FIX-crafting-007: a keyless (palette-only) command stores an
        // empty key string — the Shortcut type keeps keys required, and
        // the help modal filters empty keys out (see keyboard.tsx).
        keys: cmd.keys ?? '',
        description: cmd.description,
        category: cmd.category ?? 'actions',
        enabled: cmd.enabled ?? true,
        global: cmd.global ?? false,
        // Indirection so re-renders update the action without re-registering.
        action: () => liveMap.get(cmd.namespacedId)?.(),
      });
    });

    const registeredIds = cmds.map((c) => c.namespacedId);
    return () => {
      registeredIds.forEach((id) => {
        liveMap.delete(id);
        unregister(id);
      });
    };
  }, [lensId, commandShapeKey]);

  // Keep liveActions in sync without re-registering.
  useEffect(() => {
    namespacedCommands.forEach((cmd) => {
      liveActions.current.set(cmd.namespacedId, cmd.action);
    });
  }, [namespacedCommands]);

  // Bind keys via react-hotkeys-hook. We pass a single comma-separated
  // string so the hook count stays stable across renders, then dispatch
  // by the hotkey that fired.
  // FIX-billing-013 (shared mechanism): react-hotkeys-hook v5 splits
  // sequences on '>' by default — the platform's two-key space-chord
  // convention ('g o', 'g t', …) parsed as ONE unmatchable key named
  // "g o", so every lens's advertised tab chords were inert while
  // single keys fired. Bind a two-key space chord in the library's
  // '>' sequence form; the registered/displayed keys stay 'g o', and
  // single keys — including the ' ' spacebar binding — pass through
  // untouched.
  // FIX-crafting-007: a keyless (palette-only) command binds nothing.
  const bindKeys = (keys?: string) => {
    if (!keys) return '';
    // The library's key name for the spacebar is 'space'; a literal
    // ' ' registration never matches an event either.
    if (keys === ' ') return 'space';
    const m = /^(\S) (\S)$/.exec(keys.trim());
    return m ? `${m[1]}>${m[2]}` : keys;
  };
  const allKeys = namespacedCommands.map((c) => bindKeys(c.keys)).filter(Boolean).join(',');
  useHotkeys(
    allKeys || 'f24', // dummy when empty so hook is stable
    (event, handler) => {
      // Read the current command set from the ref, not the closure:
      // the binding's deps key on allKeys only, so a `global` flag can
      // change without a rebind.
      const cmds = commandsRef.current;
      if (!cmds.length) return;
      const fired = (handler as { hotkey?: string; keys?: string[] }).hotkey
        ?? (handler as { keys?: string[] }).keys?.join('+');
      const matched = cmds.find((c) =>
        c.keys === fired
        || bindKeys(c.keys) === fired
        || (fired != null && c.keys === fired.replace(/>/g, ' '))
        || (c.keys ?? '').replace(/\s+/g, '') === fired
      );
      if (!matched || !(matched.enabled ?? true)) return;
      // Per-command form-tag discipline (Q82 / RCA-form-hotkey-steal):
      // enableOnFormTags below is on whenever ANY command is global, so
      // this handler also receives field keystrokes for NON-global
      // commands. Those belong to the field — return without
      // preventDefault or dispatch. Also yield when focus sits on modal
      // chrome (role=button) that contains a field, and when the library
      // retargets the event away from the focused input.
      if (!(matched.global ?? false) && shouldIgnoreLensHotkey(event)) return;
      event.preventDefault();
      liveActions.current.get(matched.namespacedId)?.();
    },
    {
      enableOnFormTags: namespacedCommands.some((c) => c.global)
        ? ['INPUT', 'TEXTAREA', 'SELECT']
        : false,
      // When this binding has no global command, drop field keystrokes
      // before dispatch. Bindings that mix in a global still deliver
      // every key and let the per-command check above sort them.
      ignoreEventWhen: (event) => {
        if (commandsRef.current.some((c) => c.global)) return false;
        return shouldIgnoreLensHotkey(event);
      },
      preventDefault: false,
    },
    [allKeys]
  );

  return useCallback(
    (id: string) => {
      const ns = `lens:${lensId}:${id}`;
      return liveActions.current.get(ns);
    },
    [lensId]
  );
}

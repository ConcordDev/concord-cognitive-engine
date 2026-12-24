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

// FIX-billing-013 (shared mechanism): react-hotkeys-hook v5 splits
// sequences on '>' by default — the platform's two-key space-chord
// convention ('g o', 'g t', …) parsed as ONE unmatchable key named
// "g o", so every lens's advertised tab chords were inert while
// single keys fired. Bind a two-key space chord in the library's
// '>' sequence form; the registered/displayed keys stay 'g o', and
// single keys — including the ' ' spacebar binding — pass through
// untouched.
// The library reads which key was pressed by its name, so a bare '/' never matched.
const KEY_NAMES: Record<string, string> = { ' ': 'space', '/': 'slash', '[': 'bracketleft', ']': 'bracketright', '-': 'minus' };

// FIX-crafting-007: a keyless (palette-only) command binds nothing.
function bindKeys(keys?: string): string {
  if (!keys) return '';
  if (KEY_NAMES[keys]) return KEY_NAMES[keys];
  const m = /^(\S) (\S)$/.exec(keys.trim());
  return m ? `${m[1]}>${m[2]}` : keys;
}

/** A bound key string is a two-key sequence when bindKeys put it in '>' form. */
function isSequenceKeys(keys?: string): boolean {
  return /^(\S)>(\S)$/.test(bindKeys(keys));
}

/** Split a bound sequence key string into its [first, second] keys. */
function sequenceParts(keys?: string): [string, string] | null {
  const m = /^(\S)>(\S)$/.exec(bindKeys(keys));
  return m ? [m[1], m[2]] : null;
}

// FIX-billing-013 leg 2: the library's own key normalisation, mirrored
// so the per-sequence matcher below reads a keydown exactly the way
// react-hotkeys-hook v5.3.3 does (useKey off: the pressed key comes
// from event.code, through the same alias map and the same
// key/digit/numpad strip).
const CODE_ALIASES: Record<string, string> = {
  esc: 'escape',
  return: 'enter',
  left: 'arrowleft',
  right: 'arrowright',
  up: 'arrowup',
  down: 'arrowdown',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  AltLeft: 'alt',
  AltRight: 'alt',
  MetaLeft: 'meta',
  MetaRight: 'meta',
  OSLeft: 'meta',
  OSRight: 'meta',
  ControlLeft: 'ctrl',
  ControlRight: 'ctrl',
};

function normalizePressedKey(event: KeyboardEvent): string {
  const code = (event.code ?? '').trim();
  const raw = CODE_ALIASES[code] ?? code;
  return raw.toLowerCase().replace(/key|digit|numpad/, '');
}

/** Modifier keys the library ignores inside a sequence (never arm, never disarm). */
const IGNORED_SEQUENCE_KEYS = new Set(['shift', 'alt', 'meta', 'mod', 'ctrl', 'control']);

// The library's form-tag list (its `C`): a keydown whose target tag or
// role is in this list is dropped unless the binding's enableOnFormTags
// covers it.
const LIBRARY_FORM_TAGS = [
  'input',
  'textarea',
  'select',
  'searchbox',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'textbox',
];

function eventTargetInList(event: KeyboardEvent, list: readonly string[]): boolean {
  const target = event.target as HTMLElement | null;
  const pathEl =
    typeof event.composedPath === 'function'
      ? (event.composedPath()[0] as HTMLElement | undefined)
      : undefined;
  const el = pathEl && typeof pathEl.tagName === 'string' ? pathEl : target;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toLowerCase();
  const role =
    typeof el.getAttribute === 'function' ? (el.getAttribute('role') ?? '') : '';
  return list.some((entry) => entry === tag || entry === role);
}

/**
 * Mirror the library's keydown gate: a keystroke is dropped before any
 * binding sees it when its target is a form tag (or is content-editable)
 * and enableOnFormTags does not cover it. The per-sequence matcher
 * applies this before arming or dispatching, exactly as the library
 * does for the keys it binds — a field keystroke must neither arm a
 * sequence nor disarm one already armed.
 */
function libraryDropsEvent(event: KeyboardEvent, enableOnFormTags: string[] | false): boolean {
  const target = event.target as HTMLElement | null;
  if (target?.isContentEditable) return true;
  if (!eventTargetInList(event, LIBRARY_FORM_TAGS)) return false;
  if (enableOnFormTags === false) return true;
  const allowed = enableOnFormTags.map((t) => t.toLowerCase());
  return !eventTargetInList(event, allowed);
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

  // Shared dispatch for both binding paths below: find the command whose
  // keys match the fired hotkey string, in any of the forms the library
  // reports it. Reads the current command set from the ref, not the
  // closure, so a `global` flag can change without a rebind.
  const dispatchFired = useCallback((event: KeyboardEvent, fired: string | null | undefined) => {
    const cmds = commandsRef.current;
    if (!cmds.length || fired == null) return;
    const matched = cmds.find((c) =>
      c.keys === fired
      || bindKeys(c.keys) === fired
      || (fired != null && c.keys === fired.replace(/>/g, ' '))
      || (c.keys ?? '').replace(/\s+/g, '') === fired
    );
    if (!matched || !(matched.enabled ?? true)) return;
    // Per-command form-tag discipline (Q82 / RCA-form-hotkey-steal):
    // a non-global command's keystrokes belong to the field — return
    // without preventDefault or dispatch. Also yield when focus sits on
    // modal chrome (role=button) that contains a field, and when the
    // library retargets the event away from the focused input.
    if (!(matched.global ?? false) && shouldIgnoreLensHotkey(event)) return;
    event.preventDefault();
    liveActions.current.get(matched.namespacedId)?.();
  }, []);

  // FIX-billing-013 leg 2: sequences are NOT bound through the library's
  // comma-joined string. react-hotkeys-hook v5 keeps ONE sequence
  // accumulator shared across every hotkey in a joined binding, so only
  // the FIRST 'g x' chord in the string could ever complete — the later
  // chords' second keys were consumed and discarded by the earlier
  // items' mismatch resets (billing: only g,o fired live). A loop of
  // one useHotkeys call per chord would fix the accumulator but breaks
  // the Rules of Hooks whenever a lens's command list changes shape,
  // so sequences are matched here instead, one accumulator per
  // (first, second) pair, with the library's 1000ms window. The hook
  // count stays constant whatever the command shape is.
  const sequenceArmed = useRef<{ first: string | null; timer: ReturnType<typeof setTimeout> | null }>({
    first: null,
    timer: null,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const cmds = commandsRef.current;
      if (!cmds.length) return;
      const anyGlobal = cmds.some((c) => c.global);
      const enableOnFormTags: string[] | false = anyGlobal
        ? ['INPUT', 'TEXTAREA', 'SELECT']
        : false;
      // The library drops this keystroke before any binding sees it.
      if (libraryDropsEvent(event, enableOnFormTags)) return;
      const pressed = normalizePressedKey(event);
      if (pressed === '' || IGNORED_SEQUENCE_KEYS.has(pressed)) return;
      const armed = sequenceArmed.current;
      if (armed.first == null) {
        // Arm on the first key of any registered sequence.
        if (cmds.some((c) => sequenceParts(c.keys)?.[0] === pressed)) {
          armed.first = pressed;
          armed.timer = setTimeout(() => {
            armed.first = null;
            armed.timer = null;
          }, 1000);
        }
        return;
      }
      // Armed: the second key completes the chord or disarms it. A
      // non-matching key is consumed, not re-armed — the library's net
      // effect for the same press is an emptied accumulator.
      const first = armed.first;
      if (armed.timer) {
        clearTimeout(armed.timer);
        armed.timer = null;
      }
      armed.first = null;
      dispatchFired(event, `${first}>${pressed}`);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (sequenceArmed.current.timer) clearTimeout(sequenceArmed.current.timer);
      sequenceArmed.current = { first: null, timer: null };
    };
  }, [commandShapeKey, dispatchFired]);

  // Bind the non-sequence keys via react-hotkeys-hook, as before: a
  // single comma-separated string so the hook count stays stable across
  // renders, then dispatch by the hotkey that fired. Sequences are
  // excluded — they are matched by the effect above.
  const otherKeys = namespacedCommands
    .filter((c) => !isSequenceKeys(c.keys))
    .map((c) => bindKeys(c.keys))
    .filter(Boolean)
    .join(',');
  useHotkeys(
    otherKeys || 'f24', // dummy when empty so hook is stable
    (event, handler) => {
      const fired = (handler as { hotkey?: string; keys?: string[] }).hotkey
        ?? (handler as { keys?: string[] }).keys?.join('+');
      dispatchFired(event, fired);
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
    [otherKeys]
  );

  return useCallback(
    (id: string) => {
      const ns = `lens:${lensId}:${id}`;
      return liveActions.current.get(ns);
    },
    [lensId]
  );
}

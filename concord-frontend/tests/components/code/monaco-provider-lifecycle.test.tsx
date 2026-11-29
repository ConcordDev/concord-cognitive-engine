// MonacoWrapper registers Monaco language providers, and Monaco's registry is global
// (one per page). An editor's own providers must go with it, and the once-per-language
// providers must answer for the editor they're asked about, not the first one mounted.
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import React, { useEffect } from 'react';

type Disposable = { dispose: () => void };
const reg = { inline: [] as Array<{ disposed: boolean }>, hover: [] as Array<{ provideHover: (m: unknown, p: unknown) => Promise<unknown> }> };
let modelSeq = 0;
let lastModel: object | null = null;

function fakeMonaco() {
  const languages: Record<string, unknown> = {
    getLanguages: () => [{ id: 'concord-dsl' }],
    register: () => {}, setMonarchTokensProvider: () => {}, setLanguageConfiguration: () => {},
    registerCompletionItemProvider: (): Disposable => ({ dispose: () => {} }),
    registerSignatureHelpProvider: (): Disposable => ({ dispose: () => {} }),
    registerDefinitionProvider: (): Disposable => ({ dispose: () => {} }),
    registerHoverProvider: (_l: string, p: { provideHover: (m: unknown, p: unknown) => Promise<unknown> }): Disposable => { reg.hover.push(p); return { dispose: () => {} }; },
    registerInlineCompletionsProvider: (): Disposable => { const r = { disposed: false }; reg.inline.push(r); return { dispose: () => { r.disposed = true; } }; },
    CompletionItemKind: {},
  };
  return { languages, editor: { defineTheme: () => {}, setTheme: () => {} } };
}
const monaco = fakeMonaco(); // one per page, like the real one

// @monaco-editor/react: calls onMount with an editor, disposes it (and its model) on unmount.
function FakeEditor({ onMount }: { onMount: (e: unknown, m: unknown) => void }) {
  useEffect(() => {
    const disposeCbs: Array<() => void> = [];
    const model = { id: ++modelSeq };
    lastModel = model;
    const editor = {
      focus: () => {}, getModel: () => model, onDidChangeModel: () => ({ dispose: () => {} }),
      onDidDispose: (cb: () => void) => { disposeCbs.push(cb); return { dispose: () => {} }; },
      onDidChangeCursorSelection: () => ({ dispose: () => {} }), onMouseDown: () => ({ dispose: () => {} }),
      onDidChangeModelContent: () => ({ dispose: () => {} }), createDecorationsCollection: () => ({ set: () => {} }),
      __model: model,
    };
    onMount(editor, monaco);
    return () => disposeCbs.forEach((cb) => cb());
  }, [onMount]);
  return null;
}
vi.mock('next/dynamic', () => ({ default: () => FakeEditor }));
import MonacoWrapper from '@/components/code/MonacoWrapper';

describe('Monaco providers follow their editor', () => {
  it('20 mount/unmount cycles leave no inline-completion provider registered', () => {
    for (let i = 0; i < 20; i++) {
      const { unmount } = render(
        <MonacoWrapper value="x" onChange={() => {}} language="typescript"
          inlineCompletion={{ run: async () => ({}) } as never} />,
      );
      expect(reg.inline.filter((r) => !r.disposed).length).toBe(1); // only the mounted editor's
      unmount();
    }
    expect(reg.inline.length).toBe(20);
    expect(reg.inline.filter((r) => !r.disposed).length).toBe(0);
  });

  it('the shared hover provider answers with the asked-about editor\'s project, not the first editor\'s', async () => {
    const calls: unknown[] = [];
    const sem = (path: string) => ({ projectId: 'p1', path, run: async (_a: string, input: unknown) => { calls.push(input); return { found: false }; } });
    const first = render(<MonacoWrapper value="a" onChange={() => {}} language="javascript" semantic={sem('first.js') as never} />);
    first.unmount();
    render(<MonacoWrapper value="b" onChange={() => {}} language="javascript" semantic={sem('second.js') as never} />);
    expect(reg.hover.length).toBe(1); // registered once per language
    await reg.hover[0].provideHover(lastModel, { lineNumber: 1, column: 1 });
    expect(calls).toEqual([{ projectId: 'p1', path: 'second.js', position: { line: 1, column: 1 } }]);
  });
});

/**
 * The Code start screen and workbench, used as a person uses them: open or
 * import a project, edit, run, test, review. The fake server keeps files, so
 * "saved" means the text reached it. Monaco and the browser code runner are
 * stand-ins (neither runs in jsdom); everything else is the real thing.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', async (load) => ({ ...(await load<Record<string, unknown>>()), lensRun: (...a: unknown[]) => lensRunMock(...a) }));
const runner = vi.hoisted(() => ({ proveRun: vi.fn(), proveTests: vi.fn() }));
vi.mock('@/components/code/proof/proofRunner', async (load) => ({ ...(await load<Record<string, unknown>>()), ...runner }));

const cursor = { lineNumber: 1, column: 5, word: 'total' as string | null };
const monaco = { reveal: vi.fn(), marks: vi.fn(), inserted: vi.fn() };
vi.mock('next/dynamic', () => ({
  default: (load: () => Promise<unknown>) => (String(load).includes('MonacoWrapper') ? FakeEditor : () => null),
}));
function FakeEditor({ value, onChange, onEditorReady }: { value: string; onChange: (v: string) => void; onEditorReady: (e: unknown) => void }) {
  const text = React.useRef(value);
  React.useEffect(() => {
    onEditorReady({
      getModel: () => ({ getValue: () => text.current, getLineCount: () => text.current.split('\n').length, getWordAtPosition: () => (cursor.word ? { word: cursor.word } : null) }),
      getPosition: () => cursor, setPosition: vi.fn(), focus: vi.fn(), getSelection: () => ({}),
      revealLineInCenter: monaco.reveal, executeEdits: monaco.inserted,
      createDecorationsCollection: () => ({ set: monaco.marks, clear: vi.fn() }),
    });
  }, [onEditorReady]);
  return <textarea aria-label="Editor" defaultValue={value} onChange={(e) => { text.current = e.target.value; onChange(e.target.value); }} />;
}

import { StartScreen } from '@/components/code/proof/StartScreen';
import { Workbench } from '@/components/code/proof/Workbench';

const ok = (result: unknown) => ({ data: { ok: true, result } });
const no = (error: string, message?: string) => ({ data: { ok: false, result: null, error, message } });
const project = (id: string, name: string, lastOpenedAt = '2026-12-01T00:00:00Z') => ({ id, number: `P-${id}`, name, description: '', language: 'typescript', createdAt: lastOpenedAt, lastOpenedAt });
const sent = (action: string) => lensRunMock.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
let answers: Record<string, (p: Record<string, unknown>) => unknown>;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  cursor.word = 'total';
  lensRunMock.mockImplementation(async (_d: string, action: string, p: Record<string, unknown>) => (answers[action] ? answers[action](p || {}) : no('unknown_macro')));
});

describe('The start screen', () => {
  let projects: ReturnType<typeof project>[];
  beforeEach(() => {
    projects = [project('1', 'Older', '2026-01-01T00:00:00Z'), project('2', 'Newer')];
    answers = {
      'projects-list': () => ok({ projects }),
      'workspace-summary': () => ok({ projectCount: projects.length, fileCount: 9, dirtyProjects: 1 }),
      'projects-create': (p) => ok({ project: project('new', String(p.name)) }),
      'projects-delete': (p) => { projects = projects.filter((x) => x.id !== p.id); return ok({}); },
      repos: () => no('no_token'),
      'github-trending': () => ok({ items: [{ full_name: 'vercel/ms', stargazers_count: 5000, html_url: 'https://github.com/vercel/ms', language: 'TypeScript' }] }),
      'github-pull': () => ok({ pulledFiles: 3 }),
    };
  });

  it('lists the latest project first, opens it, and creates a new one', async () => {
    const onOpen = vi.fn();
    render(<StartScreen onOpen={onOpen} />);
    const rows = await screen.findAllByTestId('pf-open-project');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newer'), expect.stringContaining('Older')]);
    expect(screen.getByTestId('pf-summary').textContent).toContain('2 projects · 9 files');
    fireEvent.click(rows[0]);
    expect(onOpen).toHaveBeenLastCalledWith('2');
    fireEvent.change(screen.getByTestId('pf-new-name'), { target: { value: ' Mine ' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Empty' }));
    fireEvent.click(screen.getByTestId('pf-create'));
    await waitFor(() => expect(onOpen).toHaveBeenLastCalledWith('new'));
    expect(sent('projects-create')).toEqual([{ name: 'Mine', scaffold: undefined }]);
  });

  it('deletes only after a second click', async () => {
    render(<StartScreen onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText('Delete Older'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(sent('projects-delete')).toEqual([]);
    fireEvent.click(screen.getByLabelText('Delete Older'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Older')).toBeNull());
    expect(screen.getByText('Newer')).toBeTruthy();
  });

  it('pulls a public repository, and cleans up when it has nothing to read', async () => {
    const onOpen = vi.fn();
    render(<StartScreen onOpen={onOpen} />);
    const box = await screen.findByTestId('pf-public-repo');
    fireEvent.change(box, { target: { value: 'nonsense' } });
    fireEvent.submit(box);
    expect((await screen.findByRole('alert')).textContent).toContain('Use owner/name');
    fireEvent.change(box, { target: { value: 'https://github.com/vercel/ms.git' } });
    fireEvent.submit(box);
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('new'));
    expect(sent('github-pull')).toEqual([{ projectId: 'new', owner: 'vercel', repo: 'ms' }]);
    onOpen.mockClear();
    answers['github-pull'] = () => ok({ pulledFiles: 0 });
    fireEvent.submit(box);
    expect(await screen.findByText('That repository has no readable text files.')).toBeTruthy();
    expect(sent('projects-delete')).toEqual([{ id: 'new' }]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers to connect GitHub, or filters and imports the connected repositories', async () => {
    const first = render(<StartScreen onOpen={vi.fn()} />);
    answers.connect = () => ok({});
    fireEvent.click(await screen.findByTestId('pf-connect-github'));
    expect(await screen.findByText('GitHub sign-in is not configured on this server.')).toBeTruthy();
    first.unmount();
    const onOpen = vi.fn();
    answers.repos = () => ok({ repos: [{ id: 1, fullName: 'me/app', name: 'app', private: true }, { id: 2, fullName: 'me/site', name: 'site', private: false }] });
    answers['github-import'] = () => ok({ project: project('imp', 'site') });
    render(<StartScreen onOpen={onOpen} />);
    fireEvent.change(await screen.findByLabelText('Filter your repositories'), { target: { value: 'site' } });
    const panel = within(screen.getByTestId('pf-import'));
    expect(panel.queryByText('me/app')).toBeNull();
    fireEvent.click(panel.getByText('me/site'));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('imp'));
  });

  it('opens a trending repository, and says when trending or projects cannot load', async () => {
    const onOpen = vi.fn();
    const first = render(<StartScreen onOpen={onOpen} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('new'));
    first.unmount();
    answers['github-trending'] = () => no('upstream');
    answers['projects-list'] = () => no('boom', 'The project list is down.');
    render(<StartScreen onOpen={onOpen} />);
    expect(await screen.findByText(/trending is not reachable/)).toBeTruthy();
    expect(screen.getByText('The project list is down.')).toBeTruthy();
  });
});

describe('The workbench', () => {
  let files: Record<string, string>;
  let tested: boolean;
  const ledger = () => {
    const changed = files['src/index.ts'] !== 'let total = 1;\n';
    return {
      projectId: 'p1', projectName: 'Demo', base: { kind: 'head', label: 'C-1', ref: null }, codeFingerprint: JSON.stringify(files),
      changes: changed ? [{ path: 'src/index.ts', status: 'modified', additions: 1, deletions: 1, hash: 'h', code: true, test: false, reviewed: false }] : [],
      checks: {
        types: { status: 'proved', errors: 0, problems: [] }, lint: { status: 'proved', errors: 0, warnings: 0, info: 0, problems: [] },
        tests: { status: tested ? 'proved' : 'not_run', testFiles: ['src/index.test.ts'], total: 2, passed: 2, failed: 0 },
        run: { status: 'not_run', candidates: ['src/index.ts'] }, review: { status: changed ? 'not_run' : 'not_applicable' },
      },
      order: ['types', 'lint', 'tests', 'run', 'review'], open: ['run'], green: false, remote: null, canPush: false, pushBlockers: [], pushes: [],
    };
  };
  beforeEach(() => {
    files = { 'src/index.ts': 'let total = 1;\n', 'src/index.test.ts': 'test\n', 'notes.md': '# notes\n' };
    tested = false;
    answers = {
      'projects-list': () => ok({ projects: [project('p1', 'Demo')] }),
      'files-tree': () => ok({ tree: Object.keys(files).map((path) => ({ path, language: 'typescript', size: 1, modifiedAt: '' })) }),
      'files-read': (p) => ok({ content: files[String(p.path)] }),
      'files-write': (p) => { files[String(p.path)] = String(p.content); return ok({}); },
      'proof-get': () => ok({ proof: ledger() }),
      'proof-diff': () => ok({ path: 'src/index.ts', hash: 'h', status: 'modified', additions: 1, deletions: 0, before: '', after: files['src/index.ts'], hunks: [{ type: 'add', text: files['src/index.ts'], newLine: 1 }] }),
      'exec-status': () => ok({ wasm: { enabled: true, allowed: true, languages: ['typescript'] } }),
      'layout-get': () => ok({ layout: null }), 'layout-save': () => ok({}),
      'format-code': () => ok({ formatted: 'let total = 100;\n' }),
      'find-references': () => ok({ symbol: 'total', count: 1, references: [{ path: 'src/index.ts', line: 1, column: 5, text: 'let total' }] }),
      'rename-symbol': (p) => { files['src/index.ts'] = files['src/index.ts'].replace(String(p.from), String(p.to)); return ok({ filesChanged: 1, totalOccurrences: 1, changed: [{ path: 'src/index.ts' }] }); },
      explain: () => ok({ explanation: 'It sets a total.' }),
      'bookmark-add': () => ok({}),
      'git-blame': () => no('no_commits', 'Commit first to see who changed what.'),
      'sandbox-exec': () => ok({ stdout: 'from the sandbox', exitCode: 0 }),
    };
  });

  const open = async () => {
    const onExit = vi.fn();
    const view = render(<Workbench projectId="p1" onExit={onExit} />);
    await screen.findByLabelText('Editor');
    await screen.findByTestId('pf-proof-chip');
    return { onExit, ...view };
  };
  const edit = (text: string) => fireEvent.change(screen.getByLabelText('Editor'), { target: { value: text } });
  const key = (k: Record<string, unknown>) => act(async () => { fireEvent.keyDown(window, k); });
  const command = async (label: string) => {
    await key({ key: 'P', ctrlKey: true, shiftKey: true });
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: `>${label}` } });
    await act(async () => { fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' }); });
  };
  const toast = async () => (await screen.findByTestId('pf-toast')).textContent;

  it('opens the entry file, saves an edit to the server, and marks the changed line', async () => {
    await open();
    expect(screen.getByTestId('pf-project-name').textContent).toBe('Demo');
    edit('let total = 2;\n');
    expect(screen.getByTestId('pf-save-state').textContent).toBe('edited');
    await key({ key: 's', ctrlKey: true });
    await waitFor(() => expect(screen.getByTestId('pf-save-state').textContent).toBe('saved'));
    expect(files['src/index.ts']).toBe('let total = 2;\n');
    await waitFor(() => expect(monaco.marks).toHaveBeenCalledWith([expect.objectContaining({ options: expect.objectContaining({ linesDecorationsClassName: 'pf-gutter-add' }) })]));
  });

  it('says so when a save is refused', async () => {
    await open();
    answers['files-write'] = () => no('quota', 'This project is full.');
    edit('let total = 2;\n');
    await key({ key: 's', ctrlKey: true });
    expect(await toast()).toBe('This project is full.');
    expect(screen.getByTestId('pf-save-state').textContent).toBe('not saved');
  });

  it('saves before running, and shows the output', async () => {
    runner.proveRun.mockImplementation(async (l: ReturnType<typeof ledger>, path: string) => ({
      outcome: { ranLocally: true, timedOut: false, elapsedMs: 4, result: { stdout: `ran ${path} with ${files[path].trim()}`, stderr: '', exitCode: 0 } },
      attest: { ok: true, result: { proof: l } },
    }));
    await open();
    edit('let total = 3;\n');
    await key({ key: 'Enter', ctrlKey: true });
    expect(await screen.findByText(/ran src\/index\.ts with let total = 3;/)).toBeTruthy();
  });

  it('will not run a file the browser cannot run', async () => {
    await open();
    await key({ key: 'p', ctrlKey: true });
    fireEvent.change(screen.getByLabelText('File name'), { target: { value: 'notes' } });
    await act(async () => { fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' }); });
    await screen.findByRole('tab', { name: 'notes.md', selected: true });
    await key({ key: 'Enter', ctrlKey: true });
    expect(await toast()).toMatch(/^notes\.md:/);
    expect(runner.proveRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Close notes.md'));
    expect(screen.queryByRole('tab', { name: 'notes.md' })).toBeNull();
  });

  it('runs the tests and updates the proof', async () => {
    runner.proveTests.mockImplementation(async () => { tested = true; return { report: { total: 2, passed: 2, failed: 0, failures: [], files: ['src/index.test.ts'], results: [] }, attest: { ok: true, result: { proof: ledger() } } }; });
    await open();
    expect(screen.getByTestId('pf-proof-chip').textContent).toContain('3/5');
    fireEvent.click(screen.getByTestId('pf-run-tests'));
    await waitFor(() => expect(screen.getByTestId('pf-proof-chip').textContent).toContain('4/5'));
  });

  it('reviews only when something changed', async () => {
    await open();
    await key({ code: 'KeyR', key: 'r', altKey: true });
    expect(await toast()).toBe('Nothing has changed yet.');
    edit('let total = 2;\n');
    await key({ code: 'KeyR', key: 'r', altKey: true });
    await waitFor(() => expect(screen.queryByLabelText('Editor')).toBeNull());
  });

  it('formats, renames across the project, and refuses a rename with no name under the cursor', async () => {
    await open();
    await key({ key: 'F', code: 'KeyF', altKey: true, shiftKey: true });
    await waitFor(() => expect((screen.getByLabelText('Editor') as HTMLTextAreaElement).value).toBe('let total = 100;\n'));
    vi.stubGlobal('prompt', () => 'sum');
    await key({ key: 'F2' });
    await waitFor(() => expect((screen.getByLabelText('Editor') as HTMLTextAreaElement).value).toBe('let sum = 100;\n'));
    expect(await toast()).toContain('Renamed 1 in 1 file.');
    cursor.word = null;
    await key({ key: 'F2' });
    await waitFor(async () => expect(await toast()).toContain('Put the cursor on a name'));
    vi.unstubAllGlobals();
  });

  it('finds references, explains, bookmarks and uses the sandbox from the command list', async () => {
    await open();
    await command('Find references');
    expect(await screen.findByText(/let total/, { selector: 'button *, button' })).toBeTruthy();
    await command('Explain this code');
    expect(await screen.findByText('It sets a total.')).toBeTruthy();
    await command('Bookmark this line');
    expect(await toast()).toBe('Bookmarked line 1.');
    expect(sent('bookmark-add')[0]).toMatchObject({ path: 'src/index.ts', line: 1, label: 'let total = 1;' });
    await command('Run in the server sandbox');
    expect(await screen.findByText('from the sandbox')).toBeTruthy();
    await command('Blame');
    await waitFor(async () => expect(await toast()).toBe('Commit first to see who changed what.'));
  });

  it('switches panes by keyboard, opens the local workspace, and goes back', async () => {
    const { onExit } = await open();
    await key({ code: 'Digit6', key: '6', altKey: true });
    expect(await screen.findByTestId('pf-local-pane')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Back to projects'));
    expect(onExit).toHaveBeenCalled();
  });

  it('becomes three tabs on a phone', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('900'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })) as never;
    try {
      await open();
      fireEvent.click(screen.getByTestId('pf-mtab-proof'));
      expect(await screen.findByTestId('pf-strip')).toBeTruthy();
      expect(screen.queryByLabelText('Editor')).toBeNull();
      fireEvent.click(screen.getByTestId('pf-mtab-files'));
      fireEvent.click(await screen.findByText('notes.md'));
      await waitFor(() => expect((screen.getByLabelText('Editor') as HTMLTextAreaElement).value).toBe('# notes\n'));
    } finally { window.matchMedia = original; }
  });

  it('makes, renames and deletes files from the file list', async () => {
    answers['files-rename'] = (p) => { files[String(p.to)] = files[String(p.from)]; delete files[String(p.from)]; return ok({}); };
    answers['files-delete'] = (p) => { delete files[String(p.path)]; return ok({}); };
    await open();
    const list = within(screen.getByTestId('pf-pane-files'));
    fireEvent.click(list.getByLabelText('New file'));
    fireEvent.change(screen.getByTestId('pf-new-file'), { target: { value: '/src/new.ts' } });
    fireEvent.submit(screen.getByTestId('pf-new-file'));
    await screen.findByRole('tab', { name: 'new.ts', selected: true });
    expect(files['src/new.ts']).toBe('');

    fireEvent.click(list.getByLabelText('Rename new.ts'));
    fireEvent.change(list.getByDisplayValue('src/new.ts'), { target: { value: ' ' } });
    fireEvent.submit(list.getByDisplayValue(''));
    expect(await toast()).toContain('a file name cannot be empty');
    fireEvent.click(list.getByLabelText('Rename new.ts'));
    fireEvent.change(list.getByDisplayValue('src/new.ts'), { target: { value: 'src/kept.ts' } });
    fireEvent.submit(list.getByDisplayValue('src/kept.ts'));
    await screen.findByRole('tab', { name: 'kept.ts', selected: true });
    expect(screen.queryByRole('tab', { name: 'new.ts' })).toBeNull();

    fireEvent.click(await list.findByLabelText('Delete kept.ts'));
    expect(sent('files-delete')).toEqual([]);
    fireEvent.click(list.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(list.queryByText('kept.ts')).toBeNull());
    expect(files['src/kept.ts']).toBeUndefined();
  });

  it('jumps to a symbol, and folds a folder away', async () => {
    answers['symbols-outline'] = () => ok({ source: 'parser', symbols: [{ name: 'total', kind: 'variable', line: 1 }] });
    await open();
    fireEvent.click(await within(await screen.findByLabelText('Outline')).findByText('total'));
    await waitFor(() => expect(monaco.reveal).toHaveBeenCalledWith(1));
    const list = within(screen.getByTestId('pf-pane-files'));
    fireEvent.click(list.getByText('src'));
    expect(list.queryByText('index.ts')).toBeNull();
    expect(list.getByText('notes.md')).toBeTruthy();
  });

  it('searches, previews a replacement before writing it, and finds TODOs', async () => {
    answers['search-project'] = () => ok({ hits: [{ file: 'src/index.ts', line: 1, column: 5, preview: files['src/index.ts'], matchText: 'total' }] });
    answers['replace-project'] = (p) => { if (!p.dryRun) files['src/index.ts'] = 'let sum = 1;\n'; return ok({ filesChanged: 1, totalReplacements: 1, changed: [{ path: 'src/index.ts' }] }); };
    answers['todo-scan'] = () => ok({ todos: [{ path: 'notes.md', line: 3, tag: 'TODO', text: 'write more' }] });
    await open();
    await key({ code: 'Digit2', key: '2', altKey: true });
    fireEvent.change(screen.getByTestId('pf-search'), { target: { value: 'total' } });
    expect(await screen.findByText('1 result')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Aa' }));
    await waitFor(() => expect(sent('search-project').at(-1)).toMatchObject({ query: 'total', caseSensitive: true }));
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'sum' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect((screen.getByLabelText('Editor') as HTMLTextAreaElement).value).toBe('let sum = 1;\n'));
    expect(sent('replace-project').map((p) => p.dryRun)).toEqual([true, false]);
    fireEvent.click(screen.getByText('Scan for TODO / FIXME'));
    fireEvent.click(await screen.findByText('write more'));
    await screen.findByRole('tab', { name: 'notes.md', selected: true });
  });

  it('commits, branches, stashes and discards, saying what happened each time', async () => {
    let status = { branch: 'main', branches: ['main', 'try'], modified: ['src/index.ts'], staged: [] as string[], head: null as string | null, clean: false };
    const log: Record<string, unknown>[] = [];
    answers['git-status'] = () => ok(status);
    answers['git-log'] = () => ok({ log });
    answers['git-stash-list'] = () => ok({ stashes: status.clean ? [{ id: 's1', message: 'Stash 10:00', createdAt: '' }] : [] });
    answers['git-diff'] = () => ok({ hunks: [{ type: 'del', text: 'let total = 1;', oldLine: 1 }, { type: 'add', text: 'let total = 9;', newLine: 1 }] });
    answers['git-stage'] = () => { status = { ...status, staged: status.modified, modified: [] }; return ok({}); };
    answers['git-commit'] = (p) => { log.push({ id: 'c1', number: 'C-1', message: p.message, paths: status.staged, branch: status.branch, committedAt: '2026-12-01T00:00:00Z', parent: null }); status = { ...status, staged: [] }; return ok({ commit: {} }); };
    answers['git-checkout'] = (p) => { status = { ...status, branch: String(p.branch) }; return ok({}); };
    answers['git-branch-create'] = (p) => { status = { ...status, branch: String(p.name), branches: [...status.branches, String(p.name)] }; return ok({}); };
    answers['git-stash'] = () => { status = { ...status, modified: [], clean: true }; return ok({}); };
    answers['git-stash-pop'] = () => no('conflict', 'That stash no longer fits.');
    answers['git-discard'] = () => ok({});
    answers['git-merge'] = () => ok({});
    await open();
    await key({ code: 'Digit3', key: '3', altKey: true });
    const pane = within(await screen.findByTestId('pf-pane-changes'));
    fireEvent.click(await pane.findByText('src/index.ts'));
    expect(await screen.findByText(/let total = 9;/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Editor' }));

    fireEvent.click(pane.getByLabelText('Discard changes to src/index.ts'));
    expect(sent('git-discard')).toEqual([]);
    fireEvent.click(pane.getByRole('button', { name: 'Discard' }));
    expect(await pane.findByText('Restored src/index.ts.')).toBeTruthy();

    fireEvent.change(pane.getByLabelText('Commit message'), { target: { value: ' Raise the total ' } });
    fireEvent.submit(pane.getByLabelText('Commit message'));
    expect(await pane.findByText('Raise the total')).toBeTruthy();
    expect(sent('git-stage')).toHaveLength(1);
    await waitFor(() => expect((pane.getByLabelText('Commit message') as HTMLTextAreaElement).value).toBe(''));

    fireEvent.click(pane.getByLabelText('Merge try into main'));
    expect(await pane.findByText('Merged try.')).toBeTruthy();
    fireEvent.click(pane.getByRole('button', { name: 'try' }));
    expect(await pane.findByText('On try.')).toBeTruthy();
    fireEvent.change(pane.getByLabelText('New branch name'), { target: { value: 'idea' } });
    fireEvent.submit(pane.getByLabelText('New branch name'));
    await waitFor(() => expect(pane.getByTestId('pf-branch').textContent).toBe('idea'));
    fireEvent.click(pane.getByRole('button', { name: 'Stash' }));
    fireEvent.click(await pane.findByRole('button', { name: 'Pop' }));
    expect(await pane.findByText('That stash no longer fits.')).toBeTruthy();
  });
});

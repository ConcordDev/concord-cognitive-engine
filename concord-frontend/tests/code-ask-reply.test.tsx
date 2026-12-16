/**
 * Ask in the Code lens (Proof workbench) is a coding assistant: answers render
 * as markdown with highlighted code, every code block can be copied or applied
 * as a proposal (which opens the same diff → Accept flow as other AI edits and
 * writes nothing by itself), a transient failure offers Retry, and the Agent
 * pane can be widened.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// The server's reply, as lensRun hands it back (an axios-style { data } envelope).
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: async (...a: unknown[]) => ({ data: await lensRun(...a) }) }));
vi.mock('@/components/code/localExec', () => ({ runGeneratedTests: vi.fn(), runLocalScript: vi.fn() }));

import { AskReply, guessTarget } from '@/components/code/proof/AskReply';
import { AgentPane, proposeFromAsk } from '@/components/code/proof/AgentPane';
import { clampPaneWidth, PaneResizer, PANE_MIN, PANE_MAX } from '@/components/code/proof/PaneResizer';

const ANSWER = [
  'The total is **wrong** because of `range`.',
  '',
  '```python',
  'def total(xs):',
  '    return sum(xs)',
  '```',
].join('\n');

beforeEach(() => { lensRun.mockReset(); });

describe('Ask answers render as markdown with code blocks', () => {
  it('renders emphasis and inline code, and highlights the code block', () => {
    const { container } = render(<AskReply text={ANSWER} files={[]} active="src/sum.py" onApply={async () => null} />);
    const reply = screen.getByTestId('pf-ask-reply');
    expect(reply.textContent).not.toContain('**');
    expect(reply.querySelector('strong')?.textContent).toBe('wrong');
    expect(reply.querySelector('p code')?.textContent).toBe('range');
    const code = container.querySelector('pre code');
    expect(code?.className).toMatch(/language-python/);
    expect(code?.querySelector('.hljs-keyword')?.textContent).toBe('def');
    expect(screen.getByTestId('pf-ask-block').textContent).toContain('python');
  });

  it('copies the block text exactly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AskReply text={ANSWER} files={[]} active={null} onApply={async () => null} />);
    fireEvent.click(screen.getByTestId('pf-ask-copy'));
    await waitFor(() => expect(screen.getByTestId('pf-ask-copy').textContent).toContain('Copied'));
    expect(writeText).toHaveBeenCalledWith('def total(xs):\n    return sum(xs)');
  });

  it('Apply as proposal names a target file the member can change, then hands it the block', async () => {
    const onApply = vi.fn().mockResolvedValue(null);
    render(<AskReply text={ANSWER} files={['src/sum.py']} active="README.md" onApply={onApply} />);
    fireEvent.click(screen.getByTestId('pf-ask-apply'));
    const target = screen.getByTestId('pf-ask-target') as HTMLInputElement;
    expect(target.value).toBe('src/sum.py');
    fireEvent.change(target, { target: { value: 'src/total.py' } });
    fireEvent.click(screen.getByTestId('pf-ask-propose'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith('src/total.py', 'def total(xs):\n    return sum(xs)'));
    await waitFor(() => expect(screen.queryByTestId('pf-ask-target')).toBeNull());
  });

  it('refuses a target that is not a file path, and shows a failure from opening the diff', async () => {
    const onApply = vi.fn().mockResolvedValue('Could not open the diff: offline');
    render(<AskReply text={ANSWER} files={[]} active={null} onApply={onApply} />);
    fireEvent.click(screen.getByTestId('pf-ask-apply'));
    fireEvent.change(screen.getByTestId('pf-ask-target'), { target: { value: 'not a path' } });
    fireEvent.click(screen.getByTestId('pf-ask-propose'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/file path/);
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('pf-ask-target'), { target: { value: 'a.py' } });
    fireEvent.click(screen.getByTestId('pf-ask-propose'));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not open the diff: offline');
  });
});

describe('guessTarget', () => {
  const base = { lang: 'python', meta: null, code: 'x = 1', files: [] as string[], active: null as string | null };
  it('prefers a path in the fence, then a path comment, then the open file, then a read file', () => {
    expect(guessTarget({ ...base, meta: 'src/app.py', active: 'b.py' })).toBe('src/app.py');
    expect(guessTarget({ ...base, meta: 'title="lib/x.py"' })).toBe('lib/x.py');
    expect(guessTarget({ ...base, code: '# file: tools/run.py\nx = 1', active: 'b.py' })).toBe('tools/run.py');
    expect(guessTarget({ ...base, code: '// src/a.ts\nconst a = 1', lang: 'ts' })).toBe('src/a.ts');
    expect(guessTarget({ ...base, active: 'b.py', files: ['c.py'] })).toBe('b.py');
    expect(guessTarget({ ...base, active: 'README.md', files: ['notes.md', 'c.py'] })).toBe('c.py');
    expect(guessTarget({ ...base, lang: null, active: 'README.md', files: ['c.py'] })).toBe('README.md');
    expect(guessTarget({ ...base, lang: null })).toBe('');
  });
});

describe('proposeFromAsk', () => {
  it('reads the file as it is now and adds an Ask proposal; nothing is written', async () => {
    lensRun.mockImplementation(async (domain: string, action: string, input: { path: string }) => {
      expect(domain).toBe('code');
      expect(action).toBe('files-read');
      return { ok: true, result: { content: `old ${input.path}\n` } };
    });
    const add = vi.fn((p) => ({ ...p, id: 'p1', status: 'open', at: 'now' }));
    const p = await proposeFromAsk({ add }, 'proj', 'fix total', 'src/sum.py', 'def total(xs):\n    return sum(xs)');
    expect(p.id).toBe('p1');
    const arg = add.mock.calls[0][0];
    expect(arg.origin).toBe('ask');
    expect(arg.title).toBe('From Ask: fix total');
    expect(arg.edits).toEqual([{ path: 'src/sum.py', before: 'old src/sum.py\n', after: 'def total(xs):\n    return sum(xs)\n' }]);
    expect(arg.evidence).toMatch(/Not run yet/);
    expect(lensRun.mock.calls.every((c) => c[1] === 'files-read')).toBe(true);
  });

  it('a path that does not exist yet is a new file (before is null)', async () => {
    lensRun.mockResolvedValue({ ok: false, error: 'not_found', message: 'no such file' });
    const add = vi.fn((p) => ({ ...p, id: 'p2', status: 'open', at: 'now' }));
    await proposeFromAsk({ add }, 'proj', '', 'new.py', 'x = 1\n');
    expect(add.mock.calls[0][0].edits[0].before).toBeNull();
    expect(add.mock.calls[0][0].evidence).toMatch(/a new file/);
  });
});

describe('Ask in the Agent pane', () => {
  const ps = { active: 'src/sum.py', saveAll: vi.fn().mockResolvedValue(undefined) };
  const agent = { proposals: [], add: vi.fn(), writeTests: vi.fn() };
  const pane = (onOpenProposal = vi.fn()) => render(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <AgentPane ps={ps as any} projectId="proj" agent={agent as any} onOpenProposal={onOpenProposal} />,
  );

  it('a failed answer offers Retry, which asks the same question again', async () => {
    let chats = 0;
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'agent-tasks-list') return { ok: true, result: { tasks: [] } };
      if (action === 'codebase-chat') {
        chats += 1;
        return chats === 1
          ? { ok: false, error: 'no_answer', message: 'the model did not answer (HTTP 400)' }
          : { ok: true, result: { reply: ANSWER, contextFiles: ['src/sum.py'] } };
      }
      return { ok: false, error: 'unexpected', message: action };
    });
    pane();
    fireEvent.change(screen.getByTestId('pf-agent-input'), { target: { value: 'why is total wrong?' } });
    fireEvent.click(screen.getByTestId('pf-agent-go'));
    const retry = await screen.findByTestId('pf-ask-retry');
    expect(screen.getByText(/HTTP 400/)).toBeTruthy();
    fireEvent.click(retry);
    await screen.findByTestId('pf-ask-reply');
    expect(screen.queryByTestId('pf-ask-retry')).toBeNull();
    const asks = lensRun.mock.calls.filter((c) => c[1] === 'codebase-chat');
    expect(asks).toHaveLength(2);
    expect(asks[1][2].message).toBe('why is total wrong?');
    expect(asks[1][2].history).toEqual([]);
  });

  it('Apply as proposal on an answer opens the diff for that proposal', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'agent-tasks-list') return { ok: true, result: { tasks: [] } };
      if (action === 'codebase-chat') return { ok: true, result: { reply: ANSWER, contextFiles: ['src/sum.py'] } };
      if (action === 'files-read') return { ok: true, result: { content: 'def total(xs):\n    return 0\n' } };
      return { ok: false, error: 'unexpected', message: action };
    });
    agent.add.mockImplementation((p) => ({ ...p, id: 'ask-1', status: 'open', at: 'now' }));
    const onOpen = vi.fn();
    pane(onOpen);
    fireEvent.change(screen.getByTestId('pf-agent-input'), { target: { value: 'fix total' } });
    fireEvent.click(screen.getByTestId('pf-agent-go'));
    fireEvent.click(await screen.findByTestId('pf-ask-apply'));
    expect((screen.getByTestId('pf-ask-target') as HTMLInputElement).value).toBe('src/sum.py');
    fireEvent.click(screen.getByTestId('pf-ask-propose'));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('ask-1'));
    const added = agent.add.mock.calls.at(-1)![0];
    expect(added.title).toBe('From Ask: fix total');
    expect(added.edits[0].before).toBe('def total(xs):\n    return 0\n');
    expect(lensRun.mock.calls.some((c) => c[1] === 'files-write')).toBe(false);
  });
});

describe('the Agent pane width', () => {
  it('clamps to the minimum, the maximum and 60% of the viewport', () => {
    expect(clampPaneWidth(100, 1440)).toBe(PANE_MIN);
    expect(clampPaneWidth(500, 1440)).toBe(500);
    expect(clampPaneWidth(5000, 1440)).toBe(PANE_MAX);
    expect(clampPaneWidth(Infinity, 1440)).toBe(PANE_MAX);
    expect(clampPaneWidth(700, 1000)).toBe(600);
    expect(clampPaneWidth(NaN, 1440)).toBe(PANE_MIN);
    expect(clampPaneWidth(400, 300)).toBe(PANE_MIN);
  });

  it('the handle widens and narrows with the keyboard', () => {
    const onChange = vi.fn();
    render(<PaneResizer width={320} onChange={onChange} label="Agent pane width" />);
    const h = screen.getByRole('separator', { name: 'Agent pane width' });
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    fireEvent.keyDown(h, { key: 'ArrowLeft' });
    fireEvent.keyDown(h, { key: 'Home' });
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([352, 288, PANE_MIN]);
  });
});

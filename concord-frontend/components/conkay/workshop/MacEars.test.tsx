import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spokenAnswer } from '@/lib/mac-kay';
import { MacEars } from './MacEars';
import type { WsMessage } from './useWorkshopController';

const msg = (id: string, role: 'user' | 'assistant', text: string, more: Partial<WsMessage> = {}): WsMessage => ({ id, role, text, at: '2027-01-01T00:00:00Z', ...more });
const say = (text: string) => act(() => { window.dispatchEvent(new CustomEvent('concord:kay-heard', { detail: { text } })); });
const holder = window as unknown as { webkit?: unknown };

describe('the Workshop and the Mac app', () => {
  const postMessage = vi.fn(), send = vi.fn();
  beforeEach(() => { postMessage.mockReset(); send.mockReset(); holder.webkit = { messageHandlers: { kay: { postMessage } } }; });
  afterEach(() => { delete holder.webkit; });
  const old = [msg('a', 'user', 'hello'), msg('b', 'assistant', 'An old answer.')];

  it('sends what was heard, and says the answer once it is finished', () => {
    const view = render(<MacEars messages={old} busy={false} ready send={send} />);
    expect(view.container.querySelector('[data-kay-listens]')).not.toBeNull();
    say('design a wall bracket for 200 pounds');
    expect(send).toHaveBeenCalledExactlyOnceWith('design a wall bracket for 200 pounds');
    const asked = [...old, msg('c', 'user', 'design a wall bracket for 200 pounds')];
    view.rerender(<MacEars messages={[...asked, msg('d', 'assistant', 'Working on it', { pending: true })]} busy ready send={send} />);
    expect(postMessage).not.toHaveBeenCalled();
    const done = [...asked, msg('d', 'assistant', '**It holds.** Worst part is at 31 %.')];
    view.rerender(<MacEars messages={done} busy ready send={send} />);
    view.rerender(<MacEars messages={done} busy={false} ready send={send} />);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ say: 'It holds. Worst part is at 31 %.' });
  });

  it('keeps quiet about what was typed, before and after', () => {
    const view = render(<MacEars messages={old} busy={false} ready send={send} />);
    view.rerender(<MacEars messages={[...old, msg('c', 'assistant', 'Typed answer.')]} busy={false} ready send={send} />);
    expect(postMessage).not.toHaveBeenCalled();
    say('how heavy is it');
    const spoken = [...old, msg('c', 'assistant', 'Typed answer.'), msg('d', 'assistant', 'It weighs 44 pounds.')];
    view.rerender(<MacEars messages={spoken} busy={false} ready send={send} />);
    view.rerender(<MacEars messages={[...spoken, msg('e', 'assistant', 'Typed again.')]} busy={false} ready send={send} />);
    expect(postMessage.mock.calls).toEqual([[{ say: 'It weighs 44 pounds.' }]]);
  });

  it('a second request while she works is queued, and both answers are said', () => {
    const view = render(<MacEars messages={old} busy={false} ready send={send} />);
    say('one'); say('two');
    const q = msg('q', 'user', 'two', { queued: true });
    view.rerender(<MacEars messages={[...old, msg('c', 'assistant', 'First.'), q]} busy ready send={send} />);
    view.rerender(<MacEars messages={[...old, msg('c', 'assistant', 'First.'), { ...q, queued: false }, msg('d', 'assistant', 'Second.')]} busy={false} ready send={send} />);
    expect(postMessage.mock.calls.map((x) => x[0].say)).toEqual(['First.', 'Second.']);
  });

  it('takes no words until the saved conversation is back', () => {
    const view = render(<MacEars messages={[]} busy={false} ready={false} send={send} />);
    expect(view.container.innerHTML).toBe('');
    say('too early');
    expect(send).not.toHaveBeenCalled();
    view.rerender(<MacEars messages={old} busy={false} ready send={send} />);
    expect(view.container.querySelector('[data-kay-listens]')).not.toBeNull();
    say('now');
    expect(send).toHaveBeenCalledExactlyOnceWith('now');
  });

  it('does nothing in a browser', () => {
    delete holder.webkit;
    const view = render(<MacEars messages={old} busy={false} ready send={send} />);
    say('hello');
    expect(send).not.toHaveBeenCalled();
    expect(view.container.innerHTML).toBe('');
  });
});

describe('what is said out loud', () => {
  it('drops tables, headings and markup, and keeps numbers whole', () => {
    expect(spokenAnswer('## Result\n| a | b |\n|---|---|\n- Wall is 2.5 mm\n- **Passes** at 36 %\n')).toBe('Wall is 2.5 mm. Passes at 36 %.');
  });
  it('stops at a whole sentence and says there is more', () => {
    const out = spokenAnswer(`${'This sentence has a few words in it. '.repeat(20)}`);
    expect(out.length).toBeLessThan(350);
    expect(out).toMatch(/words in it\. The rest is on screen\.$/);
  });
  it('cuts one endless sentence between words', () => {
    expect(spokenAnswer('word '.repeat(200))).toMatch(/word\. The rest is on screen\.$/);
  });
});

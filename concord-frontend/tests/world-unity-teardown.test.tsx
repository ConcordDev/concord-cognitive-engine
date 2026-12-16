import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { UnityFrame, teardownUnityFrame, useReleaseWhenHidden, UNITY_HIDDEN_RELEASE_MS } from '@/components/world/UnityFrame';
import { applyUnityWebEmbed } from '@/app/unity-client/index.html/helpers';

const setVisibility = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
};

function Toggle() {
  const [on, setOn] = useState(true);
  return <div>{on && <UnityFrame id="concordia-unity-webgl" src="/unity-client/index.html?world=hub" />}<button onClick={() => setOn(false)}>leave</button></div>;
}

describe('the Unity player is torn down, not left to the frame GC', () => {
  beforeEach(() => setVisibility('visible'));
  afterEach(() => vi.useRealTimers());

  it('leaving asks Unity to Quit and unloads the player page before the frame is removed', () => {
    render(<Toggle />);
    const frame = document.getElementById('concordia-unity-webgl') as HTMLIFrameElement;
    const quit = vi.fn(async () => {});
    Object.defineProperty(frame.contentWindow!, 'unityInstance', { configurable: true, value: { Quit: quit } });
    const srcSet = vi.spyOn(frame, 'src', 'set');
    fireEvent.click(screen.getByText('leave'));
    expect(quit).toHaveBeenCalledTimes(1);
    expect(srcSet).toHaveBeenCalledWith('about:blank');
    expect(document.getElementById('concordia-unity-webgl')).toBeNull();
  });

  it('a player with no reachable instance (cross-origin build) is still unloaded, and nothing throws', () => {
    const el = document.createElement('iframe');
    Object.defineProperty(el, 'contentWindow', { get: () => { throw new DOMException('Blocked a frame', 'SecurityError'); } });
    expect(() => teardownUnityFrame(el)).not.toThrow();
    expect(el.getAttribute('src')).toBe('about:blank');
    expect(() => teardownUnityFrame(null)).not.toThrow();
  });

  it('a tab hidden for 5 minutes releases the player; coming back sooner keeps it', () => {
    vi.useFakeTimers();
    function Probe() {
      const [released, resume] = useReleaseWhenHidden();
      return <button data-testid="probe" onClick={resume}>{String(released)}</button>;
    }
    render(<Probe />);
    const released = () => screen.getByTestId('probe').textContent;
    act(() => setVisibility('hidden'));
    act(() => { vi.advanceTimersByTime(UNITY_HIDDEN_RELEASE_MS - 1000); });
    act(() => setVisibility('visible'));
    act(() => { vi.advanceTimersByTime(UNITY_HIDDEN_RELEASE_MS * 2); });
    expect(released()).toBe('false');
    act(() => setVisibility('hidden'));
    act(() => { vi.advanceTimersByTime(UNITY_HIDDEN_RELEASE_MS); });
    expect(released()).toBe('true');
    fireEvent.click(screen.getByTestId('probe'));
    expect(released()).toBe('false');
  });

  it('the served player exposes its instance (once) so it can be quit', () => {
    const stock = '<script>createUnityInstance(canvas, config, () => {}).then((unityInstance) => {\n  loading.style.display = "none";\n});</script>';
    const once = applyUnityWebEmbed(stock);
    expect(once).toContain('window.unityInstance = unityInstance;');
    expect(applyUnityWebEmbed(once).split('window.unityInstance = unityInstance').length).toBe(2);
  });
});

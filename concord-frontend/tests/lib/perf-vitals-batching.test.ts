import { describe, it, expect, vi, beforeEach } from 'vitest';
import { observeWebVitals, flushWebVitals, __resetPerfForTest, MAX_BEACONS_PER_PAGE, markLensLoad } from '@/lib/perf';

type Cb = (list: { getEntries: () => unknown[] }) => void;
const observers: Record<string, Cb> = {};
class FakePO {
  cb: Cb;
  constructor(cb: Cb) { this.cb = cb; }
  observe({ type }: { type: string }) { observers[type] = this.cb; }
}
const shift = (value: number) => observers['layout-shift']({ getEntries: () => [{ value, hadRecentInput: false }] });
const hide = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
};
const sent = () => (navigator.sendBeacon as ReturnType<typeof vi.fn>).mock.calls.map(([, blob]) => blob as Blob);

describe('web vitals are batched, not beaconed per update', () => {
  beforeEach(() => {
    __resetPerfForTest();
    for (const k of Object.keys(observers)) delete observers[k];
    (window as unknown as { PerformanceObserver: unknown }).PerformanceObserver = FakePO;
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: vi.fn(() => true) });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('20 layout-shift batches send nothing until the page is hidden, then one CLS beacon with the total', async () => {
    observeWebVitals();
    for (let i = 0; i < 20; i++) shift(0.01);
    const clsBeacons = () => sent().length;
    expect(clsBeacons()).toBe(0);
    hide();
    expect(sent().length).toBe(1);
    const body = JSON.parse(await sent()[0].text());
    expect(body.name).toBe('CLS');
    expect(body.value).toBeCloseTo(0.2, 5);
  });

  it('a value that has not changed is not sent again; a changed one is', () => {
    observeWebVitals();
    shift(0.1);
    flushWebVitals();
    flushWebVitals();
    expect(sent().length).toBe(1);
    shift(0.05);
    flushWebVitals();
    expect(sent().length).toBe(2);
  });

  it('LCP sends its last candidate once, on pagehide', () => {
    observeWebVitals();
    observers['largest-contentful-paint']({ getEntries: () => [{ startTime: 900 }] });
    observers['largest-contentful-paint']({ getEntries: () => [{ startTime: 1400 }] });
    expect(sent().length).toBe(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(sent().length).toBe(1);
  });

  it('observing twice does not double the listeners', () => {
    observeWebVitals(); observeWebVitals();
    shift(0.1);
    hide();
    expect(sent().length).toBe(1);
  });

  it('caps beacons per page load', () => {
    for (let i = 0; i < MAX_BEACONS_PER_PAGE + 10; i++) markLensLoad(`lens-${i}`);
    return new Promise<void>((r) => setTimeout(() => { expect(sent().length).toBe(MAX_BEACONS_PER_PAGE); r(); }, 50));
  });
});

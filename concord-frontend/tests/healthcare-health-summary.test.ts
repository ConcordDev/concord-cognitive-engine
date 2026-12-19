import { describe, it, expect, vi, afterEach } from 'vitest';
import { downloadText, printHtml, summaryHtml } from '@/components/healthcare/healthSummary';

describe('health summary print and download', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('escapes every HTML special character in the printed page', () => {
    const html = summaryHtml({
      name: `A&B <C> "D" 'E'`,
      kindLabel: 'Me',
      allergies: [{ allergen: 'Peanut & tree', severity: 'life_threatening', reaction: '<hives>' }],
      medicines: [{ name: 'Drug "X"', strength: "10'mg" }],
      vaccines: [{ vaccine: 'MMR' }],
      appointments: [{ title: 'Visit', date: '2027-01-01', time: '09:00', place: 'Clinic & Lab' }],
      printedOn: '12/19/2026',
    });
    expect(html).toContain('A&amp;B &lt;C&gt; &quot;D&quot; &#39;E&#39;');
    expect(html).toContain('Peanut &amp; tree (life threatening) — &lt;hives&gt;');
    expect(html).toContain('Drug &quot;X&quot; 10&#39;mg');
    expect(html).toContain('Visit — 2027-01-01 09:00, Clinic &amp; Lab');
  });

  it('printHtml writes into a hidden frame and asks the browser to print', () => {
    vi.useFakeTimers();
    const print = vi.fn();
    const focus = vi.fn();
    printHtml('<p>summary</p>');
    const frame = document.querySelector('iframe');
    expect(frame).toBeTruthy();
    expect(frame?.getAttribute('aria-hidden')).toBe('true');
    Object.defineProperty(frame, 'contentWindow', {
      configurable: true,
      value: { print, focus, addEventListener: vi.fn() },
    });
    vi.advanceTimersByTime(50);
    expect(focus).toHaveBeenCalled();
    expect(print).toHaveBeenCalled();
  });

  it('printHtml removes the frame when the document cannot be written', () => {
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag);
      if (tag === 'iframe') {
        Object.defineProperty(el, 'contentDocument', { configurable: true, value: null });
      }
      return el;
    });
    printHtml('<p>x</p>');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('downloadText creates a named blob link and revokes the object URL', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:summary');
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    downloadText('ada-health.fhir.json', '{"ok":true}', 'application/fhir+json');
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:summary');
  });
});

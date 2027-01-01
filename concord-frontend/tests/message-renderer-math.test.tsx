import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import MessageRenderer, { markMath } from '@/components/chat/MessageRenderer';

describe('MessageRenderer math', () => {
  it('draws \\( \\) and \\[ \\] with KaTeX instead of showing raw LaTeX', () => {
    const { container } = render(
      <MessageRenderer content={'The area is \\(\\pi r^2\\).\n\n\\[\\int_0^1 x\\,dx = \\tfrac{1}{2}\\]'} />,
    );
    const formulas = container.querySelectorAll('[data-testid="math-formula"]');
    expect(formulas.length).toBe(2);
    expect(container.textContent).not.toContain('\\(');
    expect(container.textContent).not.toContain('\\[');
    expect(container.querySelector('.katex-display')).not.toBeNull();
  });

  it('draws $$ blocks', () => {
    const { container } = render(<MessageRenderer content={'$$E = mc^2$$'} />);
    expect(container.querySelector('.katex-display')).not.toBeNull();
  });

  it('leaves code blocks and plain dollar amounts alone', () => {
    const src = 'It costs $5 and $10.\n\n```\nconst x = "\\\\(a\\\\)";\n```';
    expect(markMath(src)).toBe(src);
    const { container } = render(<MessageRenderer content={src} />);
    expect(container.querySelector('[data-testid="math-formula"]')).toBeNull();
    expect(container.textContent).toContain('$5 and $10');
  });
});

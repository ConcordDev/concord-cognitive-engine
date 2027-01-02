import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { plainWords } from '@/components/marketing/board/kit';

describe('marketing piece words', () => {
  it('draws bold and drops the asterisks', () => {
    const { container } = render(<p>{plainWords("**TEST Shop Open Day** We're opening at 10.")}</p>);
    expect(container.textContent).toBe("TEST Shop Open Day We're opening at 10.");
    expect(container.querySelector('strong')?.textContent).toBe('TEST Shop Open Day');
  });
  it('drops heading marks and leaves plain text as it is', () => {
    const { container } = render(<p>{plainWords('# Big news\nCome by.')}</p>);
    expect(container.textContent).toBe('Big news\nCome by.');
  });
});

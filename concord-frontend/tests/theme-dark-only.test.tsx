import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { ThemeToggle, LIGHT_MODE_AVAILABLE } from '@/components/common/ThemeToggle';

describe('light mode is hidden', () => {
  beforeEach(() => { localStorage.setItem('concord_theme', 'light'); document.documentElement.classList.add('light'); });
  it('shows no toggle, clears a saved light choice and keeps the page dark', () => {
    expect(LIGHT_MODE_AVAILABLE).toBe(false);
    const { container } = render(<ThemeToggle />);
    expect(container.innerHTML).toBe('');
    expect(document.documentElement.classList.contains('light')).toBe(false);
    expect(localStorage.getItem('concord_theme')).toBeNull();
  });
});

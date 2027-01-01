import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import * as mod from '@/components/world/ConcordiaPlayDoor';

describe('Concordia play door', () => {
  it('explains the page in plain words and links the download page', () => {
    const Door = ((mod as Record<string, unknown>).ConcordiaPlayDoor ?? (mod as Record<string, unknown>).default) as React.ComponentType;
    render(<Door />);
    expect(document.body.textContent).not.toMatch(/OS world surface|unity-ws|AAA/);
    expect(screen.getByRole('link', { name: 'download page' }).getAttribute('href')).toBe('/download/concordia');
  });
});

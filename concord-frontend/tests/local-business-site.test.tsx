import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import LocalBusinessSite, { SitePreview, EMPTY_SITE } from '@/components/local-business/LocalBusinessSite';

describe('local business template', () => {
  it('honest empty states, no invented services', () => {
    render(<SitePreview site={EMPTY_SITE} />);
    expect(screen.getByText('No services listed yet.')).toBeTruthy();
    expect(screen.getByText(/Add a booking link or phone/)).toBeTruthy();
  });
  it('real booking and call buttons', () => {
    render(<SitePreview site={{ ...EMPTY_SITE, name: 'Sharp Cuts', phone: '555-0100',
      bookingUrl: 'https://example.com/book',
      services: [{ name: 'Cut', description: '', priceText: '$30', durationMin: 30 }] }} />);
    expect(screen.getByRole('link', { name: 'Book now' })).toHaveAttribute('href', 'https://example.com/book');
    expect(screen.getByRole('link', { name: /Call/ })).toHaveAttribute('href', 'tel:5550100');
    expect(screen.getByText('Cut')).toBeTruthy();
  });
  it('editor adds a service and persists the draft', () => {
    localStorage.clear();
    render(<LocalBusinessSite />);
    fireEvent.change(screen.getByLabelText('Service name'), { target: { value: 'Fade' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add service' }));
    expect(screen.getAllByText('Fade').length).toBeGreaterThan(0);
    expect(localStorage.getItem('local-business-draft-v1')).toContain('Fade');
  });
});

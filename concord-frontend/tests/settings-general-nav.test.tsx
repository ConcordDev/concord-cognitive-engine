/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsNav } from '@/app/settings/SettingsNav';
import fs from 'node:fs';
import path from 'node:path';

describe('Settings sections', () => {
  it('General settings shows the links to every Settings page, Local files included', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', 'app/lenses/settings/page.tsx'), 'utf8');
    expect(page).toMatch(/<SettingsNav active="general" \/>/);
    render(<SettingsNav active="general" />);
    expect(screen.getByRole('link', { name: 'Local files' })).toHaveAttribute('href', '/settings/local');
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
  });
});

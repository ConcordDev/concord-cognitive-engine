/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-healthcare-013, visible-label leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The aria-label leg was already cured at walk time. What remained:
// in the register-patient form every other field's placeholder names
// it visibly, but the DOB date input shows no placeholder and the Sex
// select shows only its current value — sighted users met two
// unlabelled fields. Both now carry a visible caption inside a real
// <label>. The gate asserts VISIBLE text (getByText), which an
// aria-label alone does not satisfy — on the pristine panel both
// captions are absent and this test fails.
//
// Run: ./node_modules/.bin/vitest run tests/healthcare-visible-labels-013.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async () => ({ data: { ok: true, result: { patients: [] }, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { PatientsPanel } from '@/components/healthcare/PatientsPanel';

describe('FIX-healthcare-013 — DOB + Sex carry visible labels', () => {
  it('the register form shows both captions, wrapped around their fields', async () => {
    render(<PatientsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /new/i }));

    const dobCaption = screen.getByText('Date of birth');
    const sexCaption = screen.getByText('Sex');
    expect(dobCaption).toBeVisible();
    expect(sexCaption).toBeVisible();
    // the caption's <label> wraps the field it names
    expect(dobCaption.closest('label')?.querySelector('input[type="date"]')).not.toBeNull();
    expect(sexCaption.closest('label')?.querySelector('select')).not.toBeNull();
  });
});

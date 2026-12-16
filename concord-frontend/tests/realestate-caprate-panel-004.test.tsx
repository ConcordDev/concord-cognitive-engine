/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-realestate-004 (panel legs) — in the Investing workbench
 * (RealEstateActionPanel): (1) a capRate refusal the macro returns as
 * ok:true + result.error was set straight into the result tile, which
 * rendered 'undefined% - NOI $undefined' and swallowed the server's
 * reason; the panel now surfaces result.error as feedback and keeps
 * the tile for real values. (2) No Cash flow control or output
 * existed in the view although the cashFlow macro is live server-side;
 * the workbench now carries a Cash flow action wired to that macro
 * (monthly figures derived from the form's annual ones) and a tile
 * rendering its monthly/annual result. On pristine main neither the
 * error handling nor the action exists and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/realestate/RealEstateActionPanel.tsx'),
  'utf8',
);

describe('FIX-realestate-004 panel legs — reasons surface and cash flow exists', () => {
  it('actCap treats a result.error as feedback, not as a tile value', () => {
    expect(src).toContain('interface CapResult { capRatePct?: number; band?: string; noi?: number; error?: string }');
    expect(src).toContain('if (r.ok && r.result && !r.result.error)');
    expect(src).toContain('err(r.result?.error ?? r.error ?? \'cap failed\')');
  });

  it('a Cash flow action is wired to the cashFlow macro with monthly figures derived from the annual form', () => {
    expect(src).toContain("label: 'Cash flow'");
    expect(src).toContain("callMacro<CashFlowResult>('cashFlow', { monthlyRent: parseFloat(rentAnnual) / 12, expenses: parseFloat(expensesAnnual) / 12");
  });

  it('the cash-flow result renders as a tile', () => {
    expect(src).toContain('label="Cash flow"');
    expect(src).toContain('cashResult.monthly?.cashFlow');
    expect(src).toContain('cashResult.annual?.cashFlow');
  });
});

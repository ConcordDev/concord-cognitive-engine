'use client';

/** The tools that keep records around the book: people, payroll, stock, budgets and files. */

import { useEffect, useState } from 'react';
import { BooksShell, BooksNav } from './BooksShell';
import { AccountingAskBar } from './AccountingAskBar';
import { CategoryRulesPanel } from './CategoryRulesPanel';
import { listenToTools } from './tool-run';
import { CustomersPanel } from './CustomersPanel';
import { VendorsPanel } from './VendorsPanel';
import { ExpensesPanel } from './ExpensesPanel';
import { EstimatesPanel } from './EstimatesPanel';
import { RecurringInvoicesPanel } from './RecurringInvoicesPanel';
import { CashFlowStatement } from './CashFlowStatement';
import { RunwayForecast } from './RunwayForecast';
import { APAgingPanel } from './APAgingPanel';
import { Form1099Panel } from './Form1099Panel';
import { AcPayrollPanel } from './AcPayrollPanel';
import { AcBudgetsPanel } from './AcBudgetsPanel';
import { AcInventoryPanel } from './AcInventoryPanel';
import { AcSalesTaxPanel } from './AcSalesTaxPanel';
import { AcPurchaseOrdersPanel } from './AcPurchaseOrdersPanel';
import { AcRatiosPanel } from './AcRatiosPanel';
import { AdvancedAccountingPanel } from './AdvancedAccountingPanel';

/** These have a page of their own in the Day Book, on the same entries. The bench of
 *  checks only took pasted data; Reports now runs the same sums on the real book. */
const OWN_PAGE: BooksNav[] = ['actions', 'dashboard', 'banking', 'invoices', 'bills', 'pl', 'balance', 'aging-ar', 'ledger', 'coa'];

export interface BooksSectionProps {
  /** Something in the book changed, so the figures around this need reading again. */
  onChanged?: () => void;
}

export function BooksSection({ onChanged }: BooksSectionProps = {}) {
  const [nav, setNav] = useState<BooksNav>('customers');
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => listenToTools((n) => {
    if (n.error) setRefused(n.error);
    else { setRefused(null); onChanged?.(); }
  }), [onChanged]);

  return (
    <BooksShell
      hide={OWN_PAGE}
      activeNav={nav}
      onNavChange={(next) => { setRefused(null); setNav(next); }}
      askBar={<AccountingAskBar />}
    >
      {refused && <p role="alert" className="mb-3 rounded border border-rose-400/40 px-3 py-2 text-sm text-rose-300">{refused}</p>}
      {nav === 'rules'     && <CategoryRulesPanel />}
      {nav === 'estimates' && <EstimatesPanel />}
      {nav === 'recurring' && <RecurringInvoicesPanel />}
      {nav === 'customers' && <CustomersPanel />}
      {nav === 'expenses'  && <ExpensesPanel />}
      {nav === 'vendors'   && <VendorsPanel />}
      {nav === 'cashflow'  && <CashFlowStatement />}
      {nav === 'runway'    && <RunwayForecast />}
      {nav === 'aging-ap'  && <APAgingPanel />}
      {nav === 'ten99'     && <Form1099Panel />}
      {nav === 'payroll'   && <AcPayrollPanel />}
      {nav === 'budgets'   && <AcBudgetsPanel />}
      {nav === 'inventory' && <AcInventoryPanel />}
      {nav === 'salestax'  && <AcSalesTaxPanel />}
      {nav === 'purchaseorders' && <AcPurchaseOrdersPanel />}
      {nav === 'ratios'    && <AcRatiosPanel />}
      {nav === 'advanced'  && <AdvancedAccountingPanel />}
    </BooksShell>
  );
}

export default BooksSection;

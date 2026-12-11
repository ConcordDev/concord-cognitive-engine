'use client';

/**
 * ContractsRoom — the contract lifecycle, playbooks, obligations,
 * repository search, generic document signing, documents & templates,
 * and contract review.
 *
 * The contract file itself is LawContracts: clauses, redline, versions,
 * approvals and the certified E-Sign tab (law.contract-request-signature /
 * contract-esign / contract-verify — the single source of truth for
 * contract signing). The old main Sign button that called uncertified
 * law.contract-sign is retired; signing happens only in the E-Sign tab.
 *
 * Review is by input shape, not one panel: ComplianceScreener
 * (law.check-compliance screens contract text) and FrameworkCoverage
 * (law.analyze per-framework coverage/risk) sit with contract review;
 * ContractAnalyzer stays paste-and-analyze (ephemeral — its risk flags
 * are not bound to a stored contract record in this pass).
 *
 * ESignaturePanel is generic document signing (legal.esign-envelope-*),
 * a separate surface with its own panel — never a second Sign button on
 * a contract.
 */
import { useCallback, useRef, useState } from 'react';
import { LawContracts, type LawContractsHandle } from '@/components/law/LawContracts';
import { ContractPlaybooks } from '@/components/law/ContractPlaybooks';
import { ObligationTracker } from '@/components/law/ObligationTracker';
import { ContractRepositorySearch } from '@/components/law/ContractRepositorySearch';
import { ESignaturePanel } from '@/components/legal/ESignaturePanel';
import { DocumentsPanel } from '@/components/legal/DocumentsPanel';
import ContractAnalyzer from '@/components/legal/ContractAnalyzer';
import { ComplianceScreener } from '@/components/law/ComplianceScreener';
import { FrameworkCoverage } from '@/components/law/FrameworkCoverage';
import { showToast } from '@/components/common/Toasts';

function RoomSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="ch-label">{title}</h2>
      {children}
    </section>
  );
}

export function ContractsRoom() {
  const [contractList, setContractList] = useState<{ id: string; title: string }[]>([]);
  const contractsRef = useRef<LawContractsHandle>(null);

  const onContractsChange = useCallback((c: { id: string; title: string }[]) => setContractList(c), []);

  return (
    <div className="space-y-5">
      <RoomSection title="Contract lifecycle">
        <LawContracts ref={contractsRef} onContractsChange={onContractsChange} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ContractPlaybooks
            onApplied={(id) => {
              void contractsRef.current?.refresh();
              if (id) void contractsRef.current?.open(id);
              showToast('success', 'Contract created from playbook');
            }}
          />
          <ObligationTracker contracts={contractList} />
        </div>
        <ContractRepositorySearch onOpen={(id) => { void contractsRef.current?.open(id); }} />
      </RoomSection>

      <RoomSection title="Review — contract text">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ComplianceScreener />
          <FrameworkCoverage />
        </div>
        <ContractAnalyzer />
      </RoomSection>

      <RoomSection title="Documents & templates">
        <DocumentsPanel defaultTab="documents" />
      </RoomSection>

      <RoomSection title="Generic document signing">
        <p className="text-[11px] text-[var(--ch-foolscap-text)]">
          Envelopes sign generic documents, not contracts. Contract signing lives only in the contract file&apos;s E-Sign tab.
        </p>
        <ESignaturePanel />
      </RoomSection>
    </div>
  );
}

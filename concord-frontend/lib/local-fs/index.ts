// Concord Local Tier 1 core — browser folder grant (File System Access).
//
// Lane boundary: this is the typed core only. UI (grant flow, approval
// cards, activity drawer) and chat/tool wiring live in other lanes and
// consume this surface:
//
//   const picked = await pickDirectory(mode === "read+write" ? "readwrite" : "read");
//   if (!picked.ok) { /* show picked.error honestly; offer uploads */ }
//   const ws = createWorkspace({ root: picked.root, mode }); // default read+propose
//   await ws.list(); await ws.read("src/app.ts"); await ws.search("TODO");
//   const { proposal } = await ws.propose("src/app.ts", newText); // show proposal.diff
//   // ONLY from the user's Approve click:
//   const { approval } = ws.approve(proposal.id, { actor: "user", approvedBy: userId });
//   await ws.apply(proposal.id, approval);
//   ws.activity(); // receipt list, no content
//   ws.revoke();
//
// Safety contract (DESIGN.md §5, Tier-1 subset): never-list at every mode,
// path containment, binary/size guards with honest refusals (no silent
// partial reads), diff-before-write, approvals bound to the exact diff +
// single-use + expiring, conflict stop if the file changed under a
// proposal, pre-write snapshot with rollback through the same gate,
// verify-after-write re-read, activity log of every op incl. refusals.
// No exec, no delete/move, no network — those are Tier 2 / later.

export {
  createMockFs,
  ensurePermission,
  isLocalDirHandle,
  pickDirectory,
  type LocalDirHandle,
  type LocalFileBlob,
  type LocalFileHandle,
  type LocalHandle,
  type LocalWritable,
  type MockFs,
  type MockTree,
  type PickResult,
} from "./handles";
export { checkPath, isSafeEntryName, neverListedWhy, SKIP_DIRS, type PathCheck } from "./paths";
export { diffText, fingerprint, type DiffResult } from "./diff";
export {
  createWorkspace,
  DEFAULT_LIMITS,
  LocalWorkspace,
  type ActivityEntry,
  type ActivityOp,
  type Approval,
  type GrantMode,
  type ListEntry,
  type LocalLimits,
  type Proposal,
  type RefusalCode,
  type Result,
  type SearchMatch,
  type Snapshot,
  type WorkspaceOptions,
} from "./workspace";
export {
  canonicalJson,
  latestReceipt,
  receiptFromActivity,
  sha256Hex,
  TIER1_RECEIPT_CANON,
  TIER1_RECEIPT_SCHEMA,
  TIER1_UNSIGNED_REASON,
  type ReceiptWorkspace,
  type Tier1Receipt,
  type Tier1ReceiptSignature,
} from "./receipts";
export { checkZipPath, crc32, createStoredZip, type ZipEntryInput } from "./zip";
export {
  candidatesFromDataTransfer,
  candidatesFromFiles,
  DEFAULT_IMPORT_LIMITS,
  deleteImportedFromOpfs,
  getOpfsRoot,
  importCandidates,
  ImportedWorkspace,
  importRootName,
  loadImportedFromOpfs,
  opfsAvailable,
  persistImportedToOpfs,
  type ChangedFile,
  type ImportCandidate,
  type ImportLimits,
  type ImportReport,
  type ImportSkipReason,
} from "./imported";
export {
  createIndexedDbGrantStore,
  createMemoryGrantStore,
  grantStoreAvailable,
  permissionModeFor,
  probePermission,
  reconnectGrant,
  restoreStoredGrants,
  validateStoredGrant,
  type GrantStoreBackend,
  type PermissionState,
  type RestoreReport,
  type StoredGrantRecord,
} from "./handle-store";
export {
  attachTier1Relay,
  createProposalQueue,
  createTier1Executor,
  normalizeTier1Input,
  tier1ProposalQueue,
  TIER1_EVENTS,
  type ProposalQueue,
  type QueuedProposal,
  type RelayWorkspace,
  type Tier1Executor,
  type Tier1Op,
  type Tier1Result,
  type Tier1SocketLike,
  type Tier1ToolInput,
} from "./relay";

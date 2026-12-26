'use client';

 

import { TimelineView, ChartKit } from '@/components/viz';
import { useEstate } from './EstateContext';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

export function WillsPanel() {
  const {
    status,
    setStatus,
    overview,
    setOverview,
    beneficiaries,
    setBeneficiaries,
    remainderPct,
    setRemainderPct,
    wills,
    setWills,
    activeWill,
    setActiveWill,
    assets,
    setAssets,
    assetByCat,
    setAssetByCat,
    executors,
    setExecutors,
    locks,
    setLocks,
    escrowedCc,
    setEscrowedCc,
    timeline,
    setTimeline,
    pendingTransfers,
    setPendingTransfers,
    notices,
    setNotices,
    listings,
    setListings,
    loading,
    setLoading,
    loadError,
    setLoadError,
    bName,
    setBName,
    bRel,
    setBRel,
    bShare,
    setBShare,
    bContingentOn,
    setBContingentOn,
    bHeir,
    setBHeir,
    notifyDraft,
    setNotifyDraft,
    notifyBusy,
    setNotifyBusy,
    wTitle,
    setWTitle,
    wBody,
    setWBody,
    wKind,
    setWKind,
    aLabel,
    setALabel,
    aCat,
    setACat,
    aValue,
    setAValue,
    aLoc,
    setALoc,
    aNotes,
    setANotes,
    eName,
    setEName,
    eRole,
    setERole,
    olNpc,
    setOlNpc,
    olPrice,
    setOlPrice,
    olBusy,
    setOlBusy,
    intestacyStates,
    setIntestacyStates,
    intestacySelected,
    setIntestacySelected,
    intestacyResult,
    setIntestacyResult,
    intestacyBusy,
    setIntestacyBusy,
    loadAll,
    loadAllRef,
    inp,
    btn,
    authorWill,
    viewWill,
    restoreWill,
    deleteWill,
  } = useEstate();

  return (
              <div className="space-y-4">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <h3 className="mb-2 text-xs font-semibold text-zinc-300">Write a new draft</h3>
                  <p className="mb-2 text-[11px] leading-relaxed text-zinc-400" data-testid="will-validity-note">
                    {wKind === 'power_of_attorney'
                      ? 'This is a draft, not a signed power of attorney. To be used, a power of attorney usually has to be signed in front of a notary, and some states also need witnesses.'
                      : 'This is a draft, not a legal will. In most US states a will counts only once you sign it in front of two witnesses who sign too; some states accept a notary or a handwritten will instead. Print it and sign it the way your state requires, and have a lawyer check it.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input className={inp} placeholder="Title" value={wTitle} onChange={(e) => setWTitle(e.target.value)} />
                    <select className={inp} value={wKind} onChange={(e) => setWKind(e.target.value)}>
                      <option value="will">Will</option>
                      <option value="living_directive">Living directive</option>
                      <option value="power_of_attorney">Power of attorney</option>
                    </select>
                  </div>
                  <textarea
                    className={`${inp} mt-2 h-28 w-full`} placeholder="Directive text…"
                    value={wBody} onChange={(e) => setWBody(e.target.value)}
                  />
                  <button type="button" className={`${btn} mt-2`} onClick={authorWill}>Save as current draft</button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-zinc-300">Version history</h3>
                    {wills.length === 0 ? (
                      <div className="rounded-xl border border-zinc-800 py-8 text-center italic text-zinc-400">No drafts yet.</div>
                    ) : (
                      <ul className="space-y-1.5">
                        {[...wills].reverse().map((w) => (
                          <li key={w.version} className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-2.5">
                            <div className="flex items-center justify-between">
                              <button type="button" className="text-left text-xs font-semibold text-zinc-100 hover:text-amber-300" onClick={() => viewWill(w.version)}>
                                v{w.version} · {w.title}
                              </button>
                              <span className={`text-[10px] ${w.status === 'active' ? 'text-emerald-300' : 'text-zinc-400'}`}>{w.status === 'active' ? 'current draft' : w.status}</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-zinc-400">
                              {w.kind} · {new Date(w.authoredAt).toLocaleString()}
                              {w.restoredFrom ? ` · restored from v${w.restoredFrom}` : ''}
                            </div>
                            {w.status !== 'active' && (
                              <div className="mt-1 flex items-center gap-3">
                                <button type="button" className="text-[10px] text-amber-400 hover:text-amber-300" onClick={() => restoreWill(w.version)}>Restore this version</button>
                                <StickyDeleteConfirm
                                  armLabel="Delete"
                                  confirmLabel={`Delete v${w.version}?`}
                                  armAriaLabel={`Delete will version ${w.version}`}
                                  confirmAriaLabel={`Confirm delete will version ${w.version}`}
                                  onConfirm={() => void deleteWill(w.version)}
                                />
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-zinc-300">{activeWill ? `v${activeWill.version} — ${activeWill.title}` : 'Select a version'}</h3>
                    <div className="min-h-[120px] whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-300">
                      {activeWill ? (activeWill.body || activeWill.bodyPreview || '(no body)') : 'Click a version to read it.'}
                    </div>
                  </div>
                </div>
              </div>
  );
}

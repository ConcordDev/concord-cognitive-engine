# Wild Sweep archive table

Base main `312a5127274240763046f200ec09fc13622f5e1d` → stack head `c277a7f8fc1158201e4e28fe6d90e8fefb1b27d4`, 86 commits, cumulative 67 files +21,567/−123. Migrations 555–561 (main already has 562; recheck at landing).

| Feature | Migration | State | Base | Head | Commits | Files | Patch bytes | sha256 |
|---|---|---|---|---|---|---|---|---|
| F1 Overnight inventions | 555 | GENERATIONAL (F1-AUDIT-3, 3 passes) | `312a512727` | `9f03d86103` | 14 | 12 | 203,741 | `cbfec74d4ed63e6be3439438ffb7814c6ef766e1dd3c86e075c5dda6b2f214f4` |
| F2 Family tree of inventions | 556 | GENERATIONAL (F2-AUDIT-6, 6 passes) | `9f03d86103` | `40505402b0` | 14 | 9 | 283,808 | `3b9bc91b7e5c4585040c22135ea2edddec61b1129519164143cfa638d62e70b0` |
| F3 One idea, whole business | 557 | GENERATIONAL (F3-AUDIT-2, 2 passes) | `40505402b0` | `cdf8033e29` | 5 | 10 | 103,329 | `09b196f04682507298cc80c85c61c88f8ff05d932f88d870e67827e4c6b26074` |
| F4 Lab notebook | 558 | CAPPED by Ramaj 2026-12-26 00:24 ET after Pass 13 committed un-audited; NO generational verdict; residual = Claude final-security seam | `cdf8033e29` | `7180cdc146` | 17 | 10 | 142,094 | `575c037dafa43bba85bacc4edde2276511d4d0da3dc4ad4f571564f9233d2fb0` |
| F5 Town square | 559 | GENERATIONAL (F5-AUDIT-4, 4 passes) | `7180cdc146` | `de11fc95b3` | 11 | 13 | 173,323 | `16776c0b2aec8ba3a8251dddf6a2dc69afb317b6150f3c58e67ce24b147500c4` |
| F6 Real physics in Concordia web world | 560 | GENERATIONAL (F6-AUDIT-12, 12 passes); setting default OFF, Unity untouched | `de11fc95b3` | `bb943f2f26` | 16 | 14 | 242,521 | `ccfd3d9e1d2e5da8ebaafa9d66a505b5c54d1859576c6443e51b829026b5cd41` |
| F7 Shared computers (DRAFT ONLY, stays OFF) | 561 | GENERATIONAL for draft scope (F7-AUDIT-5, 5 passes); merge only if Claude AND Ramaj both say so | `bb943f2f26` | `c277a7f8fc` | 9 | 15 | 142,149 | `b55aa5d27fb2185a4da42d8873fd908846a1b4e2445e69d1bd9c782ca7d49d55` |

Pass patches (`patches/fN-passM.patch`, pass ≥2) are regenerated from current ancestry for review granularity; landing unit is the cumulative feature patch `patches/fN.patch`. Sequential apply of f1→f7 onto base main reproduced HEAD tree `4b3ac33b164e5714543ce813f5c6a091a18fdb7a` exactly (verified at package time via temp index).

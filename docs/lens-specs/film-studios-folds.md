# Film Studios (The Production Office): folded lenses

The Production Office has no product sheet yet. When it gets one, that sheet absorbs this page.

## Folded lenses

### creative (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Mood and reference boards: `board-create`, `board-list`, `board-get`, `board-rename`, `board-delete`, `board-duplicate`, `board-templates`, `board-from-template`, `card-add`, `card-update`, `card-move`, `card-raise`, `card-delete`, `connection-add`, `connection-delete`, `creative-dashboard` | Script room, a Lookbook wall beside the script (one per production) |
| Script breakdown with auto-detected cast and locations: `breakdown-create`, `breakdown-list`, `breakdown-get`, `breakdown-rescan`, `breakdown-tag`, `breakdown-untag`, `breakdown-delete` | Breakdown room; the auto-detect suggestions join film-studios' `breakdown-tag` (one breakdown) |
| Call sheets with row editing: `callsheet-create`, `callsheet-list`, `callsheet-get`, `callsheet-add-row`, `callsheet-update-row`, `callsheet-remove-row`, `callsheet-delete` | The board, call sheets (merged with film-studios' `call-sheet`) |
| Production calendar: `calendar-add`, `calendar-list`, `calendar-update`, `calendar-delete` | The board, next to the stripboard (one calendar with `production-calendar`) |
| Asset review with comments: `review-asset-create`, `review-asset-list`, `review-asset-delete`, `review-comment-add`, `review-comment-list`, `review-comment-resolve`, `review-comment-delete` | Screening room, versions and notes (stills and audio join cuts as things to review) |
| Client proof links: `prooflink-create`, `prooflink-list`, `prooflink-toggle`, `prooflink-delete`, `prooflink-inbox`, `prooflink-public-get`, `prooflink-public-comment` | Screening room, "Client proof links" with its comment inbox; the client opens a public page signed out |
| Deliverables with versions and approval: `deliverable-create`, `deliverable-list`, `deliverable-get`, `deliverable-add-version`, `deliverable-set-current`, `deliverable-submit`, `deliverable-decide`, `deliverable-delete` | Release room, Deliverables |
| Delivery checklist: `distributionChecklist` | Release room, Deliverables |
| Asset readiness: `assetOrganize` | Cutting room, media list (readiness beside `media-register`) |
| Library uploads (images, video, audio) | Cutting room, media (uploads register as production media) |

Dropped: `shotListGenerate` and `budgetTrack` (pasted-JSON calculators; Shots and Budget & crew already count shots and costs from real records with `shot-list` and `cost-report`); `project_summary`, `revision_summary` (generic summarizers over any object); `packageStatus` (checks for a minted package DTU; the platform Keep menu covers it); the Community tab (a Reddit design feed). `generate` stays registered for Writing and the app maker; it was never this lens's own screen. The Creative DTU list goes to DTUs (The Binder).

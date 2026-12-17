# Government · folded lenses

Government has no product sheet yet. When one is written, it absorbs this file whole.

## Folded lenses

### urban-planning (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Zoning, walkability, density and traffic-impact checks (`zoningAnalysis`, `walkabilityScore`, `densityCalc`, `trafficImpact`) | New Planning group, Zoning & site |
| Parcels, 3D massing envelope and shadow study on the city map (`parcel-add`, `parcel-list`, `parcel-update`, `parcel-remove`, `massingEnvelope`, `shadowStudy`) | Planning, Parcels & massing |
| Development scenarios and side-by-side comparison (`scenario-create`, `scenario-list`, `scenario-update`, `scenario-remove`, `scenario-compare`) | Planning, Scenarios |
| Transit stops and walk-shed coverage (`stop-add`, `stop-list`, `stop-remove`, `transitCoverage`) | Planning, Transit |
| Public comment with stance tally (`comment-add`, `comment-list`, `comment-remove`, `comment-resolve`) | Planning, Public comment; a comment period links to its hearing in Congress, Meetings |
| Impact dashboard and shareable plan export (`impactDashboard`, `exportPlan`) | Planning, Impacts & export |
| Census ACS county data and HUD income limits (`census-acs-county`, `hud-income-limits`) | Planning, County data, also listed in Oversight, Open data |
| Development projects with a permit-status lifecycle and audit trail (`project-add`, `project-list`, `project-update`, `project-status-update`, `project-remove`) | 311 / Permits, Permit desk: a project becomes a permit tied to its parcel, so there is one permit record, not two |
| Dashboard counts (parcels, scenarios, units, comments, projects) | Oversight, Caseload strip |

Dropped: nothing.

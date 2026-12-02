// AUTO-DRAFTED from the 2026-10-26 lens sweep validation findings, then
// hand-reviewed (enums extracted from each handler; checked against the
// values concord-frontend actually sends). Compact rule DSL — see
// lens-input-schemas.js compileRule(). Only fields the sweep flagged are
// constrained; everything stays optional unless "$empty" (refuse {}).
// Lens groups included: A,B,C

export const WAVE2 = {
  "accounting": {
    "estimates-create": { "expiresAt": "date" },
    "item-create": { "reorderPoint": "num>=0" },
    "recurring-invoices-create": { "cadence": ["weekly", "monthly", "quarterly", "annually"], "startAt": "date" },
    "tax-code-create": { "rate": "num>=0" },
  },
  "agriculture": {
    "cost-entry-add": { "category": ["seed", "fertilizer", "chemical", "fuel", "labor", "machinery", "land", "insurance", "drying", "other"] },
    "equipment-add": { "hoursEngine": "num>=0", "kind": ["tractor", "combine", "sprayer", "planter", "tillage", "harvester", "spreader", "drone"], "lat": "lat", "lng": "lng", "year": "num>=0" },
    "field-create": { "lat": "lat", "lng": "lng" },
    "planting-log": { "acresPlanted": "num>=0" },
    "prescriptions-create": { "flatRate": "num>=0", "kind": ["seed", "nitrogen", "phosphorus", "potassium", "herbicide", "fungicide", "insecticide"] },
    "scout-add": { "category": ["pest", "disease", "weed", "irrigation", "growth", "soil", "other"], "lat": "lat", "lng": "lng", "severity": ["low", "medium", "high"] },
    "trial-entry-add": { "maturityDays": "num>=0", "moisturePct": "num:0..100", "seedCostPerAcre": "num>=0", "testWeightLbs": "num>=0" },
    "work-orders-create": { "kind": ["planting", "spraying", "tillage", "harvest", "scouting", "irrigation", "fertilize"] },
    "zones-create": { "areaAcres": "num>=0", "organicMatterPct": "num:0..100", "productivityClass": ["high", "medium", "low"] },
  },
  "alliance": {
    "alliance-create": { "type": ["research", "security", "development", "governance"] },
  },
  "analytics": {
    "alert-save": { "threshold": "num>=0", "window": "num>=0" },
  },
  "animation": {
    "anim-create": { "$empty": true, "height": "num>=0", "width": "num>=0" },
    "audio-track-add": { "startSec": "num>=0" },
    "brush-save": { "tool": ["pencil", "ink", "marker", "airbrush", "eraser"] },
    "export-record": { "durationSec": "num>=0" },
  },
  "anon": {
    "create": { "$empty": true },
  },
  "app-maker": {
    "projectCreate": { "$empty": true },
    "questGraphCreate": { "$empty": true },
  },
  "art": {
    "artwork-create": { "height": "num>=0", "width": "num>=0" },
  },
  "artistry": {
    "collectionCreate": { "$empty": true },
    "jobPost": { "budgetMax": "num>=0" },
    "projectCreate": { "$empty": true },
  },
  "astronomy": {
    "equipment-add": { "aperture": "num>=0", "focalLength": "num>=0", "kind": ["~i", "telescope", "eyepiece", "camera", "binoculars", "mount", "filter", "other"] },
    "event-add": { "date": "date", "kind": ["~i", "eclipse", "meteor_shower", "conjunction", "opposition", "transit", "comet", "other"] },
    "observation-log": { "date": "date", "rating": "num>=0" },
    "session-create": { "$empty": true, "bortle": "num:1..9" },
    "target-add": { "magnitude": "num", "type": ["~i", "planet", "moon", "star", "double_star", "galaxy", "nebula", "cluster", "comet", "asteroid", "other"] },
    "wishlist-add": { "priority": ["~i", "high", "medium", "low"], "type": ["~i", "planet", "moon", "star", "double_star", "galaxy", "nebula", "cluster", "comet", "asteroid", "other"] },
  },
  "atlas": {
    "places-save": { "category": ["~i", "restaurant", "cafe", "bar", "hotel", "attraction", "park", "shop", "museum", "transit", "home", "work", "other"], "lat": "lat", "lng": "lng", "rating": "num>=0" },
    "trips-create": { "endDate": "date", "startDate": "date" },
  },
  "attention": {
    "create_thread": { "$empty": true },
    "pomodoroStart": { "$empty": true },
  },
  "audit": {
    "findingAdd": { "dueDate": "date", "severity": ["critical", "high", "medium", "low"] },
    "policyAdd": { "effectiveDate": "date", "reviewCycleDays": "num>=0" },
    "vendorAdd": { "criticality": ["low", "medium", "high"], "lastReviewDate": "date" },
  },
  "automotive": {
    "shops-create": { "laborRate": "num>=0", "lat": "lat", "lon": "lng", "rating": "num>=0" },
    "vehicles-create": { "fuelUnit": ["gal", "L"], "odometerUnit": ["mi", "km"], "year": "num>=0" },
  },
  "billing": {
    "invoice-create": { "$empty": true, "amount": "num>=0" },
    "plan-create": { "amount": "num>=0" },
    "subscription-create": { "quantity": "num>=0" },
  },
  "bio": {
    "notebook-create": { "status": ["draft", "in_progress", "complete"] },
    "sequence-save": { "kind": ["dna", "rna", "protein"] },
  },
  "board": {
    "card-create": { "dueDate": "date" },
  },
  "bridge": {
    "recordFlow": { "durationMs": "num>=0" },
  },
  "calendar": {
    "appointment-schedule-create": { "durationMin": "num>=0", "endHour": "num:0..24", "startHour": "num:0..24" },
    "events-create": { "end": "date" },
    "status-event-create": { "end": "date" },
    "tasks-create": { "dueAt": "date", "estimateMin": "num>=0", "priority": ["low", "medium", "high"] },
  },
  "carpentry": {
    "crewAdd": { "hourlyRate": "num>=0" },
    "scheduleAdd": { "date": "date", "status": ["scheduled", "dispatched", "done"] },
  },
  "chat": {
    "assistant-create": { "model": ["overview", "deep", "creative", "code", "research", "creti"] },
    "memory-add": { "category": ["preference", "fact", "context", "instruction"] },
    "scheduled-create": { "recurring": ["daily", "weekly", "monthly"] },
  },
  "chem": {
    "notebook-add": { "yieldPercent": "num:0..100" },
  },
  "classroom": {
    "assignment-create": { "dueAt": "date", "points": "num:0..1000" },
    "material-add": { "kind": ["link", "book", "dtu", "file", "note"] },
  },
  "collab": {
    "docCreate": { "$empty": true },
  },
  "command-center": {
    "createAlertRule": { "comparator": ["gt", "lt", "gte", "lte", "eq"], "severity": ["critical", "high", "medium", "low"], "threshold": "num>=0" },
    "openIncident": { "severity": ["critical", "high", "medium", "low"] },
  },
  "commonsense": {
    "factAdd": { "confidence": "num>=0" },
  },
  "construction": {
    "budget-add": { "actual": "num>=0", "budgetAmount": "num>=0", "committed": "num>=0" },
    "changeorder-create": { "amount": "num", "scheduleImpactDays": "num" },
    "punch-add": { "dueDate": "date", "priority": ["low", "normal", "high"] },
    "submittal-create": { "type": ["product_data", "shop_drawing", "sample", "mockup", "certificate"] },
  },
  "consulting": {
    "consultant-create": { "costRate": "num>=0", "weeklyCapacity": "num>=0" },
    "engagement-create": { "budgetHours": "num>=0", "rate": "num>=0" },
    "expense-create": { "date": "date" },
    "proposal-create": { "value": "num" },
    "time-log": { "date": "date" },
  },
  "cooking": {
    "pantry-add": { "qty": "num>=0" },
    "recipes-create": { "cookMin": "num>=0", "prepMin": "num>=0", "servings": "num>=0" },
    "shopping-list-add": { "qty": "num>=0" },
  },
  "council": {
    "action-create": { "dueDate": "date" },
    "agenda-add": { "durationMin": "num>=0" },
    "meeting-create": { "quorumThreshold": "num>=0", "scheduledAt": "date" },
    "proposal-create": { "votingDeadline": "date" },
  },
  "creative": {
    "calendar-add": { "kind": ["shoot_day", "milestone", "deliverable_due", "meeting", "review"], "endDate": "date" },
    "callsheet-create": { "dayNumber": "int>=1", "shootDate": "date" },
    "card-add": { "color": ["amber", "rose", "sky", "emerald", "violet", "zinc"], "type": ["note", "task", "link", "header", "image"] },
    "review-asset-create": { "durationSec": "num>=0", "kind": ["video", "image"] },
  },
  "creative-writing": {
    "project-create": { "deadline": "date", "targetWords": "num>=0" },
    "session-log": { "minutes": "num>=0" },
  },
  "creator": {
    "content-add": { "scheduledDate": "date" },
  },
  "crypto": {
    "holdings-add": { "acquiredAt": "date", "chain": ["~i", "ethereum", "solana", "bitcoin", "polygon", "base", "arbitrum", "optimism", "sui", "avalanche"] },
    "nfts-add": { "acquiredAt": "date", "chain": ["~i", "ethereum", "solana", "bitcoin", "polygon", "base", "arbitrum", "optimism", "sui", "avalanche"], "costBasisUsd": "num>=0", "floorPriceUsd": "num>=0" },
    "order-create": { "chain": ["~i", "ethereum", "solana", "bitcoin", "polygon", "base", "arbitrum", "optimism", "sui", "avalanche"] },
    "transactions-record": { "chain": ["~i", "ethereum", "solana", "bitcoin", "polygon", "base", "arbitrum", "optimism", "sui", "avalanche"] },
    "wallet-create": { "kind": ["hot", "hardware", "exchange", "watch"] },
  },
  "daily": {
    "entry-create": { "date": "date", "mood": "num:1..5" },
    "habit-create": { "frequency": ["daily", "weekdays", "weekends", "weekly"], "weeklyDay": "num:0..6" },
  },
  "debug": {
    "alert-create": { "threshold": "num>=0", "severity": ["critical", "warning", "info"] },
    "alert-update": { "threshold": "num>=0", "severity": ["critical", "warning", "info"] },
    "issue-ingest": { "level": ["error", "warning", "fatal", "info"] },
  },
  "defense": {
    "comms-post": { "classification": ["unclassified", "confidential", "secret", "top_secret"], "precedence": ["routine", "priority", "immediate", "flash"] },
    "mission-task-add": { "durationHours": "num>=0", "phase": ["shaping", "decisive", "sustainment", "transition"], "startOffset": "num" },
    "threat-add": { "lat": "lat", "lon": "lng", "severity": ["low", "medium", "high", "critical"] },
  },
  "desert": {
    "kitSave": { "$empty": true, "days": "num>=0", "teamSize": "num>=0" },
    "sightingSave": { "confidence": ["certain", "probable", "possible"], "count": "num>=0", "lat": "lat", "lng": "lng", "observedAt": "date" },
    "trackedAdd": { "lat": "lat", "lng": "lng" },
  },
  "diy": {
    "bom-add": { "quantity": "num>=0", "unitPrice": "num>=0" },
    "project-create": { "difficulty": ["~i", "beginner", "intermediate", "advanced", "expert"], "estimatedHours": "num>=0" },
    "step-add": { "estimatedMinutes": "num>=0" },
  },
  "docs": {
    "block-add": { "type": ["paragraph", "heading1", "heading2", "heading3", "bulleted_list", "numbered_list", "todo", "code", "quote", "callout", "divider", "toggle", "table", "embed"] },
    "db-create": { "$empty": true },
  },
  "eco": {
    "biodiversity-log": { "lat": "lat", "lng": "lng", "observedAt": "date" },
    "footprint-record": { "netKgCO2e": "num" },
    "locations-save": { "lat": "lat", "lng": "lng" },
  },
  "education": {
    "cohorts-create": { "capacity": "num>=0" },
    "courses-create": { "durationHours": "num>=0", "kind": ["course", "specialization", "certificate", "guided_project"], "level": ["beginner", "intermediate", "advanced"], "rating": "num>=0" },
    "courses-update": { "durationHours": "num>=0" },
  },
  "electrical": {
    "diagramCreate": { "$empty": true },
    "estimateCreate": { "$empty": true, "taxRate": "num>=0" },
    "panelCreate": { "$empty": true, "mainBreaker": "num>=0", "spaces": "num>=0", "voltage": "num>=0" },
  },
  "emergency-services": {
    "unit-add": { "kind": ["ambulance", "fire_engine", "ladder", "patrol", "rescue", "command", "hazmat"] },
  },
  "energy": {
    "device-add": { "category": ["~i", "meter", "hvac", "appliance", "lighting", "electronics", "ev_charger", "water_heater", "kitchen", "laundry", "other"], "wattage": "num>=0" },
    "reading-log": { "date": "date" },
    "solar-log": { "$empty": true, "date": "date" },
  },
  "engineering": {
    "saveLoadCase": { "$empty": true },
  },
  "environment": {
    "projects-create": { "costUsd": "num>=0" },
    "suppliers-add": { "spendUsd": "num>=0" },
    "targets-create": { "baseCo2eTonnes": "num>=0" },
  },
  "events": {
    "agenda-item-add": { "durationMin": "num>=0" },
    "budget-line-add": { "actual": "num>=0", "budgeted": "num>=0" },
    "event-create": { "budget": "num>=0", "date": "date", "guestCount": "num>=0", "type": ["conference", "wedding", "concert", "festival", "corporate", "social"] },
    "table-add": { "capacity": "num>=0", "shape": ["round", "rectangle", "square"], "x": "num", "y": "num" },
    "task-add": { "dueDate": "date" },
    "tier-create": { "price": "num>=0", "quantity": "num>=0" },
    "vendor-add": { "cost": "num>=0" },
  },
  "experience": {
    "createHeatmapStudy": { "$empty": true },
  },
  "export": {
    "record-run": { "$empty": true, "byteLength": "num>=0" },
  },
  "fashion": {
    "calendar-log": { "date": "date" },
    "capsule-create": { "season": ["~i", "spring", "summer", "fall", "winter", "all"], "targetSize": "num>=0" },
    "outfit-create": { "season": ["~i", "spring", "summer", "fall", "winter", "all"] },
    "wishlist-add": { "category": ["~i", "top", "bottom", "dress", "outerwear", "shoes", "accessory", "bag", "activewear", "underwear"] },
  },
  "film-studios": {
    "budget-line-add": { "actual": "num>=0", "estimated": "num>=0" },
    "cast-add": { "dailyRate": "num>=0" },
    "clip-add": { "durationFrames": "num>=0", "durationSec": "num>=0" },
    "crew-add": { "rate": "num>=0" },
    "marker-add": { "frame": "num>=0" },
    "media-register": { "durationFrames": "num>=0", "fps": "num>=0" },
    "note-add": { "timecodeSec": "num>=0" },
    "scene-add": { "pageEighths": "num>=0" },
    "shoot-day-create": { "date": "date" },
    "task-create": { "dueDate": "date" },
    "version-create": { "runtimeSec": "num>=0" },
  },
  "fitness": {
    "beacon-start": { "type": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"] },
    "challenge-create": { "activityType": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"], "endDate": "date" },
    "club-create": { "sport": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"] },
    "gear-add": { "initialDistanceKm": "num>=0" },
    "goal-create": { "activityType": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"], "period": ["week", "month", "year"] },
    "hrv-log": { "date": "date", "restingHr": "num>=0" },
    "route-create": { "activityType": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"], "elevationGainM": "num>=0", "surface": ["~i", "road", "trail", "mixed", "track", "gravel"] },
    "segment-create": { "activityType": ["~i", "run", "ride", "swim", "walk", "hike", "row", "workout", "yoga", "ski", "elliptical"] },
  },
  "food": {
    "biz-create": { "lat": "lat", "lng": "lng", "priceTier": "num>=0" },
    "nutrition-log": { "calories": "num>=0" },
    "pantry-add": { "expirationDate": "date", "location": ["fridge", "freezer", "pantry", "counter"], "purchaseDate": "date", "qty": "num>=0" },
    "recipe-add": { "calories": "num>=0", "carbs": "num>=0", "fat": "num>=0", "protein": "num>=0", "servings": "num>=0", "slot": ["Breakfast", "Lunch", "Dinner", "Snack"] },
    "recipe-photo-add": { "stepNumber": "num>=0" },
    "reservation-create": { "dateTime": "date" },
    "waste-log-add": { "date": "date", "estimatedCostImpact": "num>=0", "qty": "num>=0", "reason": ["spoilage", "overproduction", "prep_waste", "customer_return", "other"] },
  },
  "forestry": {
    "activity-log": { "date": "date", "kind": ["planting", "thinning", "harvest", "prescribed_burn", "survey", "treatment"] },
    "carbon-credit-issue": { "pricePerTon": "num>=0" },
    "stand-add": { "acres": "num>=0", "ageYears": "num>=0", "lat": "lat", "lon": "lng", "species": ["douglas_fir", "ponderosa_pine", "loblolly_pine", "oak", "maple", "spruce", "mixed", "other"], "treesPerAcre": "num>=0" },
  },
  "forge": {
    "createProject": { "port": "num>=0" },
  },
  "fractal": {
    "recordRender": { "$empty": true, "dataUrlLength": "num>=0" },
  },
  "gallery": {
    "virtual-room-create": { "wallHeightM": "num>=0", "wallWidthM": "num>=0" },
  },
  "game": {
    "challengeCreate": { "days": "num>=0" },
    "rewardCreate": { "cost": "num>=0" },
    "taskCreate": { "difficulty": ["trivial", "easy", "medium", "hard"], "kind": ["habit", "daily", "todo"] },
  },
  "game-design": {
    "entity-add": { "damage": "num>=0", "health": "num>=0", "speed": "num>=0" },
    "loop-step-add": { "delta": "num" },
    "narrative-node-create": { "x": "num", "y": "num" },
    "playtest-record": { "collected": "num>=0" },
  },
  "geology": {
    "collection-add": { "kind": ["mineral", "rock", "fossil", "gem"] },
    "fieldtrip-create": { "date": "date" },
    "measurement-record": { "planeKind": ["bedding", "foliation", "joint", "fault", "cleavage", "vein", "contact", "other"], "lat": "lat", "lon": "lng", "strike": "num>=0" },
    "observation-log": { "collectedAt": "date", "kind": ["rock", "mineral", "fossil", "outcrop", "structure", "other"], "lat": "lat", "lon": "lng" },
  },
  "grounding": {
    "recordCheck": { "confidence": "num>=0" },
    "register_sensor": { "$empty": true },
  },
  "healthcare": {
    "medications-add": { "refillRemaining": "num>=0" },
    "patients-create": { "dob": "date", "sex": ["M", "F", "X", "U"] },
  },
  "history": {
    "event-add": { "year": "num" },
  },
  "home-improvement": {
    "expense-log": { "amount": "num>=0" },
    "inventory-add": { "purchaseDate": "date", "purchasePrice": "num>=0", "room": ["kitchen", "bathroom", "bedroom", "living_room", "basement", "garage", "exterior", "whole_house", "other"] },
    "phase-add": { "durationDays": "num>=0", "startDate": "date" },
    "pro-quote-add": { "amount": "num>=0", "status": ["pending", "accepted", "declined"] },
    "pro-review-add": { "rating": "num>=0" },
    "project-add": { "budget": "num>=0", "room": ["kitchen", "bathroom", "bedroom", "living_room", "basement", "garage", "exterior", "whole_house", "other"] },
    "shopping-add": { "price": "num>=0", "qty": "num>=0" },
  },
  "household": {
    "calendar-event-create": { "date": "date", "endDate": "date", "recurrence": ["none", "daily", "weekly", "biweekly", "monthly", "yearly"], "reminderMinutes": "num>=0" },
    "notification-create": { "kind": ["task", "event", "bill", "general"] },
    "task-create": { "effort": ["light", "medium", "heavy"], "intervalDays": "num>=0" },
    "task-template-create": { "effort": ["light", "medium", "heavy"], "frequency": ["daily", "weekly", "biweekly", "monthly", "quarterly", "yearly"] },
  },
  "hr": {
    "benefit-plan-add": { "category": ["~i", "medical", "dental", "vision", "retirement", "life", "disability"], "employerContribution": "num>=0" },
    "compliance-doc-add": { "dueDate": "date" },
    "course-add": { "durationHours": "num>=0" },
    "employee-add": { "employmentType": ["~i", "full_time", "part_time", "contract", "intern"], "hireDate": "date" },
    "job-post": { "employmentType": ["~i", "full_time", "part_time", "contract", "intern"] },
  },
  "hvac": {
    "appointment-create": { "date": "date", "durationHrs": "num>=0", "priority": ["low", "normal", "high", "emergency"] },
    "asset-add": { "installYear": "num>=0", "seer": "num>=0", "tonnage": "num>=0" },
  },
  "inference": {
    "add_rule": { "$empty": true },
  },
  "insurance": {
    "beneficiary-add": { "sharePct": "num:0..100" },
    "carrier-add": { "baseCommissionPct": "num>=0", "claimsServiceScore": "num>=0", "rateIndex": "num>=0" },
    "client-add": { "dob": "date" },
    "policy-add": { "effectiveDate": "date", "renewalDate": "date" },
    "reminder-create": { "dueDate": "date" },
  },
  "invariant": {
    "recordSnapshot": { "$empty": true },
    "registerMonitor": { "severity": ["critical", "high", "medium", "low"] },
  },
  "lab": {
    "inventory-add": { "lowThreshold": "num>=0", "quantity": "num>=0" },
  },
  "landscaping": {
    "bed-add": { "sizeSqft": "num>=0", "soilType": ["loam", "clay", "sandy", "silt", "chalk", "peat"], "sunExposure": ["full", "partial", "shade"] },
    "care-log": { "date": "date" },
    "cert-add": { "expiryDate": "date", "issueDate": "date" },
    "diary-add": { "date": "date", "health": ["thriving", "healthy", "stressed", "declining", "lost"], "heightCm": "num>=0" },
    "layout-create": { "plotHeightFt": "num>=0", "plotWidthFt": "num>=0" },
    "planting-add": { "plantedDate": "date" },
  },
  "law": {
    "contract-create": { "effectiveDate": "date", "expiryDate": "date", "type": ["nda", "services", "employment", "license", "lease", "sale", "partnership", "other"], "value": "num" },
    "draft": { "$empty": true },
    "obligation-add": { "amount": "num>=0" },
    "search-alert-add": { "alertType": ["case_law", "docket"], "dateAfter": "date", "dateBefore": "date" },
  },
  "law-enforcement": {
    "bookingCreate": { "dob": "date" },
    "warrantIssue": { "validDays": "num>=0" },
  },
  "legacy": {
    "recordDebtSnapshot": { "avgMaintainability": "num>=0" },
  },
  "legal": {
    "calendar-create": { "date": "date", "kind": ["deadline", "hearing", "meeting", "filing", "other"] },
    "case-add": { "filedAt": "date", "matterType": ["civil", "criminal", "family", "probate", "corporate", "admin"] },
    "contacts-create": { "kind": ["client", "opposing_party", "opposing_counsel", "witness", "court", "expert", "other"] },
    "matters-create": { "billingType": ["hourly", "flat", "contingency", "pro_bono"], "flatFee": "num>=0" },
    "trust-account-create": { "$empty": true },
  },
  "logistics": {
    "docks-create": { "kind": ["loading", "unloading", "cross_dock"] },
    "fleet-vehicles-add": { "capacityLbs": "num>=0", "kind": ["box_truck", "tractor", "trailer", "van", "pickup"], "lat": "lat", "lng": "lng", "mileage": "num>=0", "year": "num>=0" },
    "geofence-create": { "kind": ["origin", "destination", "stop", "hub", "checkpoint"], "lat": "lat", "lng": "lng" },
    "loads-post": { "deliveryDate": "date" },
    "shipments-create": { "mode": ["parcel", "ltl", "ftl", "ocean", "air", "intermodal", "drayage"], "weightLbs": "num>=0" },
  },
  "manufacturing": {
    "logDowntime": { "$empty": true, "durationMinutes": "num>=0" },
    "ncr-create": { "quantityAffected": "num>=0" },
    "schedule-job-add": { "dueDate": "date" },
  },
  "market": {
    "competitor-add": { "marketSharePct": "num:0..100", "threatLevel": ["low", "medium", "high"] },
  },
  "marketing": {
    "content-add": { "channel": ["~i", "email", "social", "search", "display", "content", "affiliate", "video", "events", "direct"], "scheduledDate": "date" },
    "lead-add": { "value": "num>=0" },
    "segment-create": { "size": "num>=0" },
  },
  "marketplace": {
    "issue_license": { "$empty": true, "expiresAt": "date" },
    "listings-create": { "kind": ["digital_download", "physical_good", "service", "subscription", "music_track", "music_album", "merch_apparel", "merch_print", "merch_vinyl", "merch_other"], "shippingCostUsd": "num>=0", "stockQty": "num>=0" },
    "messages-thread-open": { "$empty": true },
    "shipping-profiles-save": { "processingDaysMax": "num>=0", "processingDaysMin": "num>=0" },
  },
  "masonry": {
    "cert-add": { "expiryDate": "date", "issueDate": "date" },
    "change-order-create": { "laborHours": "num>=0" },
    "invoice-create": { "dueDate": "date", "progressPct": "num:0..100" },
    "photo-add": { "phase": ["before", "during", "after"], "takenAt": "date" },
    "pricebook-save": { "unitCost": "num>=0" },
    "schedule-add": { "durationDays": "num>=0", "forecastLowF": "num", "precipChancePct": "num:0..100", "startDate": "date", "status": ["scheduled", "in_progress", "done"] },
  },
  "mental-health": {
    "course-create": { "totalSessions": "num>=0" },
    "session-log": { "$empty": true, "date": "date", "durationMin": "num>=0" },
    "sleep-log": { "date": "date" },
  },
  "mentorship": {
    "goal-create": { "progress": "num>=0" },
    "mentor-register": { "capacity": "num>=0" },
    "review-add": { "rating": "num>=0" },
  },
  "meta": {
    "serviceRegister": { "status": ["green", "yellow", "red"], "tier": "num>=0" },
  },
  "metacognition": {
    "journalLog": { "confidence": "num>=0", "initialAnchor": "num", "investedCost": "num>=0" },
  },
  "metalearning": {
    "goalCreate": { "currentValue": "num>=0" },
    "journalAdd": { "effectiveness": "num>=0" },
  },
  "mining": {
    "drillhole-add": { "azimuth": "num:0..360", "collarX": "num", "collarY": "num", "collarZ": "num", "dip": "num:-90..90", "totalDepth": "num>=0" },
    "equipment-add": { "engineHours": "num>=0", "fuelLitres": "num>=0", "kind": ["haul_truck", "excavator", "loader", "drill_rig", "dozer", "grader", "water_cart", "other"], "nextServiceHours": "num>=0", "scheduledHours": "num>=0", "status": ["~i", "operating", "standby", "maintenance", "breakdown"] },
    "incident-log": { "date": "date", "severity": ["near_miss", "minor", "serious", "fatal"] },
    "site-add": { "kind": ["surface", "underground", "placer", "quarry", "other"], "productionTonnes": "num>=0" },
  },
  "ml": {
    "dataset-register": { "features": "num>=0" },
    "experiment-start": { "batchSize": "num>=0", "epochs": "num>=0", "learningRate": "num>=0" },
  },
  "music": {
    "device-register": { "$empty": true, "kind": ["phone", "desktop", "tablet", "speaker", "tv", "web"] },
    "jam-create": { "$empty": true },
    "track-add": { "durationSec": "num>=0" },
  },
  "news": {
    "article-add": { "publishedAt": "date" },
  },
  "nonprofit": {
    "donation-page-create": { "goal": "num>=0" },
    "donor-create": { "amount": "num>=0" },
    "donor-gift-log": { "date": "date" },
    "event-create": { "date": "date", "goal": "num>=0", "ticketPrice": "num>=0" },
    "p2p-team-create": { "personalGoal": "num>=0" },
  },
  "observe": {
    "dashboardSave": { "$empty": true },
    "monitorSave": { "agg": ["avg", "sum", "min", "max", "count", "last"], "op": [">", ">=", "<", "<=", "=="], "severity": ["sev1", "sev2", "sev3", "sev4"], "sigma": "num>=0", "threshold": "num", "type": ["threshold", "anomaly"], "windowMinutes": "num>=0" },
    "syntheticSave": { "expectStatus": "num>=0", "intervalMinutes": "num>=0", "timeoutMs": "num>=0" },
  },
  "ocean": {
    "session-log": { "date": "date", "rating": "num>=0", "waterTempC": "num", "waveHeightM": "num>=0" },
    "spot-add": { "kind": ["surf", "dive", "fishing", "swim", "other"], "lat": "lat", "lon": "lng" },
  },
  "organ": {
    "scenario-create": { "count": "num>=0", "loadFactor": "num>=0" },
  },
  "paper": {
    "create": { "$empty": true },
  },
  "parenting": {
    "activity-log": { "durationMin": "num>=0" },
    "appointment-add": { "kind": ["~i", "checkup", "vaccine", "dental", "specialist", "other"] },
    "child-add": { "sex": ["~i", "boy", "girl"] },
    "diaper-log": { "kind": ["~i", "wet", "dirty", "mixed"] },
    "event-add": { "category": ["activity", "school", "medical", "travel", "other"] },
    "feed-log": { "amountMl": "num>=0" },
    "growth-log": { "date": "date" },
    "pump-log": { "$empty": true, "amountMl": "num>=0" },
    "sleep-log": { "durationMin": "num>=0" },
  },
  "pets": {
    "appointment-book": { "date": "date" },
    "lost-card-create": { "lastSeenDate": "date" },
    "medication-add": { "endDate": "date", "startDate": "date" },
    "pet-add": { "birthdate": "date", "sex": ["~i", "male", "female", "unknown"], "weightKg": "num>=0" },
    "reminder-create": { "dueDate": "date" },
    "symptom-log": { "date": "date" },
    "vaccine-record": { "date": "date", "nextDueDate": "date" },
    "vet-visit-log": { "cost": "num>=0" },
    "weight-log": { "date": "date" },
  },
  "pharmacy": {
    "journal-add": { "date": "date" },
  },
  "philosophy": {
    "block-add": { "kind": ["text", "link", "quote", "image", "embed"] },
  },
  "photography": {
    "export-preset-save": { "format": ["~i", "jpeg", "png", "tiff", "webp", "dng"], "longEdge": "num>=0" },
    "shoot-create": { "date": "date" },
    "tone-curve-save": { "channel": ["~i", "rgb", "red", "green", "blue"] },
  },
  "physics": {
    "scene-save": { "$empty": true },
  },
  "platform": {
    "alert-create": { "threshold": "num>=0", "op": [">", ">=", "<", "<="], "severity": ["info", "warning", "critical"] },
  },
  "plumbing": {
    "planCreate": { "cadence": ["weekly", "monthly", "quarterly", "biannual", "annual"], "fee": "num>=0" },
    "priceItemAdd": { "cost": "num>=0", "kind": ["part", "labor"], "markupPct": "num>=0" },
    "techCertAdd": { "expiryDate": "date", "issueDate": "date" },
  },
  "privacy": {
    "recordAccess": { "$empty": true },
  },
  "productivity": {
    "focus-log": { "$empty": true, "durationMin": "num>=0" },
    "habit-create": { "cadence": ["~i", "daily", "weekly"] },
    "taskCreate": { "dueDate": "date", "priority": "num>=0" },
  },
  "projects": {
    "goal-create": { "current": "num", "target": "num>=0" },
    "milestone-create": { "dueDate": "date" },
    "project-create": { "startDate": "date", "targetDate": "date" },
    "risk-add": { "impact": "num", "likelihood": "num>=0" },
    "sprint-create": { "endDate": "date" },
    "task-create": { "dueDate": "date", "points": "num>=0", "priority": ["none", "low", "medium", "high", "urgent"], "startDate": "date" },
  },
  "questmarket": {
    "postQuest": { "difficulty": ["easy", "medium", "hard", "legendary"] },
  },
  "realestate": {
    "agents-add": { "rating": "num>=0" },
    "lenders-add": { "loanType": ["conventional", "fha", "va", "usda", "jumbo"], "quotedRate": "num>=0" },
    "listings-add": { "baths": "num>=0", "beds": "num>=0", "daysOnMarket": "num>=0", "kind": ["single_family", "condo", "townhouse", "multi_family", "land"], "lat": "lat", "lng": "lng", "lotSqft": "num>=0", "sqft": "num>=0", "status": ["for_sale", "pending", "sold", "off_market"], "yearBuilt": "num>=0" },
  },
  "reasoning": {
    "node-add": { "stance": ["pro", "con", "neutral"] },
  },
  "reflection": {
    "entry-create": { "date": "date", "mood": ["~i", "great", "good", "okay", "low", "rough"], "photoCount": "num>=0", "weather": ["~i", "sunny", "cloudy", "rainy", "snowy", "stormy", "clear", "windy", "foggy"] },
    "voice-entry-create": { "bytes": "num>=0" },
  },
  "research": {
    "annotation-add": { "color": ["~i", "yellow", "green", "blue", "pink", "purple"], "page": "num>=0" },
    "reference-add": { "type": ["~i", "article", "book", "chapter", "conference", "thesis", "report", "webpage", "preprint", "dataset"], "year": "num>=0" },
  },
  "retail": {
    "collections-create": { "kind": ["manual", "smart"] },
    "customers-add": { "lastOrderAt": "date", "orderCount": "num>=0", "totalSpent": "num>=0" },
    "gift-cards-create": { "$empty": true, "expiresAt": "date", "initialValue": "num>=0" },
  },
  "robotics": {
    "fleetRegister": { "battery": "num>=0", "batteryCapacityWh": "num>=0", "powerDrawW": "num>=0", "type": ["arm", "mobile", "drone", "humanoid", "swarm", "custom"] },
  },
  "science": {
    "reagent-save": { "expiryDate": "date", "reorderThreshold": "num>=0" },
  },
  "security": {
    "camera-add": { "kind": ["indoor", "outdoor", "ptz", "thermal"] },
    "incident-open": { "severity": ["P1", "P2", "P3", "P4", "P5"] },
    "rule-add": { "field": ["message", "srcIp", "user", "host", "category", "source"], "incidentSeverity": ["P1", "P2", "P3", "P4", "P5"], "minSeverity": ["info", "low", "medium", "high", "critical"], "threshold": "num>=0", "windowMin": "num>=0" },
    "vuln-add": { "cvss": "num>=0", "status": ["open", "triaged", "in_progress", "remediated", "accepted"] },
  },
  "services": {
    "bookingGridCreate": { "date": "date" },
  },
  "sports": {
    "game-add": { "awayScore": "num>=0", "date": "date", "homeScore": "num>=0", "status": ["~i", "scheduled", "live", "final"] },
    "team-news-add": { "date": "date" },
  },
  "srs": {
    "card-add": { "cardType": ["basic", "cloze", "image-occlusion", "templated"] },
    "media-add": { "kind": ["image", "audio"] },
  },
  "supplychain": {
    "shipmentCreate": { "$empty": true },
    "workOrderCreate": { "$empty": true },
  },
  "system": {
    "trace-record": { "$empty": true },
  },
  "telecommunications": {
    "towerSave": { "backhaul": ["fiber", "microwave", "satellite"], "freqMhz": "num>=0", "gainDbi": "num", "heightM": "num>=0", "lat": "lat", "lon": "lng", "powerWatts": "num>=0", "sectors": "num>=0", "status": ["active", "maintenance", "planned", "decommissioned"], "terrain": ["urban", "suburban", "rural", "water"] },
  },
  "thread": {
    "thread-draft": { "platform": ["x", "threads", "linkedin", "bluesky", "mastodon"] },
  },
  "timeline": {
    "post-create": { "privacy": ["public", "friends", "private"] },
    "share-post": { "privacy": ["public", "friends", "private"] },
  },
  "trades": {
    "bookings-create": { "preferredDate": "date" },
    "invoices-create": { "dueDate": "date", "taxRate": "num>=0" },
    "technicians-add": { "hireDate": "date", "lat": "lat", "lng": "lng" },
  },
  "travel": {
    "itinerary-add": { "category": ["~i", "sightseeing", "food", "transport", "lodging", "activity", "meeting", "rest"], "day": "date" },
    "loyalty-account-add": { "tier": ["~i", "none", "basic", "silver", "gold", "platinum", "diamond"] },
    "loyalty-points-log-add": { "delta": "num" },
    "place-add": { "kind": ["~i", "hotel", "attraction", "restaurant", "beach", "museum", "tour", "transport"], "priceLevel": "num>=0" },
    "price-watch-create": { "kind": ["~i", "flight", "hotel", "car"], "targetPrice": "num>=0" },
    "travel-doc-add": { "expiryDate": "date", "kind": ["~i", "passport", "visa", "insurance", "ticket", "reservation", "vaccination", "other"] },
    "trip-create": { "endDate": "date", "startDate": "date", "travelers": "num>=0" },
  },
  "urban-planning": {
    "parcel-add": { "lat": "lat", "lng": "lng", "lotSizeSqFt": "num>=0" },
    "project-add": { "budget": "num>=0", "targetCompletionDate": "date" },
    "scenario-create": { "efficiency": "num>=0", "lotSizeSqFt": "num>=0" },
  },
  "voice": {
    "live-start": { "$empty": true },
    "recording-create": { "durationSec": "num>=0" },
  },
  "wallet": {
    "feedPost": { "amount": "num>=0" },
  },
  "welding": {
    "cert-add": { "$empty": true, "expiryDate": "date" },
    "estimate-create": { "$empty": true, "taxRate": "num>=0" },
    "wps-create": { "$empty": true },
  },
  "whiteboard": {
    "board-save": { "$empty": true },
    "create": { "$empty": true },
    "embed-add": { "h": "num>=0", "kind": ["image", "video", "document", "link"], "w": "num>=0", "x": "num", "y": "num" },
    "frame-create": { "h": "num>=0", "w": "num>=0", "x": "num", "y": "num" },
  },
  "world": {
    "combat-ability-add": { "slot": "num:1..8" },
    "mount-add": { "kind": ["ground", "flying", "aquatic"], "speed": "num>=0", "stamina": "num>=0" },
  },
  "worldmodel": {
    "create_entity": { "$empty": true },
  },
};

// server/lib/npc-vendors.js
// CI-03 — Hub NPC vendors: the server shop registry, seeded from the bound
// content catalog (apps/concordia-living-world/unity-client/Assets/Resources/
// Concordia/ContentBind/VENDORS_AND_ITEMS.json — vendor_count 14, item_count 52).
//
// Before CI-03 the route carried three hard-coded shops (merchant_01 / smith_01 /
// mystic_01) whose ids and stock shared NOTHING with the catalog the client
// binds (zero overlapping vendor, npc, or item ids — premise record:
// concordia-runway/ci03/premise.md at the builder seat). This module is the
// reconciliation: the catalog is the vendor/item source of record; this file
// carries its server projection plus the Sparks price table.
//
// PRICING (Sparks — gameplay class per the SB-30 currency map; NPC vendors
// never accept CC): the catalog carries no prices, so prices are assigned by
// item kind: food 3 · material 6 · tack 12 · tool 15 · quest 25 · weapon 40 ·
// vehicle_part 60. Remembrance-kind items are never stocked by any vendor in
// the catalog and carry no price (not for sale).
// SHELF QUANTITY: (item.stack || 20) * 5 per vendor stock slot.
// WORLD IDS: carried verbatim from the catalog (e.g. "Hub"). The legacy shops
// keyed spend/scarcity by "concordia-hub"; the scarcity modulator falls back
// to a flat 1.0 for uncached worlds, so an unmapped world degrades honestly —
// the world-id mapping is a named follow-up, not silently papered over.

export const PRICE_BY_KIND = {
  "food": 3,
  "material": 6,
  "tack": 12,
  "tool": 15,
  "quest": 25,
  "weapon": 40,
  "vehicle_part": 60
};

export const VENDOR_CATALOG = [
  {
    "id": "vend_hub_vesper",
    "name": "Vesper's kitchen slate",
    "worldId": "Hub",
    "npcId": "vesper",
    "roleId": "npc_role_court_merchant",
    "stallProp": "prop_scale_pan",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_court_bread",
      "item_canteen_salt",
      "item_lantern_oil"
    ]
  },
  {
    "id": "vend_hub_gale",
    "name": "Arena rack",
    "worldId": "Hub",
    "npcId": "warden",
    "roleId": "npc_role_iron_warden",
    "stallProp": "prop_arena_rack",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_wpn_court_flower",
      "item_flower_wreath"
    ]
  },
  {
    "id": "vend_hub_maren",
    "name": "Archive side stall",
    "worldId": "Hub",
    "npcId": "archivist_maren",
    "roleId": "npc_role_scholar",
    "stallProp": "prop_archive_lectern",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_notebook_asbir",
      "item_witness_slate",
      "item_ash_page"
    ]
  },
  {
    "id": "vend_hub_seam_oil",
    "name": "Eastern oil",
    "worldId": "Hub",
    "npcId": "lamplighter",
    "roleId": "npc_role_court_labor",
    "stallProp": "prop_court_lantern_post",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_lantern_oil"
    ]
  },
  {
    "id": "vend_fantasy_smith",
    "name": "Ward smith",
    "worldId": "Fantasy",
    "npcId": null,
    "roleId": "npc_role_sunder_guard",
    "stallProp": "prop_bench_forge",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_wpn_wardblade",
      "item_forge_hammer",
      "item_moonleaf_cut"
    ]
  },
  {
    "id": "vend_tunya_basket",
    "name": "Grove basket",
    "worldId": "Tunya",
    "npcId": null,
    "roleId": "npc_role_tunya_merchant",
    "stallProp": "prop_basket",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_grove_fruit",
      "item_pollen_vial",
      "item_wpn_reed",
      "item_grove_knife",
      "item_seed_not_tree"
    ]
  },
  {
    "id": "vend_crime_bell",
    "name": "Bell's corner",
    "worldId": "Crime",
    "npcId": "bell",
    "roleId": "npc_role_coast_labor",
    "stallProp": "prop_dock_crate",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_invoice_slip",
      "item_wpn_switchknife",
      "item_dock_hook",
      "item_rose_pin"
    ]
  },
  {
    "id": "vend_cyber_den",
    "name": "Runners' den stair",
    "worldId": "Cyber",
    "npcId": "kira",
    "roleId": "npc_role_grid_labor",
    "stallProp": "prop_junction_box",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_count_slate",
      "item_cable_coil",
      "item_gunsmith_part"
    ]
  },
  {
    "id": "vend_ruins_keeper",
    "name": "Keeper's stylus",
    "worldId": "Ruins",
    "npcId": null,
    "roleId": "npc_role_ruins_keeper",
    "stallProp": "prop_stylus",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_stylus_ink",
      "item_ash_page",
      "item_witness_slate"
    ]
  },
  {
    "id": "vend_frontier_wright",
    "name": "Wagonwright",
    "worldId": "Frontier",
    "npcId": null,
    "roleId": "npc_role_frontier_guard",
    "stallProp": "prop_hitching_rail",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_horse_tack",
      "item_wagon_pin",
      "item_hitch_rope",
      "item_lead_rope",
      "item_spade",
      "item_wpn_skinner",
      "item_canteen_salt"
    ]
  },
  {
    "id": "vend_dawn_chalk",
    "name": "Dawn chalk stand",
    "worldId": "Superhero",
    "npcId": null,
    "roleId": "npc_role_dawn_mystic",
    "stallProp": "prop_launch_chalk",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_dawn_chalk",
      "item_mercy_circlet"
    ]
  },
  {
    "id": "vend_crucible_cart",
    "name": "Shard cart",
    "worldId": "Crucible",
    "npcId": null,
    "roleId": "npc_role_crucible_mystic",
    "stallProp": "prop_unclosed_shard",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_unclosed_shard"
    ]
  },
  {
    "id": "vend_sere_tessera_desk",
    "name": "Mark desk",
    "worldId": "Sere",
    "npcId": "officer_tomas_reib",
    "roleId": "npc_role_sere_enforcer",
    "stallProp": "prop_brand_tile",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.8,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.3,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 1.1,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 2.2,
        "stock_extra": [],
        "stock_note": "Marked adds an interest line on the slate. No new item id."
      }
    ],
    "stock": [
      "item_brand_tile",
      "item_gunsmith_part"
    ]
  },
  {
    "id": "vend_sere_open_seed",
    "name": "Open table seed jar",
    "worldId": "Sere",
    "npcId": "esha_of_the_open_table",
    "roleId": "npc_role_sere_enforcer",
    "stallProp": "prop_basket",
    "standingTiers": [
      {
        "standing": "stranger",
        "price_multiplier": 1.25,
        "stock_extra": []
      },
      {
        "standing": "known",
        "price_multiplier": 1.0,
        "stock_extra": []
      },
      {
        "standing": "trusted",
        "price_multiplier": 0.85,
        "stock_extra": [],
        "stock_note": "Trusted unlocks one extra unit of each stocked id, not a new fictional item."
      },
      {
        "standing": "marked",
        "price_multiplier": 1.5,
        "stock_extra": []
      }
    ],
    "stock": [
      "item_seed_not_tree",
      "item_grove_fruit"
    ]
  }
];

export const ITEM_CATALOG = [
  {
    "id": "item_court_bread",
    "name": "Court loaf",
    "kind": "food",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 3
  },
  {
    "id": "item_ember_core",
    "name": "Ember core",
    "kind": "material",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_lantern_oil",
    "name": "Lantern oil",
    "kind": "material",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_flower_wreath",
    "name": "Flower wreath",
    "kind": "quest",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_notebook_asbir",
    "name": "Difference notebook",
    "kind": "quest",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_witness_slate",
    "name": "Witness slate",
    "kind": "quest",
    "worldIds": [
      "Hub",
      "Crime",
      "Crucible"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_moonleaf_cut",
    "name": "Moonleaf cutting",
    "kind": "material",
    "worldIds": [
      "Fantasy",
      "Hub"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_wpn_wardblade",
    "name": "Quenched ward-blade",
    "kind": "weapon",
    "worldIds": [
      "Fantasy"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_rose_pin",
    "name": "Rose pin",
    "kind": "quest",
    "worldIds": [
      "Fantasy",
      "Crime",
      "Hub"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_grove_fruit",
    "name": "Fallen grove fruit",
    "kind": "food",
    "worldIds": [
      "Tunya"
    ],
    "stack": 20,
    "price": 3
  },
  {
    "id": "item_pollen_vial",
    "name": "Uneven pollen",
    "kind": "material",
    "worldIds": [
      "Tunya"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_grove_knife",
    "name": "Grove knife",
    "kind": "tool",
    "worldIds": [
      "Tunya"
    ],
    "stack": 20,
    "price": 15
  },
  {
    "id": "item_lead_rope",
    "name": "Lead rope",
    "kind": "tack",
    "worldIds": [
      "Tunya",
      "Frontier"
    ],
    "stack": 20,
    "price": 12
  },
  {
    "id": "item_seed_not_tree",
    "name": "Seed, not a tree",
    "kind": "quest",
    "worldIds": [
      "Tunya",
      "Sere"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_ash_page",
    "name": "Ash page",
    "kind": "quest",
    "worldIds": [
      "Ruins",
      "Sere",
      "Tunya"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_stylus_ink",
    "name": "Keeper ink",
    "kind": "material",
    "worldIds": [
      "Ruins"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_invoice_slip",
    "name": "Invoice slip",
    "kind": "quest",
    "worldIds": [
      "Crime"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_wpn_switchknife",
    "name": "Folded switchknife",
    "kind": "weapon",
    "worldIds": [
      "Crime"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_canteen_salt",
    "name": "Salt canteen",
    "kind": "food",
    "worldIds": [
      "Frontier",
      "Hub"
    ],
    "stack": 20,
    "price": 3
  },
  {
    "id": "item_horse_tack",
    "name": "Horse tack",
    "kind": "tack",
    "worldIds": [
      "Frontier",
      "Hub"
    ],
    "stack": 20,
    "price": 12
  },
  {
    "id": "item_wagon_pin",
    "name": "Wagon pin",
    "kind": "vehicle_part",
    "worldIds": [
      "Frontier"
    ],
    "stack": 20,
    "price": 60
  },
  {
    "id": "item_verge_token",
    "name": "Verge token",
    "kind": "quest",
    "worldIds": [
      "Frontier"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_dawn_chalk",
    "name": "Launch chalk",
    "kind": "material",
    "worldIds": [
      "Superhero"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_mercy_circlet",
    "name": "Mercy circlet",
    "kind": "quest",
    "worldIds": [
      "Superhero"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_unclosed_shard",
    "name": "Unclosed shard",
    "kind": "material",
    "worldIds": [
      "Crucible"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_count_slate",
    "name": "Blank count slate",
    "kind": "quest",
    "worldIds": [
      "Cyber"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_cable_coil",
    "name": "Cable coil",
    "kind": "material",
    "worldIds": [
      "Cyber"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_gunsmith_part",
    "name": "Vise part",
    "kind": "material",
    "worldIds": [
      "Cyber",
      "Crime"
    ],
    "stack": 20,
    "price": 6
  },
  {
    "id": "item_forge_hammer",
    "name": "Forge hammer",
    "kind": "tool",
    "worldIds": [
      "Fantasy",
      "Hub"
    ],
    "stack": 20,
    "price": 15
  },
  {
    "id": "item_dock_hook",
    "name": "Dock hook",
    "kind": "tool",
    "worldIds": [
      "Crime"
    ],
    "stack": 20,
    "price": 15
  },
  {
    "id": "item_spade",
    "name": "Road spade",
    "kind": "tool",
    "worldIds": [
      "Frontier"
    ],
    "stack": 20,
    "price": 15
  },
  {
    "id": "item_hitch_rope",
    "name": "Hitch rope",
    "kind": "tack",
    "worldIds": [
      "Frontier",
      "Hub"
    ],
    "stack": 20,
    "price": 12
  },
  {
    "id": "item_brand_tile",
    "name": "Broken brand tile",
    "kind": "quest",
    "worldIds": [
      "Sere"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_satchel",
    "name": "Courier satchel",
    "kind": "quest",
    "worldIds": [
      "Hub",
      "Frontier"
    ],
    "stack": 20,
    "price": 25
  },
  {
    "id": "item_wpn_reed",
    "name": "Reed pole",
    "kind": "weapon",
    "worldIds": [
      "Tunya"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_wpn_skinner",
    "name": "Frontier skinner",
    "kind": "weapon",
    "worldIds": [
      "Frontier"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_wpn_pine_bow",
    "name": "Pinewood bow",
    "kind": "weapon",
    "worldIds": [
      "Hub",
      "Fantasy"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_wpn_court_flower",
    "name": "Court flower",
    "kind": "weapon",
    "worldIds": [
      "Hub"
    ],
    "stack": 20,
    "price": 40
  },
  {
    "id": "item_rem_crest_shard",
    "name": "Crest shard",
    "kind": "remembrance",
    "worldIds": [
      "Fantasy"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_hood_scale",
    "name": "Hood scale",
    "kind": "remembrance",
    "worldIds": [
      "Fantasy"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_milepost_splinter",
    "name": "Milepost splinter",
    "kind": "remembrance",
    "worldIds": [
      "Fantasy",
      "Hub"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_reap_talon",
    "name": "Reap talon",
    "kind": "remembrance",
    "worldIds": [
      "Tunya"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_unfinished_mask",
    "name": "Unworn mask",
    "kind": "remembrance",
    "worldIds": [
      "Ruins"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_catalogue_tooth",
    "name": "Catalogue tooth",
    "kind": "remembrance",
    "worldIds": [
      "Ruins"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_missing_number",
    "name": "Missing number",
    "kind": "remembrance",
    "worldIds": [
      "Cyber"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_null_ring",
    "name": "Null ring",
    "kind": "remembrance",
    "worldIds": [
      "Cyber"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_invoice_stamp",
    "name": "Invoice stamp",
    "kind": "remembrance",
    "worldIds": [
      "Crime"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_dome_rivet",
    "name": "Dome rivet",
    "kind": "remembrance",
    "worldIds": [
      "Frontier"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_watcher_nail",
    "name": "Watcher nail",
    "kind": "remembrance",
    "worldIds": [
      "Frontier"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_mercy_band",
    "name": "Unclaimed mercy band",
    "kind": "remembrance",
    "worldIds": [
      "Superhero"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_unclosed_seam",
    "name": "Unclosed seam",
    "kind": "remembrance",
    "worldIds": [
      "Crucible"
    ],
    "stack": 1,
    "price": null
  },
  {
    "id": "item_rem_furnace_eye",
    "name": "Cooled furnace eye",
    "kind": "remembrance",
    "worldIds": [
      "Sere"
    ],
    "stack": 1,
    "price": null
  }
];

const ITEM_BY_ID = new Map(ITEM_CATALOG.map((i) => [i.id, i]));
const VENDOR_BY_ID = new Map(VENDOR_CATALOG.map((v) => [v.id, v]));
const VENDOR_BY_NPC = new Map(
  VENDOR_CATALOG.filter((v) => v.npcId).map((v) => [v.npcId, v]),
);

// The route-facing shop shape (the pre-CI-03 route contract, unchanged):
// name + worldId + inventory of id/name/price/quantity/itemType rows.
export function shopForVendor(vendor) {
  const inventory = [];
  for (const itemId of vendor.stock) {
    const item = ITEM_BY_ID.get(itemId);
    if (!item || item.price == null) continue; // unstocked kind / not for sale
    inventory.push({
      id: item.id,
      name: item.name,
      price: item.price,
      quantity: (item.stack || 20) * 5,
      itemType: item.kind,
    });
  }
  return { name: vendor.name, worldId: vendor.worldId, inventory };
}

// Resolve a shop by vendor id (vend_hub_vesper) or by npc id (vesper) — the
// client panel passes an npc-flavoured id; both resolve to the same shop.
export function resolveShop(idOrNpcId) {
  const vendor = VENDOR_BY_ID.get(idOrNpcId) || VENDOR_BY_NPC.get(idOrNpcId);
  if (!vendor) return null;
  return { id: vendor.id, ...shopForVendor(vendor) };
}

export function listShops() {
  return VENDOR_CATALOG.map((v) => {
    const shop = shopForVendor(v);
    return { id: v.id, name: v.name, worldId: v.worldId, itemCount: shop.inventory.length };
  });
}

# CHARACTERS

**Status:** LIVE (cast + dialogue) · MISSING (state)  
**Authority:** Concord  
**Source:** `Canon.HubGuests`; `WorldBook.People`; `content.ts`

## LIVE Hub figures (do not flatten)

Lamplighter, Elias Voss, Vesper Kane, Lady Seraphine Voss, Jax Rivera, Mama Iron Rose, Kael Nakamura (Zero), Nyx Torres, Thorne Blackroot, Lyra Silentchant, Arena Warden Gale, plus Asbir, Brackish, Old Seam.

Interact at Lamplighter returns the refusal-of-choice line.

Authored people wear a faction sash from `visual.primary_color`. They walk a day schedule and can carry, open a shop, patrol, talk, or enter a building. Unlabeled city walkers are titled "a worker" / "a traveler" / "a guard" and say they are not authored citizens. Nearby guests can hail you (E prompt changes). Talk appends `WorldClock.LastEvent` as a rumor and any `CrossRing.LivingLines` from an authored CROSS_PLOT or traveler errand. Pillars stay pinned.

**Server state.** The ties written in `content/` are kept as friend or rival where the words are clear, and decide who mourns whom. The written cast doesn't die of old age.

## TARGET

Relationships as multidimensional state (trust, fear, debt, …). Schemes as bargable encounters. Lives continue off-screen: the day does (see NPC_BRAIN), schemes don't yet.

## Gap

Unity: `GuestDef.line` is a string. No Elias↔Vesper edge, no scheme barge-in. World slice memory is hour/ecology, not episodic NPC memory.

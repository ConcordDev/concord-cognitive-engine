# Pass 6 log (2026-12-24)
- U1 c0e59af111 pin parser principled rewrite: constant-fold,
  positive-gate conjuncts, exit dominance, dead-branch Buy/
  balance/SystemConsumerLines; adversarial all fail, current 7/7,
  legitimate conditional return passes; limits in pin header.
- U2 99673e83b2 combat identity: kill attacker/killer forced
  ctx.userId, npcId validated vs world_npcs (unknown-npc /
  db_unavailable refusals, alt fields stripped, target forced),
  dedupe forced/validated only, applied:false; spoofs executed.
- U3 7a7e7313e1 docs: candidates 2+9+5+1=17 fixed handoff/log/
  queue/sweep (grep 16 = 0); CI-17 FF-armed caveat in sweep +
  status row, FF not armed.
- Suites integration 63/63, scripts 938/941 (3 freeze sparse),
  server stated set 233/234 (VolumeFog sparse; godot-gateway-
  integration excluded sparse boot). Status 95/174/1 = 270.
- Main 854033d3a8 -> 98227cb7df Travel #3391 zero overlap;
  stacked hashes preserved. Local held, nothing pushed.

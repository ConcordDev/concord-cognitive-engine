# Unity client smoke (P0-02/P0-03)

- Stable build dir: set `UNITY_BUILD_DIR` to the one directory a rebuild
  lands in. `concord-frontend/lib/unity-web-files.ts` tries it first;
  unset/blank keeps the legacy candidate walk unchanged.
- Verify / re-link after a rebuild (headless, refuses to replace a real
  directory with a symlink):

  ```
  node scripts/concordia/relink-unity-build.mjs --dir "$UNITY_BUILD_DIR" --link-to <stablePath>
  ```

- Smoke a build dir or a served deployment (read-only):

  ```
  node scripts/smoke-unity-client.mjs --dir "$UNITY_BUILD_DIR" --expect-data <bytes>
  node scripts/smoke-unity-client.mjs --base https://<host>/unity-client --expect-data <bytes>
  ```

  Prints `SMOKE OK data=<bytes>`; exit 1 on a missing file, a non-200, or
  a data-byte mismatch (the partial-copy failure mode).

- Deploy wiring: run the `--base` form as a post-deploy check step and
  alert on exit 1. It is deliberately not wired into the deploy itself in
  this batch — adding a blocking deploy gate is an operator decision, and
  a smoke script must never break a deploy it was only meant to observe.
- P0-01 remainder: the off-Mac copy existing + hash-verified is
  proof-blocked-runner (Mac seat); nothing here claims it.

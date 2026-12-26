
# Concordia desktop build (PF-03)

Status: **pipeline plan + honest download page only. No desktop build
has been published.** Player builds need a Unity-licensed runner
(proof-blocked-runner/editor seat); nothing here claims a build exists.

- Plan generator: `scripts/concordia/desktop-build.mjs`
  (`desktopBuildPlan({version})` → windows/macos/linux targets,
  deterministic `concordia-<version>-<target>-unsigned.zip` artifacts).
- Workflow: `.github/workflows/concordia-desktop.yml` —
  `workflow_dispatch` only, validates the plan headless, then stops
  loudly at the Unity-runner step instead of faking artifacts.
- **Signing is gate Q19** (Ramaj: desktop signing / Apple developer
  account). Until he decides, artifacts are unsigned and labelled
  unsigned everywhere, the signing step is gated off behind the
  `CONCORDIA_DESKTOP_SIGNING` repo variable, and no signing secrets
  or accounts are wired. A plan requesting signing reports
  `blocked-q19`.
- Download page: `docs/concordia/download.html`, rendered from a real
  build manifest when one exists; until then it says not-built and
  carries no download links.

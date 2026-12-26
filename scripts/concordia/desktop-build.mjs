
// PF-03 desktop build pipeline + download page (headless half).
// Plan generation only: no Unity invocation, no signing, no
// accounts. Signing/notarization is Ramaj gate Q19 (desktop
// signing / Apple developer) — a plan that asks to sign reports
// blocked-q19 and every artifact stays labelled unsigned; nothing
// here fakes a signed build. Player builds themselves are
// proof-blocked-runner/editor. Download page renders from a real
// build manifest or says not-built; it invents no links.
export const TARGETS = [
  { id: "windows", unityBuildTarget: "StandaloneWindows64", ext: "zip" },
  { id: "macos", unityBuildTarget: "StandaloneOSX", ext: "zip" },
  { id: "linux", unityBuildTarget: "StandaloneLinux64", ext: "zip" },
];
export function desktopBuildPlan({ version, sign = false } = {}) {
  if (!version) return { error: "version-required" };
  if (!/^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.-]+)?$/.test(version))
    return { error: "invalid-version" };
  return {
    version,
    signing: sign
      ? { status: "blocked-q19",
          note: "Q19 undecided: desktop signing / Apple developer account is Ramaj's gate; artifacts remain unsigned" }
      : { status: "unsigned-by-default",
          note: "unsigned artifacts; signing is Q19 (Ramaj gate), not wired" },
    targets: TARGETS.map((t) => ({
      ...t,
      artifact: `concordia-${version}-${t.id}-unsigned.${t.ext}`,
      steps: [
        "checkout (pinned ref input)",
        `unity batchmode build ${t.unityBuildTarget} (runner/editor seat)`,
        "package artifact + sha256 manifest",
        "signing: SKIPPED (Q19 gate)",
      ],
    })),
  };
}
export function renderDownloadPage(manifest) {
  if (!manifest || !Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0)
    return "<!-- state: not-built -->\n<p>No desktop build has been published yet.</p>";
  const rows = manifest.artifacts.map((a) =>
    `<li>${a.target}: ${a.file} (sha256 ${a.sha256 ?? "unrecorded"}) — unsigned build</li>`);
  return `<!-- state: published -->\n<p>Concordia desktop ${manifest.version} (unsigned builds; signing pending Q19).</p>\n<ul>\n${rows.join("\n")}\n</ul>`;
}

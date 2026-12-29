// server/lib/guardian/report.js
//
// Guardian reports (B6): executive summary + technical detail in HTML, MD,
// and JSON. Only verified (or verified-then-fixed) findings are included —
// an unverified hunch never reaches a client report. Every number in the
// report is derived from the findings passed in; nothing is invented.

export const SEVERITIES = Object.freeze(["critical", "high", "medium", "low", "info"]);
export const CATEGORIES = Object.freeze([
  "injection", "broken_access_control", "xss", "auth", "session", "crypto",
  "ssrf", "secrets", "config", "dependency", "data_exposure", "rate_limit",
  "logic", "other",
]);

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function summarize(findings) {
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  const byCategory = {};
  let fixed = 0;
  for (const f of findings) {
    if (bySeverity[f.severity] != null) bySeverity[f.severity] += 1;
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
    if (f.status === "fixed") fixed += 1;
  }
  return { total: findings.length, bySeverity, byCategory, fixed, open: findings.length - fixed };
}

function postureLine(summary) {
  if (summary.total === 0) return "No verified findings. Within the agreed scope and window, nothing we could reproduce needs fixing.";
  if (summary.open === 0) return "Every verified finding in this report has been fixed and retested. Nothing reproduced remains open within the agreed scope.";
  if (summary.bySeverity.critical > 0) return "Critical verified findings need fixing before anything else — at least one reproduced issue gives an attacker a direct path in.";
  if (summary.bySeverity.high > 0) return "High-severity verified findings should be fixed in the next release; each one below was reproduced, not guessed.";
  if (summary.bySeverity.medium > 0) return "No critical or high findings. The medium issues below are real and reproduced; schedule them, they are not emergencies.";
  return "Only low/informational verified findings. Fix opportunistically; nothing here is an emergency.";
}

function scopeLine(engagement) {
  const scope = engagement.scope || {};
  if (scope.kind === "local") return "Local/static review of client-provided material; no external requests were made.";
  const hosts = (scope.hosts || []).join(", ") || "(none)";
  const win = engagement.windowStart && engagement.windowEnd
    ? ` Window: ${new Date(engagement.windowStart).toISOString()} to ${new Date(engagement.windowEnd).toISOString()}.`
    : "";
  return `External review limited to exact hosts: ${hosts}.${win} Non-destructive methods only; scope rechecked on every request and redirect.`;
}

const METHODOLOGY = "Findings are listed only after reproduction (manual repro or a re-run check) with hashed evidence. "
  + "Observations that were not reproduced are excluded from the findings detail, and their counts by status are "
  + "disclosed in the summary so the exclusion itself is visible. Severity reflects reproduced impact, not scanner output alone.";

/** Auditor fix 10: excluded findings are counted and disclosed, not silent. */
function excludedSummary(findings) {
  const byStatus = { unverified: 0, refuted: 0, accepted_risk: 0 };
  let total = 0;
  for (const f of findings) {
    if (f.status === "verified" || f.status === "fixed") continue;
    total += 1;
    if (byStatus[f.status] != null) byStatus[f.status] += 1;
    else byStatus[f.status] = 1;
  }
  return { total, byStatus };
}
function excludedLine(excluded) {
  if (!excluded) return "";
  const parts = Object.entries(excluded.byStatus)
    .filter(([, n]) => n > 0)
    .map(([status, n]) => `${n} ${status.replace(/_/g, "-")}`);
  return `Excluded from findings detail: ${excluded.total} finding(s) not reproduced/verified`
    + (parts.length ? ` (${parts.join(", ")})` : "")
    + ". Excluded items are not listed and carry no severity claim.";
}
const LIMITATIONS = "This report covers the agreed scope and window only. It is not a guarantee that no other issues exist, "
  + "and it does not cover third-party services, physical access, or social engineering unless listed in scope.";

export function buildReportData({ engagement, client, findings, generatedAt = Date.now() }) {
  const included = findings
    .filter((f) => f.status === "verified" || f.status === "fixed")
    .slice()
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
      || String(a.title).localeCompare(String(b.title)));
  const summary = summarize(included);
  summary.excluded = excludedSummary(findings);
  return {
    report: "guardian-audit",
    version: 1,
    generatedAt: new Date(generatedAt).toISOString(),
    client: client ? { name: client.name } : null,
    engagement: {
      title: engagement.title,
      state: engagement.state,
      scope: scopeLine(engagement),
    },
    executiveSummary: postureLine(summary),
    summary,
    methodology: METHODOLOGY,
    limitations: LIMITATIONS,
    findings: included.map((f) => ({
      title: f.title,
      severity: f.severity,
      category: f.category,
      status: f.status,
      location: f.location || null,
      repro: f.repro || null,
      evidenceSha256: f.evidenceSha256 || null,
      fixGuidance: f.fixGuidance || null,
      verifiedAt: f.verifiedAt ? new Date(f.verifiedAt).toISOString() : null,
      verificationMethod: f.verificationMethod || null,
    })),
  };
}

export function renderReport(format, data) {
  if (format === "json") return JSON.stringify(data, null, 2);
  if (format === "md") return renderMd(data);
  if (format === "html") return renderHtml(data);
  throw new Error(`unknown report format: ${format}`);
}

function renderMd(d) {
  const lines = [];
  lines.push(`# Security audit report — ${d.engagement.title}`);
  if (d.client?.name) lines.push(`\nClient: ${d.client.name}`);
  lines.push(`\nGenerated: ${d.generatedAt}`);
  lines.push(`\n## Executive summary\n\n${d.executiveSummary}`);
  lines.push(`\nVerified findings: ${d.summary.total} (${d.summary.open} open, ${d.summary.fixed} fixed).`);
  if (d.summary.excluded) lines.push(`\n${excludedLine(d.summary.excluded)}`);
  lines.push(`\n| Severity | Count |\n|---|---|`);
  for (const sev of SEVERITIES) lines.push(`| ${sev} | ${d.summary.bySeverity[sev]} |`);
  lines.push(`\n## Scope\n\n${d.engagement.scope}`);
  lines.push(`\n## Methodology\n\n${d.methodology}`);
  lines.push(`\n## Findings`);
  if (!d.findings.length) lines.push(`\nNo verified findings.`);
  d.findings.forEach((f, i) => {
    lines.push(`\n### ${i + 1}. [${f.severity.toUpperCase()}] ${f.title}`);
    lines.push(`\n- Category: ${f.category}\n- Status: ${f.status}`);
    if (f.location) lines.push(`- Location: ${f.location}`);
    if (f.repro) lines.push(`\n**Reproduction**\n\n${f.repro}`);
    if (f.evidenceSha256) lines.push(`\nEvidence SHA-256: \`${f.evidenceSha256}\``);
    if (f.fixGuidance) lines.push(`\n**Fix**\n\n${f.fixGuidance}`);
  });
  lines.push(`\n## Limitations\n\n${d.limitations}`);
  return lines.join("\n") + "\n";
}

function renderHtml(d) {
  const sevRows = SEVERITIES.map((sev) =>
    `<tr><td>${sev}</td><td>${d.summary.bySeverity[sev]}</td></tr>`).join("");
  const findingHtml = d.findings.length ? d.findings.map((f, i) => `
    <article class="finding sev-${escapeHtml(f.severity)}">
      <h3>${i + 1}. [${escapeHtml(f.severity.toUpperCase())}] ${escapeHtml(f.title)}</h3>
      <p class="meta">Category: ${escapeHtml(f.category)} · Status: ${escapeHtml(f.status)}${f.location ? ` · Location: ${escapeHtml(f.location)}` : ""}</p>
      ${f.repro ? `<h4>Reproduction</h4><pre>${escapeHtml(f.repro)}</pre>` : ""}
      ${f.evidenceSha256 ? `<p class="meta">Evidence SHA-256: <code>${escapeHtml(f.evidenceSha256)}</code></p>` : ""}
      ${f.fixGuidance ? `<h4>Fix</h4><p>${escapeHtml(f.fixGuidance)}</p>` : ""}
    </article>`).join("\n") : "<p>No verified findings.</p>";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Security audit report — ${escapeHtml(d.engagement.title)}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;line-height:1.55;color:#111}
table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.3rem .7rem;text-align:left}
.finding{border:1px solid #ddd;border-left:6px solid #888;border-radius:6px;padding:1rem;margin:1rem 0}
.sev-critical{border-left-color:#b00020}.sev-high{border-left-color:#e65100}
.sev-medium{border-left-color:#f9a825}.sev-low{border-left-color:#2e7d32}.sev-info{border-left-color:#607d8b}
pre{background:#f5f5f5;padding:.7rem;overflow-x:auto;white-space:pre-wrap}
.meta{color:#555;font-size:.9rem}
</style></head><body>
<h1>Security audit report — ${escapeHtml(d.engagement.title)}</h1>
${d.client?.name ? `<p class="meta">Client: ${escapeHtml(d.client.name)}</p>` : ""}
<p class="meta">Generated: ${escapeHtml(d.generatedAt)}</p>
<h2>Executive summary</h2>
<p>${escapeHtml(d.executiveSummary)}</p>
<p>Verified findings: ${d.summary.total} (${d.summary.open} open, ${d.summary.fixed} fixed).</p>
${d.summary.excluded ? `<p>${escapeHtml(excludedLine(d.summary.excluded))}</p>` : ""}
<table><tr><th>Severity</th><th>Count</th></tr>${sevRows}</table>
<h2>Scope</h2><p>${escapeHtml(d.engagement.scope)}</p>
<h2>Methodology</h2><p>${escapeHtml(d.methodology)}</p>
<h2>Findings</h2>
${findingHtml}
<h2>Limitations</h2><p>${escapeHtml(d.limitations)}</p>
</body></html>
`;
}

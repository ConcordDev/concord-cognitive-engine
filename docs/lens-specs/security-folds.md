# Security · folded lenses

Security has no product sheet yet. When one is written, it absorbs this file whole.

## Folded lenses

### sentinel (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Malware scan, threat board, report or retract a threat (`shield.scan`, `shield.status`, `shield.threats`, `shield.report`, `shield.retract-report`, `shield.metrics`) | Scanner, new Malware tab |
| Investigate a threat: neutralization playbook and firewall rule text (`shield.surgeon`, `shield.guardian`, `shield.firewall`) | Scanner, Malware, threat detail; generated rules listed under Scanner, Rules |
| Technique-escalation prediction per family (`shield.prophet`, `shield.predictions`) | Scanner, Malware, Predictions |
| Triage queue and intel links (`triage.open`, `triage.list`, `triage.detail`, `triage.update`, `intel.correlate`, `intel.uncorrelate`) | SOC, one incident queue shared with `incident-*`; a scanned threat opens an incident |
| Timeline (`timeline.list`, `timeline.record`) | SOC, incident timeline (merged with the playbook timeline) |
| Scheduled monitors and their alerts (`monitor.create`, `monitor.list`, `monitor.toggle`, `monitor.delete`, `monitor.run`, `alerts.list`, `alerts.acknowledge`) | SOC, Alert rules, as a "scheduled scan" rule type beside `rule-*` |
| Metric charts (`metrics.series`) | SOC dashboard, beside `security-dashboard` |
| Scan scope and detection rules (`scan.config.get`, `scan.config.set`, `scan.rule.add`, `scan.rule.remove`, `scan.evaluate`) | Scanner, Rules |
| Saved searches with export, over semantic search (`query.save`, `query.list`, `query.delete`, `query.touch`, `query.export`, `semantic.similar`, `semantic.classify_intent`, `semantic.extract_entities`) | SOC, Hunt |
| NVD CVE feed (`SentinelCves`) | Advisories, as a second source beside GitHub advisories |

Dropped: `shield.sweep` scans every DTU on the platform, so it goes to an operator page; the Foundation Intelligence signal feeds (`intel.<feed>`) and research-access workflow (`intel.research.*`, `intel.classifier.status`, `intel.metrics`) are Concord-internal and go to Mind of Concord.

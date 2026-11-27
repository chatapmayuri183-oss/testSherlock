// ─────────────────────────────────────────────────────────────────────────────
// src/report/html-report.ts
// Builds testsherlock-output/report.html: one self-contained page
// (no internet, no libraries) that shows:
//   verdict banner → numbers → accuracy (demo runs) → one card per failure
//   (with its evidence) → flaky table → all tests
//
// `npm run publish-report` calls it with embedImages: true, so the screenshots
// are put INSIDE the page and one single file can go on GitHub Pages.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import type { Category, EvidenceBundle, FinalVerdict, TestOutcome, TriageReport } from '../types';

const esc = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const LABEL: Record<Category, string> = {
  REAL_DEFECT: 'Real defect',
  AUTOMATION_ISSUE: 'Automation issue',
  TEST_DATA_ISSUE: 'Test data issue',
  ENVIRONMENT_ISSUE: 'Environment issue',
  FLAKY: 'Flaky',
  UNKNOWN: 'Unknown',
};
const ORDER: Category[] = ['REAL_DEFECT', 'ENVIRONMENT_ISSUE', 'TEST_DATA_ISSUE', 'AUTOMATION_ISSUE', 'FLAKY', 'UNKNOWN'];
const SEVERITY_RANK = { Critical: 0, High: 1, Medium: 2, Low: 3, None: 4 } as const;

export interface ReportOptions {
  embedImages?: boolean; // screenshots as data: URLs instead of links to test-results/
  bannerHtml?: string; // extra note at the top (used for the published sample report)
}

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

export function renderHtmlReport(report: TriageReport, outputDir: string, rootDir: string, options: ReportOptions = {}): string {
  const linkTo = (p: string) => path.relative(outputDir, path.join(rootDir, p)).split(path.sep).join('/');
  // Embedded mode: read the screenshot and put it inside the page (falls back to a link if the file is gone).
  const embed = (p: string) => {
    const file = path.join(rootDir, p);
    const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
    return type && fs.existsSync(file) ? `data:${type};base64,${fs.readFileSync(file).toString('base64')}` : linkTo(p);
  };
  const artifactHref = options.embedImages ? embed : linkTo;
  const bundleFor = (v: FinalVerdict) => report.bundles.find((b) => b.testKey === v.testKey);
  const verdicts = [...report.verdicts].sort(
    (a, b) => ORDER.indexOf(a.classification) - ORDER.indexOf(b.classification) || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  );
  const { run, release } = report;
  const counts = ORDER.map((c) => ({ c, n: report.verdicts.filter((v) => v.classification === c).length })).filter((x) => x.n > 0);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>TestSherlock Report</title>
<style>${CSS}</style>
</head>
<body>
<header class="top">
  <div>
    <h1>🔍 TestSherlock</h1>
    <p class="muted">Evidence-based failure triage · ${esc(new Date(report.generatedAt).toLocaleString())}</p>
  </div>
  <dl class="meta">
    <div><dt>Profile</dt><dd>${esc(run.profile === 'none' ? 'healthy run' : `${run.profile} (faults injected)`)}</dd></div>
    <div><dt>Duration</dt><dd>${(run.durationMs / 1000).toFixed(1)} s</dd></div>
    <div><dt>Analysis</dt><dd>${report.ai.enabled ? `Rules + AI (${esc(report.ai.provider)} · ${esc(report.ai.model)})` : 'Rules only'}</dd></div>
  </dl>
</header>
${options.bannerHtml ? `<p class="note">${options.bannerHtml}</p>` : ''}
${report.ai.note ? `<p class="note">ℹ️ ${esc(report.ai.note)}</p>` : ''}

<section class="verdict ${release.decision === 'GO' ? 'go' : release.decision === 'NO-GO' ? 'nogo' : 'inconclusive'}">
  <div class="decision">${esc(release.decision)}</div>
  <div>
    <h2>Run verdict</h2>
    <ul>${release.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    ${release.warnings.length ? `<h3>Warnings</h3><ul>${release.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  </div>
</section>

<section class="stats">
  ${stat('Tests', run.totals.total)}${stat('Passed', run.totals.passed, 'ok')}${stat('Failed', run.totals.failed, 'bad')}${stat('Flaky', run.totals.flaky, 'warn')}
</section>
${counts.length ? `<p class="chips">${counts.map(({ c, n }) => `<span class="cat ${c}">${LABEL[c]}: ${n}</span>`).join(' ')}</p>` : ''}

${report.eval ? evalSection(report) : ''}

<h2 class="section">Failed &amp; flaky tests (${verdicts.length})</h2>
${verdicts.length ? verdicts.map((v) => failureCard(v, bundleFor(v), artifactHref)).join('\n') : '<p class="muted">Nothing to triage. Every test passed. 🎉</p>'}

${report.flaky.length ? flakySection(report) : ''}

<h2 class="section">All tests</h2>
<details><summary>Show all ${run.tests.length} tests</summary>
<table><thead><tr><th>Test</th><th>Project</th><th>Outcome</th><th>Attempts</th><th>Time</th></tr></thead><tbody>
${run.tests.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.project)}</td><td>${outcomeBadge(t.outcome)}</td><td>${t.attempts}</td><td>${(t.durationMs / 1000).toFixed(1)} s</td></tr>`).join('')}
</tbody></table></details>

<footer class="muted">Generated by TestSherlock · raw data: triage-report.json · evidence: run.json</footer>
</body>
</html>`;
}

function stat(label: string, value: number | string, tone = '') {
  return `<div class="stat ${tone}"><div class="num">${value}</div><div class="muted">${label}</div></div>`;
}

function outcomeBadge(o: TestOutcome) {
  return `<span class="outcome ${o}">${o}</span>`;
}

function evalSection(report: TriageReport) {
  const e = report.eval!;
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const mark = (ok: boolean) => (ok ? '<span class="ok">✔</span>' : '<span class="bad">✘</span>');
  return `<h2 class="section">Accuracy vs. injected faults</h2>
<section class="stats">
  ${stat(`Final accuracy (${e.finalCorrect}/${e.triggered})`, pct(e.finalAccuracy), 'ok')}
  ${stat(`Rules-only accuracy (${e.rulesOnlyCorrect}/${e.triggered})`, pct(e.rulesOnlyAccuracy))}
  ${stat('Tests with an injected fault', e.labelled)}
</section>
<details><summary>Show the comparison per test</summary>
<table><thead><tr><th>Test</th><th>Injected fault(s)</th><th>Expected</th><th>Final answer</th><th>Rules only</th></tr></thead><tbody>
${e.rows
  .map(
    (r) =>
      `<tr><td>${esc(r.title)}</td><td><code>${esc(r.faults.join(', '))}</code></td><td>${esc(r.expected)}</td><td>${mark(r.finalCorrect)} ${esc(r.final)}</td><td>${mark(r.rulesOnlyCorrect)} ${esc(r.rulesOnly)}</td></tr>`,
  )
  .join('')}
</tbody></table></details>`;
}

function failureCard(v: FinalVerdict, bundle: EvidenceBundle | undefined, href: (p: string) => string) {
  const cited = new Set(v.evidenceIds);
  const evidence = bundle?.evidence ?? [];
  return `<article class="card">
  <div class="card-head">
    <span class="cat ${v.classification}">${LABEL[v.classification]}</span>
    <h3>${esc(v.title)}</h3>
    <span class="tag">${esc(v.project)}</span>
  </div>
  <p class="facts">
    Confidence: <b>${esc(v.confidence)}</b>
    ${v.classification === 'REAL_DEFECT' ? ` · Severity: <b>${esc(v.severity)}</b>` : ''}
    · Decided by: <b>${v.source === 'rules' ? 'rule engine' : v.source === 'ai' ? 'AI (checked by guardrail)' : 'AI, corrected by a hard rule'}</b>
    ${v.needsReview ? ' · <span class="review">needs human review</span>' : ''}
    · Rules alone: ${esc(v.rulesOnlyClassification)}
  </p>
  <p><b>Root cause:</b> ${esc(v.rootCause)}</p>
  <p><b>Recommended action:</b> ${esc(v.recommendedAction)}</p>
  ${v.flakyCause ? `<p><b>Likely flaky cause:</b> ${esc(v.flakyCause)}</p>` : ''}
  ${v.secondaryObservations.length ? `<p><b>Also noticed:</b></p><ul>${v.secondaryObservations.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
  ${v.guardrailNotes.length ? `<div class="guard"><b>Guardrail:</b><ul>${v.guardrailNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
  <h4>Evidence <span class="muted">(★ = cited for this conclusion)</span></h4>
  <ol class="evidence">
    ${evidence
      .map(
        (e) => `<li class="${cited.has(e.id) ? 'cited' : ''}"><span class="evid">${e.id}${cited.has(e.id) ? ' ★' : ''}</span><span class="kind">${esc(e.kind)}</span> ${esc(e.summary)}${
          e.detail ? `<details><summary>details</summary><pre>${esc(e.detail)}</pre></details>` : ''
        }</li>`,
      )
      .join('')}
  </ol>
  <details><summary>Rule signals (${v.signals.length})</summary>
    ${
      v.signals.length
        ? `<table><thead><tr><th>Rule</th><th>Suggests</th><th>Strength</th><th>Evidence</th></tr></thead><tbody>${v.signals
            .map((s) => `<tr><td>${esc(s.ruleId)}</td><td>${esc(s.category)}</td><td>${esc(s.strength)}</td><td>${esc(s.evidenceIds.join(', '))}</td></tr>`)
            .join('')}</tbody></table>`
        : '<p class="muted">No rule matched.</p>'
    }
  </details>
  ${
    bundle?.artifacts.screenshot || bundle?.artifacts.trace
      ? `<div class="artifacts">
    ${bundle.artifacts.screenshot ? screenshotHtml(href(bundle.artifacts.screenshot)) : ''}
    ${bundle.artifacts.trace ? `<p class="muted">Trace: <code>npx playwright show-trace "${esc(bundle.artifacts.trace)}"</code></p>` : ''}
  </div>`
      : ''
  }
  <p class="muted small">${esc(bundle?.file ?? '')}:${bundle?.line ?? ''}</p>
</article>`;
}

// Browsers block opening data: URLs in a new tab, so embedded images aren't wrapped in a link.
function screenshotHtml(src: string) {
  const img = `<img src="${esc(src)}" alt="Screenshot at failure" loading="lazy" />`;
  return src.startsWith('data:') ? img : `<a href="${esc(src)}" target="_blank">${img}</a>`;
}

function flakySection(report: TriageReport) {
  const dot = (o: TestOutcome) => `<span class="dot ${o}" title="${o}"></span>`;
  const rows = report.flaky.filter((f) => f.label !== 'STABLE');
  return `<h2 class="section">Flaky test history <span class="muted">(${esc(report.run.profile)} runs only, oldest → newest)</span></h2>
${
  rows.length
    ? `<table><thead><tr><th>Test</th><th>History</th><th>Runs</th><th>Inconsistency</th><th>Label</th></tr></thead><tbody>
${rows.map((f) => `<tr><td>${esc(f.title)}</td><td>${f.history.map(dot).join('')}</td><td>${f.runsSeen}</td><td>${Math.round(f.inconsistency * 100)}%</td><td><span class="flaky-label ${f.label}">${f.label.replace('_', ' ')}</span></td></tr>`).join('')}
</tbody></table>`
    : `<p class="muted">All ${report.flaky.length} tests are stable across the recorded runs.</p>`
}`;
}

const CSS = `
:root{--bg:#f5f6f8;--card:#fff;--text:#1c2230;--muted:#5d6676;--border:#dfe3ea;--ok:#1b7f3b;--bad:#c62828;--warn:#b26a00;--code:#f0f2f5;--link:#1d5fd1}
@media (prefers-color-scheme: dark){:root{--bg:#12151b;--card:#1b1f27;--text:#e6e9ef;--muted:#9aa3b2;--border:#2c323d;--ok:#4cc276;--bad:#ff6b6b;--warn:#f0b44c;--code:#232833;--link:#7ab3ff}}
a{color:var(--link)}
*{box-sizing:border-box}body{margin:0 auto;max-width:1100px;padding:24px 16px 60px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
h1{margin:0;font-size:28px}h2{margin:0 0 8px}h3{margin:0}.section{margin-top:36px}.muted{color:var(--muted)}.small{font-size:12px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:16px}
.meta{display:flex;gap:20px;margin:0;flex-wrap:wrap}.meta dt{font-size:12px;color:var(--muted)}.meta dd{margin:0;font-weight:600}
.note{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:10px 14px}
.verdict{display:flex;gap:24px;align-items:flex-start;border-radius:14px;padding:20px;margin:16px 0;border:2px solid}
.verdict ul{margin:4px 0 8px;padding-left:20px}.verdict h3{font-size:14px;margin-top:8px}
.decision{font-size:34px;font-weight:800;min-width:190px}
.go{border-color:var(--ok)}.go .decision{color:var(--ok)}.nogo{border-color:var(--bad)}.nogo .decision{color:var(--bad)}.inconclusive{border-color:var(--warn)}.inconclusive .decision{color:var(--warn)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:12px 0}
.stat{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px}.num{font-size:28px;font-weight:800}
.stat.ok .num,.ok{color:var(--ok)}.stat.bad .num,.bad{color:var(--bad)}.stat.warn .num{color:var(--warn)}
.chips{display:flex;gap:8px;flex-wrap:wrap}
.cat{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;color:#fff;white-space:nowrap}
.REAL_DEFECT{background:#c62828}.ENVIRONMENT_ISSUE{background:#6a3fb5}.TEST_DATA_ISSUE{background:#a85f00}.AUTOMATION_ISSUE{background:#1f5fbf}.FLAKY{background:#00796b}.UNKNOWN{background:#5f6b7a}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px;margin:14px 0}
.card-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.tag{font-size:12px;border:1px solid var(--border);border-radius:6px;padding:1px 6px;color:var(--muted)}
.facts{color:var(--muted);font-size:14px}.facts b{color:var(--text)}.review{color:var(--warn);font-weight:700}
.guard{border-left:4px solid var(--warn);padding:6px 12px;margin:10px 0;background:var(--code);border-radius:6px}.guard ul{margin:4px 0;padding-left:18px}
h4{margin:14px 0 6px}.evidence{list-style:none;padding:0;margin:0}.evidence li{padding:6px 8px;border-radius:8px;margin:3px 0;word-break:break-word}
.evidence li.cited{background:var(--code);outline:1px solid var(--border)}.evid{font-weight:800;margin-right:8px;font-family:ui-monospace,Consolas,monospace}
.kind{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-right:6px}
.evidence details{margin:2px 0 0 0}.evidence summary{font-size:12px}
pre{background:var(--code);padding:10px;border-radius:8px;overflow:auto;white-space:pre-wrap;font-size:12.5px;max-height:360px}
code{background:var(--code);padding:1px 5px;border-radius:4px;font-size:12.5px}
details{margin:6px 0}summary{cursor:pointer;color:var(--muted)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--border);border-radius:10px;overflow:hidden;font-size:14px;margin:8px 0}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}th{font-size:12px;color:var(--muted);text-transform:uppercase}
.artifacts img{max-width:320px;width:100%;border:1px solid var(--border);border-radius:8px;margin-top:8px}
.outcome{font-weight:700}.outcome.passed{color:var(--ok)}.outcome.failed{color:var(--bad)}.outcome.flaky{color:var(--warn)}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:3px}.dot.passed{background:var(--ok)}.dot.failed{background:var(--bad)}.dot.flaky{background:var(--warn)}.dot.skipped{background:var(--muted)}
.flaky-label{font-weight:700}.flaky-label.HIGHLY_FLAKY{color:var(--bad)}.flaky-label.POTENTIALLY_FLAKY{color:var(--warn)}
footer{margin-top:40px;font-size:13px}
@media (max-width:640px){.verdict{flex-direction:column}.decision{min-width:0}}
`;

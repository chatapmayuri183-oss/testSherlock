// ─────────────────────────────────────────────────────────────────────────────
// src/cli.ts
// The TestSherlock command line. npm scripts call it (see package.json):
//
//   npm run demo     → run the tests WITH faults injected, then triage
//   npm run triage   → analyse the last run (testsherlock-output/run.json)
//   npm run eval     → show how accurate the last triage was (demo runs only)
//   npm run report   → open the HTML report in your browser
//   npm run publish-report → copy the last report into docs/sample-report/
//                            (one file, screenshots inside) for GitHub Pages
//
// Flow of `triage`:
//   run.json → rules + AI (Groq, Gemini or Claude) + guardrail (src/ai/analyzer.ts)
//            → flaky stats (src/flaky/history.ts)
//            → GO / NO-GO / INCONCLUSIVE (src/verdict/release-verdict.ts)
//            → accuracy check (src/eval/score.ts)
//            → triage-report.json + report.html (src/report/html-report.ts)
// ─────────────────────────────────────────────────────────────────────────────

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeAll } from './ai/analyzer';
import { createModelCaller } from './ai/providers';
import { config } from './config';
import { scoreRun } from './eval/score';
import { computeFlakyStats, readHistory } from './flaky/history';
import { renderHtmlReport } from './report/html-report';
import type { Category, FinalVerdict, RunFile, TriageReport } from './types';
import { decideRelease } from './verdict/release-verdict';

// ── tiny colour helpers (no extra library needed) ──
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (s: string) => (useColor ? `\u001b[${code}m${s}\u001b[0m` : s);
const bold = paint(1), dim = paint(2), red = paint(31), green = paint(32), yellow = paint(33), cyan = paint(36);
const categoryColor: Record<Category, (s: string) => string> = {
  REAL_DEFECT: red,
  ENVIRONMENT_ISSUE: paint(35),
  TEST_DATA_ISSUE: yellow,
  AUTOMATION_ISSUE: cyan,
  FLAKY: paint(34),
  UNKNOWN: dim,
};

const OUT = (file: string) => path.join(config.outputDir, file);

async function main() {
  const [command = 'help', ...args] = process.argv.slice(2);
  switch (command) {
    case 'demo':
      return demo(args);
    case 'triage':
      return triage(args);
    case 'eval':
      return printEval();
    case 'open':
      return openReport();
    case 'publish':
      return publishReport(args);
    default:
      return printHelp();
  }
}

// ── npm run demo ────────────────────────────────────────────────────────────
async function demo(args: string[]) {
  console.log(bold('\n▶ Running the tests with faults injected (FAULT_PROFILE=demo)…'));
  console.log(dim("  Red failures below are EXPECTED. That's the point of the demo.\n"));
  const result = spawnSync('npx playwright test', {
    stdio: 'inherit',
    shell: true,
    cwd: config.root,
    env: { ...process.env, FAULT_PROFILE: 'demo' },
  });
  if (result.error) throw result.error;
  await triage(args);
}

// ── npm run triage ──────────────────────────────────────────────────────────
async function triage(args: string[]) {
  if (!fs.existsSync(OUT('run.json'))) {
    console.error(red('No testsherlock-output/run.json yet. Run `npm test` or `npm run demo` first.'));
    process.exit(1);
  }
  const run: RunFile = JSON.parse(fs.readFileSync(OUT('run.json'), 'utf8'));
  const { bundles, ...runInfo } = run;

  console.log(bold('\n🔍 TestSherlock triage'));
  console.log(
    `   Run: ${run.totals.total} tests · ${green(`${run.totals.passed} passed`)} · ${red(`${run.totals.failed} failed`)} · ${yellow(`${run.totals.flaky} flaky`)} · profile: ${run.profile}`,
  );
  console.log(config.aiEnabled ? `   AI: on (${config.provider} · ${config.model}, effort ${config.effort})` : `   AI: off. ${config.aiDisabledReason}`);
  if (config.aiEnabled && config.provider !== 'claude' && bundles.length) {
    const limit = config.provider === 'groq' ? 'Groq free tier allows ~8K tokens per minute' : 'Gemini free tier allows only a few calls per minute';
    console.log(dim(`   ${limit}, so this can take a few minutes. That's normal.`));
  }
  if (bundles.length) console.log(dim(`   Analysing ${bundles.length} failed/flaky test(s)…\n`));

  // 1. Rules + AI + guardrail for every failed test (provider chosen in src/ai/providers.ts)
  const caller = createModelCaller((message) => console.log(dim(`   ⏳ ${message}`)));
  const { verdicts, aiNote } = await analyzeAll(bundles, caller, (v, i) => {
    console.log(`   [${String(i + 1).padStart(2)}/${bundles.length}] ${categoryColor[v.classification](v.classification.padEnd(17))} ${v.title}`);
  });

  // 2. Flaky stats, 3. release verdict, 4. accuracy (demo runs only)
  const flaky = computeFlakyStats(readHistory(), run.profile);
  const release = decideRelease(run, verdicts);
  const evalResult = scoreRun(run.profile, run.tests, verdicts);

  const report: TriageReport = {
    generatedAt: new Date().toISOString(),
    run: runInfo,
    ai: {
      enabled: config.aiEnabled,
      provider: config.aiEnabled ? config.provider : null,
      model: config.aiEnabled ? config.model : null,
      note: !config.aiEnabled ? config.aiDisabledReason : aiNote ? `AI stopped part-way (${aiNote}); remaining tests used the rule engine.` : '',
    },
    bundles,
    verdicts,
    release,
    flaky,
    eval: evalResult,
  };

  // 5. Write the outputs
  fs.writeFileSync(OUT('triage-report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(OUT('report.html'), renderHtmlReport(report, config.outputDir, config.root));

  printSummary(report);
  writeGithubSummary(report);

  if (args.includes('--strict') && release.decision === 'NO-GO') process.exit(1);
}

function printSummary(report: TriageReport) {
  const { release, verdicts } = report;
  if (verdicts.length) {
    console.log(bold('\n   Category          Conf.   Severity  Decided by  Test'));
    for (const v of verdicts) {
      console.log(
        `   ${categoryColor[v.classification](v.classification.padEnd(17))} ${v.confidence.padEnd(7)} ${v.severity.padEnd(9)} ${v.source.padEnd(11)} ${v.title}${v.needsReview ? yellow('  (review)') : ''}`,
      );
    }
  }

  const color = release.decision === 'GO' ? green : release.decision === 'NO-GO' ? red : yellow;
  console.log(`\n   ${bold('Run verdict:')} ${bold(color(release.decision))}`);
  for (const r of release.reasons) console.log(`   • ${r}`);
  for (const w of release.warnings) console.log(yellow(`   ⚠ ${w}`));

  if (report.eval) {
    const e = report.eval;
    console.log(
      `\n   ${bold('Accuracy vs injected faults:')} final ${e.finalCorrect}/${e.triggered} (${Math.round(e.finalAccuracy * 100)}%) · rules only ${e.rulesOnlyCorrect}/${e.triggered} (${Math.round(e.rulesOnlyAccuracy * 100)}%)   → details: npm run eval`,
    );
  }
  console.log(`\n   📄 Report: ${cyan('testsherlock-output/report.html')}  (open it with: npm run report)\n`);
}

// In GitHub Actions, also show the verdict on the workflow summary page.
function writeGithubSummary(report: TriageReport) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const lines = [
    `## 🔍 TestSherlock: ${report.release.decision}`,
    '',
    ...report.release.reasons.map((r) => `- ${r}`),
    ...report.release.warnings.map((w) => `- ⚠️ ${w}`),
    '',
    '| Category | Confidence | Severity | Test |',
    '|---|---|---|---|',
    ...report.verdicts.map((v: FinalVerdict) => `| ${v.classification} | ${v.confidence} | ${v.severity} | ${v.title} |`),
    '',
    report.eval
      ? `**Accuracy vs injected faults:** final ${report.eval.finalCorrect}/${report.eval.triggered} · rules only ${report.eval.rulesOnlyCorrect}/${report.eval.triggered}`
      : '',
    `_AI: ${report.ai.enabled ? `${report.ai.provider} · ${report.ai.model}` : 'off (rules only)'}_`,
  ];
  fs.appendFileSync(file, lines.join('\n') + '\n');
}

// ── npm run eval ────────────────────────────────────────────────────────────
function printEval() {
  if (!fs.existsSync(OUT('triage-report.json'))) {
    console.error(red('No triage yet. Run `npm run demo` first.'));
    process.exit(1);
  }
  const report: TriageReport = JSON.parse(fs.readFileSync(OUT('triage-report.json'), 'utf8'));
  if (!report.eval) {
    console.log(yellow('The last triage was a healthy run (no injected faults), so there is nothing to score. Run `npm run demo`.'));
    return;
  }
  const e = report.eval;
  const mark = (ok: boolean) => (ok ? green('✔') : red('✘'));
  console.log(bold(`\n📏 Accuracy vs injected faults (profile: ${e.profile})\n`));
  console.log(bold('   Expected           Final               Rules only          Test'));
  for (const r of e.rows) {
    console.log(`   ${r.expected.padEnd(18)} ${mark(r.finalCorrect)} ${r.final.padEnd(17)} ${mark(r.rulesOnlyCorrect)} ${r.rulesOnly.padEnd(17)} ${r.title}`);
  }
  console.log(`\n   Tests with an injected fault: ${e.labelled}, of which failed or were flaky: ${e.triggered}`);
  console.log(`   Final answer (rules + ${report.ai.enabled ? 'AI' : 'no AI'}): ${bold(`${e.finalCorrect}/${e.triggered}`)} correct (${Math.round(e.finalAccuracy * 100)}%)`);
  console.log(`   Rule engine alone:          ${bold(`${e.rulesOnlyCorrect}/${e.triggered}`)} correct (${Math.round(e.rulesOnlyAccuracy * 100)}%)\n`);
}

// ── npm run report ──────────────────────────────────────────────────────────
function openReport() {
  const file = OUT('report.html');
  if (!fs.existsSync(file)) {
    console.error(red('No report yet. Run `npm run demo` or `npm run triage` first.'));
    process.exit(1);
  }
  const command = process.platform === 'win32' ? `start "" "${file}"` : process.platform === 'darwin' ? `open "${file}"` : `xdg-open "${file}"`;
  spawnSync(command, { shell: true, stdio: 'ignore' });
  console.log(`Opened ${file}`);
}

// ── npm run publish-report ──────────────────────────────────────────────────
// Writes the last triage as ONE self-contained page (screenshots embedded) to
// docs/sample-report/index.html. GitHub Pages serves the docs/ folder, so after
// a push the report is online. Only demo data is in it (fake app, secrets redacted).
function publishReport(args: string[]) {
  if (!fs.existsSync(OUT('triage-report.json'))) {
    console.error(red('No triage yet. Run `npm run demo` first.'));
    process.exit(1);
  }
  const report: TriageReport = JSON.parse(fs.readFileSync(OUT('triage-report.json'), 'utf8'));
  const targetDir = path.resolve(config.root, args[0] ?? 'docs/sample-report');
  const repoUrl = readRepoUrl();
  const when = new Date(report.generatedAt).toISOString().slice(0, 10);
  const banner =
    `📌 Sample report from a TestSherlock demo run on ${when}: the DemoMart demo app with faults injected on purpose (all data is fake). ` +
    `Screenshots are included; Playwright traces are not.` +
    (repoUrl ? ` Source code: <a href="${repoUrl}">${repoUrl.replace('https://', '')}</a>` : '');

  fs.mkdirSync(targetDir, { recursive: true });
  const html = renderHtmlReport(report, targetDir, config.root, { embedImages: true, bannerHtml: banner });
  const file = path.join(targetDir, 'index.html');
  fs.writeFileSync(file, html);
  console.log(green(`\n✔ Wrote ${path.relative(config.root, file)} (${Math.round(html.length / 1024)} KB, ${report.ai.enabled ? `AI: ${report.ai.provider}` : 'rules only'})`));
  console.log(dim('  Commit and push it; GitHub Pages (Settings → Pages → main /docs) serves it.\n'));
}

// The GitHub link from package.json ("repository"), without ".git".
function readRepoUrl(): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(config.root, 'package.json'), 'utf8'));
  const url: string = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? '');
  return url.replace(/^git\+/, '').replace(/\.git$/, '');
}

function printHelp() {
  console.log(`
TestSherlock: evidence-based AI failure triage for Playwright

  npm test          Run the healthy test suite (everything should pass)
  npm run demo      Run the tests WITH injected faults, then triage the failures
  npm run triage    Analyse the most recent run (testsherlock-output/run.json)
  npm run eval      Show accuracy of the last triage vs. the injected faults
  npm run report    Open testsherlock-output/report.html
  npm run publish-report   Save the last report as docs/sample-report/index.html (for GitHub Pages)
  npm run app      Start the DemoMart demo app at http://localhost:3210

Flags:  --strict   (triage/demo) exit with code 1 when the verdict is NO-GO
`);
}

main().catch((error) => {
  console.error(red(`TestSherlock failed: ${(error as Error).stack ?? error}`));
  process.exit(1);
});

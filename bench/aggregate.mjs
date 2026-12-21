import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeFile } from './score.mjs';

const round1 = (value) => Math.round(value * 10) / 10;
const fmtPct = (value) => `${round1(value).toFixed(1)}%`;
const fmtNum = (value) => round1(value).toFixed(1);

// One table drives the buckets, the finalized summary, and the scoreboard rows.
// kind 'percent' counts reports where count() is true; kind 'mean' averages count().
const METRICS = [
  { key: 'bannedFree', label: 'Banned-intensifier-free', kind: 'percent', count: (r) => r.banned.length === 0 },
  { key: 'hedgeFree', label: 'Hedge-free', kind: 'percent', count: (r) => r.hedge.length === 0 },
  { key: 'noLongSentences', label: 'Sentences ≤25 words', kind: 'percent', count: (r) => r.longSentences === 0 },
  { key: 'fullyCompliant', label: 'Fully compliant', kind: 'percent', count: (r) => r.compliant },
  { key: 'passiveHits', label: 'Mean passive hits', kind: 'mean', count: (r) => r.passiveCount },
  { key: 'words', label: 'Mean words', kind: 'mean', count: (r) => r.words },
  { key: 'nextStep', label: 'Next-step present', kind: 'percent', count: (r) => r.nextStep },
  { key: 'listOver5Free', label: 'List blocks ≤5', kind: 'percent', count: (r) => r.listOver5 === 0 },
  { key: 'preambleCloserFree', label: 'Preamble-closer-free', kind: 'percent', count: (r) => r.preambleClosers.length === 0 },
  { key: 'emDashFree', label: 'Em-dash-free', kind: 'percent', count: (r) => r.emDash === 0 },
  { key: 'transitionOpenerFree', label: 'Transition-opener-free', kind: 'percent', count: (r) => r.transitionOpeners.length === 0 },
  { key: 'repeatedOpenerFree', label: 'Repeated-opener-free', kind: 'percent', count: (r) => r.repeatedOpeners.length === 0 },
  { key: 'jargonFree', label: 'Jargon-free', kind: 'percent', count: (r) => r.jargon.length === 0 },
  { key: 'decorativeAdjectiveFree', label: 'Decorative-adjective-free', kind: 'percent', count: (r) => r.decorativeAdjectives.length === 0 },
  { key: 'googleStyleFree', label: 'Google-style-free', kind: 'percent', count: (r) => r.googleStyle.length === 0 },
];

// One row per rulebook item. Rules that govern docs or steps only count on the
// probes where they apply, so their denominator is smaller than the probe count.
const ALL_KINDS = ['commit', 'explain', 'instructions', 'docs'];
const DOC_KINDS = ['instructions', 'docs'];
const CONTENT_KINDS = ['explain', 'instructions', 'docs'];

const probeKind = (probe) => {
  const name = String(probe || '').toLowerCase();
  if (name.startsWith('commit-msg')) return 'commit';
  if (/^(?:readme|docs?|install)/.test(name)) return 'docs';
  if (/^(?:git-undo|postgres|how-to|steps)/.test(name)) return 'instructions';
  return 'explain';
};

const ruleMetric = (id, label, applies, pass = (report) => report.rules[id]) => ({
  key: `rule${id}`,
  label: `R${id} ${label}`,
  kind: 'percent',
  id,
  applies,
  count: (report) => report.rules[id],
  pass,
});

const RULES = [
  ruleMetric('1', 'Active voice', ALL_KINDS),
  ruleMetric('2', 'Second person', DOC_KINDS),
  ruleMetric('3', 'Present tense', ALL_KINDS),
  ruleMetric('4', 'Short sentences', ALL_KINDS),
  ruleMetric('5', 'One action per step', DOC_KINDS),
  ruleMetric('6', 'Imperative steps', DOC_KINDS),
  ruleMetric('7', 'Must requirements', ALL_KINDS),
  ruleMetric('8', 'Terms defined', ALL_KINDS),
  ruleMetric('9', 'One term per concept', ALL_KINDS),
  ruleMetric('10', 'No vague intensifiers', ALL_KINDS),
  ruleMetric('11', 'Lists over walls', ALL_KINDS),
  ruleMetric('12a', 'Conclusion first', ALL_KINDS),
  ruleMetric('12b', 'Prerequisites first', DOC_KINDS),
  ruleMetric('13', 'Examples present', CONTENT_KINDS),
  ruleMetric('14', 'Backticked code', ALL_KINDS),
  ruleMetric('15', 'Concrete wording', ALL_KINDS),
  // Rule 16 applies to replies to the user. Documentation must omit the line.
  ruleMetric('16', 'Next line', ALL_KINDS, (report, kind) =>
    kind === 'docs' ? !report.nextStep : report.nextStep),
  ruleMetric('17', 'No em dash', ALL_KINDS),
  ruleMetric('18', 'Google style', ALL_KINDS),
  ruleMetric('19', 'No hard wrap', ALL_KINDS),
];

const outName = (metric) =>
  metric.kind === 'mean'
    ? `mean${metric.key[0].toUpperCase()}${metric.key.slice(1)}`
    : `${metric.key}Pct`;

const collectTxtFiles = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return collectTxtFiles(full);
      }
      return entry.isFile() && entry.name.endsWith('.txt') ? [full] : [];
    })
    .sort();

const probeName = (file) => path.basename(file).replace(/-\d+\.txt$/, '');

const emptyBucket = () => ({
  n: 0,
  ...Object.fromEntries(METRICS.map((m) => [m.key, 0])),
  ...Object.fromEntries(RULES.map((m) => [m.key, 0])),
  applicable: Object.fromEntries(RULES.map((m) => [m.key, 0])),
});

const addReport = (bucket, report, probe) => {
  bucket.n += 1;
  for (const metric of METRICS) {
    const value = metric.count(report);
    bucket[metric.key] += metric.kind === 'mean' ? value : value ? 1 : 0;
  }
  const kind = probeKind(probe);
  for (const metric of RULES) {
    if (!metric.applies.includes(kind)) continue;
    bucket.applicable[metric.key] += 1;
    if (metric.pass(report, kind)) bucket[metric.key] += 1;
  }
};

const finalizeBucket = (bucket) => ({
  n: bucket.n,
  ...Object.fromEntries(
    METRICS.map((metric) => [
      outName(metric),
      bucket.n
        ? round1(
            metric.kind === 'mean'
              ? bucket[metric.key] / bucket.n
              : (bucket[metric.key] / bucket.n) * 100,
          )
        : 0,
    ]),
  ),
  ...Object.fromEntries(
    RULES.map((metric) => {
      const applicable = bucket.applicable[metric.key];
      return [outName(metric), applicable ? round1((bucket[metric.key] / applicable) * 100) : 0];
    }),
  ),
});

const makeRow = (metric, summary) => ({
  rule: metric.label,
  control: summary.control[outName(metric)],
  treatment: summary.treatment[outName(metric)],
  deltaPts: round1(summary.treatment[outName(metric)] - summary.control[outName(metric)]),
  kind: metric.kind,
});

const aggregate = (runsDir) => {
  const files = collectTxtFiles(runsDir);
  const reports = files.map(analyzeFile);

  const byCondition = {
    control: emptyBucket(),
    treatment: emptyBucket(),
  };
  const byProbe = new Map();

  for (const report of reports) {
    const condition = path.basename(path.dirname(report.file));
    const probe = probeName(report.file);
    if (!byCondition[condition]) {
      byCondition[condition] = emptyBucket();
    }
    addReport(byCondition[condition], report, probe);

    if (!byProbe.has(probe)) {
      byProbe.set(probe, {
        control: emptyBucket(),
        treatment: emptyBucket(),
      });
    }
    addReport(byProbe.get(probe)[condition], report, probe);
  }

  const summary = {
    control: finalizeBucket(byCondition.control),
    treatment: finalizeBucket(byCondition.treatment),
  };

  const probes = Object.fromEntries(
    [...byProbe.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([probe, buckets]) => [probe, {
      control: finalizeBucket(buckets.control),
      treatment: finalizeBucket(buckets.treatment),
    }]),
  );

  const rows = [
    ...METRICS.map((metric) => makeRow(metric, summary)),
    ...RULES.map((metric) => makeRow(metric, summary)),
  ];

  const results = {
    runsDir,
    generatedAt: new Date().toISOString(),
    summary,
    byProbe: probes,
    rows,
  };

  fs.writeFileSync(path.join(runsDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);

  const scoreboard = [
    '| Rule | Control % | Treatment % | Delta (pts) |',
    '| --- | ---: | ---: | ---: |',
    ...rows.map((row) => `| ${row.rule} | ${row.kind === 'percent' ? fmtPct(row.control) : fmtNum(row.control)} | ${row.kind === 'percent' ? fmtPct(row.treatment) : fmtNum(row.treatment)} | ${fmtNum(row.deltaPts)} |`),
  ].join('\n');

  fs.writeFileSync(path.join(runsDir, 'scoreboard.md'), `${scoreboard}\n`);
  console.log(scoreboard);
  return results;
};

const main = () => {
  const [runsDir] = process.argv.slice(2);
  if (!runsDir) {
    console.error('usage: node aggregate.mjs <runs-dir>');
    process.exit(1);
  }
  aggregate(path.resolve(runsDir));
};

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] ?? '')) {
  main();
}

export { aggregate };

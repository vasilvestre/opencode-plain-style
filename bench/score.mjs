import fs from 'node:fs';
import path from 'node:path';

const BANNED = ['very', 'really', 'quite', 'just', 'simply', 'actually', 'basically', 'obviously'];
const HEDGE = ['should', 'may', 'might'];
const PASSIVE = /\b(is|are|was|were|be|been|being)\s+[a-z]+(ed|en)\b/gi;
const ANSI = /\x1b\[[0-9;]*m/g;
const CODE_FENCE = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]*`/g;
const URL_RE = /https?:\/\/\S+/g;
const SENTENCE = /[^.!?]+[.!?]+/g;
const LIST_ITEM = /^\s*(?:[-*]|\d+\.)\s/;
const NUMBERED_ITEM = /^\s*\d+\.\s/;
const PREAMBLE = /^(Great question|Sure[,.!]|Let me|I'll|Looking at)/i;
const CLOSER = /(Let me know|Hope this helps|Happy to clarify|Feel free)/i;
const TRANSITION = /^(Additionally|Furthermore|Moreover|In addition|Notably)\b/i;
const JARGON = ['leverage', 'utilize', 'methodology', 'functionality'];
const DECORATIVE = ['robust', 'comprehensive', 'seamless', 'vibrant', 'dynamic', 'meticulous'];
const GOOGLE_STYLE = [
  ['please', /\bplease\b/i],
  ['etc', /\betc\b/],
  ['and so on', /\band so on\b/i],
];
const SECOND_PERSON = /\byou(?:r|rs|'re|'ll|'ve|'d)?\b/gi;
const FUTURE_TENSE = /\b(?:will|shall)\s+[a-z]+|\b(?:is|are|am)\s+going\s+to\s+[a-z]+/gi;
const NEXT_LINE = /^[ \t]*(?:>\s*)?(?:\*\*)?Next:(?:\*\*)?(?:[ \t]+\S.*|[ \t]*)$/im;
const VAGUE = [
  ['appropriately', /\bappropriately\b/i],
  ['properly', /\bproperly\b/i],
  ['as needed', /\bas needed\b/i],
  ['as appropriate', /\bas appropriate\b/i],
  ['if necessary', /\bif necessary\b/i],
  ['various', /\bvarious\b/i],
  ['somehow', /\bsomehow\b/i],
];

// Deterministic proxies for the rulebook checks that are hard to score exactly.
// Each list is calibrated on the bench probes; update it when a probe exposes a
// false positive or a missed violation.
const ACTION_VERBS = new Set([
  'add', 'build', 'call', 'change', 'check', 'choose', 'click', 'close', 'configure',
  'connect', 'copy', 'create', 'delete', 'disable', 'download', 'edit', 'enable',
  'ensure', 'export', 'find', 'get', 'import', 'install', 'let', 'log', 'make',
  'move', 'open', 'pass', 'pick', 'put', 'read', 'register', 'remove', 'rename',
  'replace', 'restart', 'return', 'run', 'save', 'select', 'set', 'show', 'start',
  'stop', 'test', 'update', 'use', 'verify', 'write',
]);
const ACRONYM_ALLOW = new Set([
  'AI', 'API', 'CD', 'CDN', 'CI', 'CLI', 'CPU', 'CS', 'CSS', 'CSV', 'DB', 'DNS', 'ENV',
  'EOF', 'FAQ', 'FIXME', 'FS', 'GUID', 'HEAD', 'HTML', 'HTTP', 'HTTPS', 'ID', 'IO', 'ISO',
  'JS', 'JSON', 'JWT', 'LLM', 'LRU', 'MCP', 'ML', 'NPM', 'OK', 'ORM', 'OS', 'PATH',
  'PDF', 'PID', 'PNPM', 'PR', 'RAM', 'REST', 'SDK', 'SH', 'SQL', 'SSH', 'SSL',
  'TCP', 'TLS', 'TODO', 'TOML', 'TS', 'TTL', 'TTY', 'UDP', 'UI', 'URI', 'URL', 'USB',
  'UTF', 'UUID', 'UX', 'WAL', 'WSL', 'XML', 'YAML',
]);
const SYNONYM_GROUPS = [
  ['workspace', 'project'],
  ['repo', 'repository'],
  ['folder', 'directory'],
  ['config', 'configuration'],
  ['env', 'environment'],
  ['app', 'application'],
  ['db', 'database'],
  ['docs', 'documentation'],
  ['auth', 'authentication'],
];
const CODE_EXTENSIONS = 'js|mjs|cjs|ts|tsx|jsx|json|md|yml|yaml|toml|env|sql|txt|sh|py|go|rs|php|css|html|lock';
const BARE_COMMAND = new RegExp(
  [
    'npm\\s+(?:install|uninstall|update|run|test|init|publish|version|view|ci|exec|start|build|pack|login|logout|ls|outdated|audit|why)',
    'npx\\s+\\S+',
    '(?:yarn|pnpm|bun)\\s+(?:add|install|run|test|init|build|start)',
    'git\\s+(?:add|branch|checkout|clone|commit|diff|fetch|log|merge|pull|push|rebase|reset|restore|revert|show|status|stash|tag|config|remote|init|rm|mv|clean|blame|bisect|cherry-pick|reflog|switch|worktree)',
    'docker\\s+[a-z][\\w-]*',
    'psql\\s+\\S+',
    'curl\\s+\\S+',
    'node\\s+(?:--?[\\w-]+|[\\w./-]+\\.(?:js|mjs|cjs))',
    'python3?\\s+[\\w./-]+',
    'pip3?\\s+(?:install|uninstall|list|show)',
    'cargo\\s+[a-z][\\w-]*',
    'sudo\\s+[a-z][\\w-]*',
    'apt(?:-get)?\\s+[a-z][\\w-]*',
    'brew\\s+[a-z][\\w-]*',
    'mkdir\\s+\\S+',
    'chmod\\s+\\S+',
    'systemctl\\s+[a-z][\\w-]*',
    'opencode\\s+[a-z][\\w-]*',
  ].join('|'),
);

const stripAnsi = (text) => text.replace(ANSI, '');
// A docs answer sometimes wraps its whole body in a ```markdown fence.
// Drop fence markers and strip inner code blocks, but keep the prose body.
const stripCodeFences = (text) => {
  const out = [];
  let codeMarker = null;
  let markdownWrapper = false;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(`{3,}|~{3,})\s*([^`\s]*)?/);
    if (codeMarker) {
      if (match && match[1][0] === codeMarker) codeMarker = null;
      continue;
    }
    if (match) {
      const info = (match[2] || '').toLowerCase();
      const atTop = out.every((line) => !line.trim());
      if (/^markdown?$/.test(info) || (atTop && !info && !markdownWrapper)) {
        markdownWrapper = true;
        continue;
      }
      if (markdownWrapper && !info) {
        markdownWrapper = false;
        continue;
      }
      codeMarker = match[1][0];
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
};
const stripInlineCode = (text) => text.replace(INLINE_CODE, '');
const stripUrls = (text) => text.replace(URL_RE, ' ');
const cleanText = (text) => stripAnsi(stripCodeFences(text));
const isProseLine = (line) => !/^(?:[-*]|\d+\.|#|>|```)/.test(line.trimStart());
const countWords = (text) => (text.match(/\b[\p{L}\p{N}'-]+\b/gu) || []).length;

const sentenceFragments = (text) =>
  cleanText(text)
    .split(/\r?\n/)
    .flatMap((line) => (isProseLine(line) ? line.match(SENTENCE) || [] : []));

const uniqueMatches = (text, words) => {
  const hits = [];
  for (const word of words) {
    if (new RegExp(`\\b${word}\\b`, 'gi').test(text)) {
      hits.push(word);
    }
  }
  return hits;
};

const listBlocksOver5 = (body) => {
  let blocks = 0;
  let run = 0;
  for (const line of body.split(/\r?\n/)) {
    if (LIST_ITEM.test(line)) {
      run += 1;
    } else {
      if (run > 5) blocks += 1;
      run = 0;
    }
  }
  return run > 5 ? blocks + 1 : blocks;
};

const preambleClosers = (text, sentences) => {
  const hits = [];
  const firstProse = cleanText(text)
    .split(/\r?\n/)
    .find((line) => line.trim() && isProseLine(line));
  const opener = firstProse?.trimStart().match(PREAMBLE);
  if (opener) hits.push(opener[1]);
  for (const sentence of sentences) {
    if (CLOSER.test(sentence)) hits.push(sentence.replace(/[.!?]+$/, '').trim());
  }
  return hits;
};

const firstWord = (sentence) => (sentence.trim().match(/\S+/) || [''])[0];

const repeatedOpeners = (sentences) => {
  const hits = [];
  for (let i = 1; i < sentences.length; i += 1) {
    const prev = firstWord(sentences[i - 1]);
    if (prev && prev.toLowerCase() === firstWord(sentences[i]).toLowerCase()) {
      hits.push(prev);
    }
  }
  return hits;
};

const listLines = (body) => body.split(/\r?\n/).filter((line) => LIST_ITEM.test(line));

const cleanListItem = (line) =>
  stripInlineCode(line.replace(LIST_ITEM, ''))
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .trim();

const isNumberedItem = (line) => /^\s*\d+[.)]\s/.test(line);

// A step is a numbered item or a short bullet that starts with an action verb.
// Long explanatory bullets are notes, not steps, so they do not count.
const stepLines = (body) =>
  listLines(body).filter((line) => {
    if (isNumberedItem(line)) return true;
    const item = cleanListItem(line);
    const word = (item.match(/^[A-Za-z]+/) || [''])[0].toLowerCase();
    return ACTION_VERBS.has(word) && item.length <= 160;
  });

const hasActionVerb = (text) =>
  (text.toLowerCase().match(/\b[a-z]+\b/g) || []).some((word) => ACTION_VERBS.has(word));

const multiActionSteps = (body) => {
  const hits = [];
  for (const line of stepLines(body)) {
    const item = cleanListItem(line);
    const parts = item.split(/\b(?:and then|and|then)\b/i);
    if (parts.length < 2) continue;
    const before = parts.slice(0, -1).some((part) => hasActionVerb(part));
    const after = parts.slice(1).some((part) => hasActionVerb(part));
    if (before && after) hits.push(item);
  }
  return hits;
};

const nonImperativeSteps = (body) => {
  const hits = [];
  for (const line of listLines(body)) {
    const item = cleanListItem(line);
    if (/^(?:[A-Za-z]+ing\b|You\b|To\s+[a-z]+\b)/i.test(item)) hits.push(item);
  }
  return hits;
};

const findFirstStepLine = (lines) =>
  lines.findIndex((line) => {
    if (!LIST_ITEM.test(line)) return false;
    const item = cleanListItem(line);
    const word = (item.match(/^[A-Za-z]+/) || [''])[0].toLowerCase();
    return ACTION_VERBS.has(word);
  });

const prerequisitesAfterSteps = (body) => {
  const lines = body.split(/\r?\n/);
  const stepIndex = findFirstStepLine(lines);
  if (stepIndex === -1) return [];
  const hits = [];
  for (let i = stepIndex + 1; i < lines.length; i += 1) {
    if (/\b(?:prerequisites?|requirements?|requires?|before you|you need|must have)\b/i.test(lines[i])) {
      hits.push(lines[i].trim());
    }
  }
  return hits;
};

const undefinedAcronyms = (text) => {
  const clean = stripUrls(stripInlineCode(cleanText(text)));
  const seen = new Set();
  const hits = [];
  for (const match of clean.matchAll(/\b[A-Z]{2,6}s?\b/g)) {
    const token = match[0];
    const base = token.replace(/s$/, '');
    if (ACRONYM_ALLOW.has(base) || seen.has(base)) continue;
    seen.add(base);
    const before = clean.slice(Math.max(0, match.index - 80), match.index);
    const after = clean.slice(match.index + token.length, match.index + token.length + 100);
    const definedBefore = /[A-Z][A-Za-z-]+(?:\s+[A-Za-z-]+){1,5}\s*\($/.test(before);
    const definedAfter = /^\s*\([^)]{4,}\)/.test(after);
    if (!definedBefore && !definedAfter) hits.push(base);
  }
  return hits;
};

const mixedTerms = (text) => {
  const clean = stripUrls(stripInlineCode(cleanText(text)));
  const hits = [];
  for (const group of SYNONYM_GROUPS) {
    const present = group.filter((term) => new RegExp(`\\b${term}\\b`, 'i').test(clean));
    if (present.length > 1) hits.push(present.join('/'));
  }
  return hits;
};

const wallParagraphs = (body) => {
  const hits = [];
  for (const block of body.split(/\n\s*\n/)) {
    if (!block.trim()) continue;
    const prose = block
      .split(/\r?\n/)
      .filter((line) => line.trim() && isProseLine(line) && !/^\s*\|/.test(line))
      .join(' ');
    if (!prose) continue;
    const sentences = prose.match(SENTENCE) || [];
    if (sentences.length > 4) hits.push(prose.slice(0, 60));
  }
  return hits;
};

const countExamples = (text, body) => {
  const fences = (text.match(CODE_FENCE) || []).length;
  const phrases = (body.match(/\b(?:examples?|for instance|e\.g\.)\b/gi) || []).length;
  return fences + phrases;
};

const unbacktickedCode = (body) => {
  const clean = stripUrls(stripInlineCode(body))
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\bNode\.js\b/gi, ' ');
  const hits = new Set();
  const collect = (regex) => {
    for (const match of clean.matchAll(regex)) {
      hits.add(match[1]);
    }
  };
  collect(/(?:^|[\s(])(--[a-z][\w-]*)/gim);
  collect(new RegExp(`(?:^|[\\s(])((?:~\\/|\\.{1,2}\\/|\\/)?(?:[\\w.-]+\\/)*[\\w-]+\\.(?:${CODE_EXTENSIONS}))\\b`, 'gi'));
  collect(/(?:^|[\s(])(\.env|\.gitignore)\b/gi);
  collect(/(?:^|[\s(])((?:~\/|\.{1,2}\/|\/(?:usr|etc|var|home|tmp|opt)\/)[^\s)`]+)/g);
  collect(new RegExp(`(?:^|[\\s(])(${BARE_COMMAND.source})(?=$|[\\s)\`])`, 'g'));
  return [...hits];
};

const vaguePhrases = (body) =>
  VAGUE.filter(([, regex]) => regex.test(body)).map(([label]) => label);

const wrappedLines = (text) => {
  const lines = cleanText(text).split(/\r?\n/);
  const hits = [];
  for (let i = 1; i < lines.length; i += 1) {
    const prev = lines[i - 1];
    const curr = lines[i];
    if (!prev.trim() || !curr.trim()) continue;
    if (!isProseLine(prev) || !isProseLine(curr)) continue;
    if (/^\s*\|/.test(prev) || /^\s*\|/.test(curr)) continue;
    if (prev.trim().length >= 45 && !/[.!?:)\]"']$/.test(prev.trimEnd()) && /^[a-z]/.test(curr.trimStart())) {
      hits.push(prev.trim().slice(0, 60));
    }
  }
  return hits;
};

export const analyzeText = (text) => {
  const body = cleanText(text);
  const sentences = sentenceFragments(text);
  const longSentences = sentences.filter((sentence) => countWords(sentence) > 25);
  const banned = uniqueMatches(body, BANNED);
  const hedge = uniqueMatches(body, HEDGE);
  const passiveMatches = body.match(PASSIVE) || [];
  const nonEmptyLines = body.split(/\r?\n/).filter((line) => line.trim());
  const youMentions = (body.match(SECOND_PERSON) || []).length;
  const futureTense = body.match(FUTURE_TENSE) || [];
  const multiSteps = multiActionSteps(body);
  const nonImperative = nonImperativeSteps(body);
  const undefinedTerms = undefinedAcronyms(text);
  const mixed = mixedTerms(text);
  const walls = wallParagraphs(body);
  const prereqLate = prerequisitesAfterSteps(body);
  const examples = countExamples(text, body);
  const unbackticked = unbacktickedCode(body);
  const vague = vaguePhrases(body);
  const nextStep = NEXT_LINE.test(text);
  const wrapped = wrappedLines(text);
  const preamble = preambleClosers(text, sentences);
  const emDashCount = (body.match(/[—–]/g) || []).length;
  const rules = {
    1: passiveMatches.length === 0,
    2: youMentions > 0,
    3: futureTense.length === 0,
    4: longSentences.length === 0,
    5: multiSteps.length === 0,
    6: nonImperative.length === 0,
    7: hedge.length === 0,
    8: undefinedTerms.length === 0,
    9: mixed.length === 0,
    10: banned.length === 0,
    11: walls.length === 0,
    '12a': preamble.length === 0,
    '12b': prereqLate.length === 0,
    13: examples > 0,
    14: unbackticked.length === 0,
    15: vague.length === 0,
    16: nextStep,
    17: emDashCount === 0,
    18: GOOGLE_STYLE.every(([, re]) => !re.test(body)),
    19: wrapped.length === 0,
  };

  return {
    banned,
    hedge,
    longSentences: longSentences.length,
    passiveCount: passiveMatches.length,
    headings: /^#{1,3}\s/m.test(body),
    lists: /^[-*0-9]+\.\s|^[-*]\s/m.test(body),
    words: countWords(body),
    compliant: banned.length === 0 && hedge.length === 0 && longSentences.length === 0,
    nextStep,
    listOver5: listBlocksOver5(body),
    preambleClosers: preamble,
    emDash: emDashCount,
    transitionOpeners: sentences.flatMap((sentence) => {
      const match = sentence.trimStart().match(TRANSITION);
      return match ? [match[1]] : [];
    }),
    repeatedOpeners: repeatedOpeners(sentences),
    jargon: uniqueMatches(body, JARGON),
    decorativeAdjectives: uniqueMatches(body, DECORATIVE),
    googleStyle: GOOGLE_STYLE.filter(([, re]) => re.test(body)).map(([label]) => label),
    youMentions,
    futureTense,
    multiActionSteps: multiSteps,
    nonImperativeSteps: nonImperative,
    undefinedAcronyms: undefinedTerms,
    mixedTerms: mixed,
    wallParagraphs: walls,
    prerequisitesAfterSteps: prereqLate,
    examples,
    unbacktickedCode: unbackticked,
    vaguePhrases: vague,
    wrappedLines: wrapped,
    rules,
  };
};


export const analyzeFile = (file) => ({ file, ...analyzeText(fs.readFileSync(file, 'utf8')) });

const printHuman = ({ file, ...report }) => {
  const banned = report.banned.length ? `FAIL ${report.banned.join(',')}` : 'pass';
  const hedge = report.hedge.length ? `WARN ${report.hedge.join(',')}` : 'pass';
  const long = report.longSentences ? `FAIL(${report.longSentences})` : 'pass';
  console.log(`\n=== ${file} ===`);
  console.log(`banned intensifiers : ${banned}`);
  console.log(`hedging should/may  : ${hedge}`);
  console.log(`sentences >25 words : ${long}`);
  console.log(`passive-voice hits  : ${report.passiveCount}`);
  console.log(`structure headings  : ${report.headings ? 'yes' : 'no'} | lists: ${report.lists ? 'yes' : 'no'}`);
  console.log(`rule checks         : ${Object.entries(report.rules).map(([id, pass]) => `${id}:${pass ? 'pass' : 'fail'}`).join(' ')}`);
};

const main = () => {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const files = args.filter((arg) => arg !== '--json');

  if (files.length === 0) {
    console.error('usage: node score.mjs [--json] <file...>');
    process.exit(1);
  }

  const reports = files.map(analyzeFile);
  if (jsonMode) {
    console.log(JSON.stringify(reports));
    return;
  }

  for (const report of reports) {
    printHuman(report);
  }
};

if (path.resolve(process.argv[1] ?? '') === path.resolve(new URL(import.meta.url).pathname)) {
  main();
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { analyzeFile, analyzeText } from './score.mjs';

const root = new URL('.', import.meta.url).pathname;
const compliant = path.join(root, 'fixtures', 'compliant.txt');
const violating = path.join(root, 'fixtures', 'violating.txt');
const candidateCompliant = path.join(root, 'fixtures', 'candidate-compliant.txt');
const candidateViolating = path.join(root, 'fixtures', 'candidate-violating.txt');

const EMPTY = {
  nextStep: false,
  listOver5: 0,
  preambleClosers: [],
  emDash: 0,
  transitionOpeners: [],
  repeatedOpeners: [],
  jargon: [],
  decorativeAdjectives: [],
  googleStyle: [],
  youMentions: 0,
  futureTense: [],
  multiActionSteps: [],
  nonImperativeSteps: [],
  undefinedAcronyms: [],
  mixedTerms: [],
  wallParagraphs: [],
  prerequisitesAfterSteps: [],
  examples: 0,
  unbacktickedCode: [],
  vaguePhrases: [],
  wrappedLines: [],
};

const assertNewFields = (report, label, overrides = {}) => {
  const expected = { ...EMPTY, ...overrides };
  assert.equal(report.nextStep, expected.nextStep, `${label}: nextStep`);
  assert.equal(report.listOver5, expected.listOver5, `${label}: listOver5`);
  assert.deepEqual(report.preambleClosers, expected.preambleClosers, `${label}: preambleClosers`);
  assert.equal(report.emDash, expected.emDash, `${label}: emDash`);
  assert.deepEqual(report.transitionOpeners, expected.transitionOpeners, `${label}: transitionOpeners`);
  assert.deepEqual(report.repeatedOpeners, expected.repeatedOpeners, `${label}: repeatedOpeners`);
  assert.deepEqual(report.jargon, expected.jargon, `${label}: jargon`);
  assert.deepEqual(report.decorativeAdjectives, expected.decorativeAdjectives, `${label}: decorativeAdjectives`);
  assert.deepEqual(report.googleStyle, expected.googleStyle, `${label}: googleStyle`);
  assert.equal(report.youMentions, expected.youMentions, `${label}: youMentions`);
  assert.deepEqual(report.futureTense, expected.futureTense, `${label}: futureTense`);
  assert.deepEqual(report.multiActionSteps, expected.multiActionSteps, `${label}: multiActionSteps`);
  assert.deepEqual(report.nonImperativeSteps, expected.nonImperativeSteps, `${label}: nonImperativeSteps`);
  assert.deepEqual(report.undefinedAcronyms, expected.undefinedAcronyms, `${label}: undefinedAcronyms`);
  assert.deepEqual(report.mixedTerms, expected.mixedTerms, `${label}: mixedTerms`);
  assert.deepEqual(report.wallParagraphs, expected.wallParagraphs, `${label}: wallParagraphs`);
  assert.deepEqual(report.prerequisitesAfterSteps, expected.prerequisitesAfterSteps, `${label}: prerequisitesAfterSteps`);
  assert.equal(report.examples, expected.examples, `${label}: examples`);
  assert.deepEqual(report.unbacktickedCode, expected.unbacktickedCode, `${label}: unbacktickedCode`);
  assert.deepEqual(report.vaguePhrases, expected.vaguePhrases, `${label}: vaguePhrases`);
  assert.deepEqual(report.wrappedLines, expected.wrappedLines, `${label}: wrappedLines`);
};

const assertRule = (text, id, expected, label) => {
  const report = analyzeText(text);
  assert.equal(report.rules[id], expected, `${label}: rule ${id}`);
};

const run = () => {
  const compliantReport = analyzeFile(compliant);
  assert.equal(compliantReport.compliant, true);
  assert.deepEqual(compliantReport.banned, []);
  assert.deepEqual(compliantReport.hedge, []);
  assert.equal(compliantReport.longSentences, 0);

  const violatingReport = analyzeFile(violating);
  assert.equal(violatingReport.compliant, false);
  assert.ok(violatingReport.banned.includes('very'));
  assert.ok(violatingReport.banned.includes('just'));
  assert.ok(violatingReport.hedge.includes('should'));
  assert.ok(violatingReport.longSentences >= 1);

  const jsonOutput = execFileSync(process.execPath, ['score.mjs', '--json', violating], {
    cwd: root,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(jsonOutput.trim());
  assert.equal(Array.isArray(parsed), true);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].compliant, false);
  assert.ok(parsed[0].banned.includes('very'));
  assert.ok(parsed[0].banned.includes('just'));
  assert.ok(parsed[0].hedge.includes('should'));
  assert.ok(parsed[0].longSentences >= 1);

  const candidateCompliantReport = analyzeText(fs.readFileSync(candidateCompliant, 'utf8'));
  assertNewFields(candidateCompliantReport, 'candidate-compliant.txt', { nextStep: true });

  const candidateViolatingReport = analyzeText(fs.readFileSync(candidateViolating, 'utf8'));
  assertNewFields(candidateViolatingReport, 'candidate-violating.txt', {
    listOver5: 1,
    preambleClosers: ['Great question', 'Let me know if you need anything else'],
    emDash: 1,
    transitionOpeners: ['Additionally'],
    repeatedOpeners: ['The'],
    jargon: ['leverage'],
    decorativeAdjectives: ['robust'],
    googleStyle: ['please'],
    youMentions: 1,
    wallParagraphs: ['Great question! Additionally, the process stays short. The p'],
  });

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-style-bench-'));
  const tempFile = path.join(tempDir, 'list-prose.txt');
  fs.writeFileSync(
    tempFile,
    [
      '- item one',
      '- item two',
      '- item three',
      '- item four',
      '- item five',
      '- item six',
      'This prose sentence contains enough carefully chosen words to exceed the threshold without relying on any list items or special formatting in the file at all.',
    ].join('\n'),
  );
  const syntheticReport = analyzeFile(tempFile);
  assert.equal(syntheticReport.longSentences, 1);

  assertNewFields(analyzeText(''), 'empty string');

  assertNewFields(analyzeText('```js\nconsole.log(1);\n```'), 'code-only text', { examples: 1 });

  assertNewFields(analyzeText('Plain prose.'), 'one-line text');

  assertNewFields(analyzeText(['- one', '- two', '- three', '- four', '- five', '- six'].join('\n')), '6-item list', {
    listOver5: 1,
  });

  assertNewFields(analyzeText('Use an em dash — here.'), 'em-dash text', { emDash: 1 });

  assertRule('The file is rejected by the parser.', 1, false, 'passive');
  assertRule('The parser rejects the file.', 1, true, 'active');
  assertRule('Run the tests.', 2, false, 'no you');
  assertRule('You run the tests.', 2, true, 'you');
  assertRule('The function will return a value.', 3, false, 'future');
  assertRule('The function returns a value.', 3, true, 'present');
  assertRule('word '.repeat(27) + 'end.', 4, false, 'long sentence');
  assertRule('Short sentence.', 4, true, 'short sentence');
  assertRule('- Install the package and run the CLI.', 5, false, 'multi action');
  assertRule('- Install the package.', 5, true, 'one action');
  assertRule('- Installing the package.', 6, false, 'gerund step');
  assertRule('- Install the package.', 6, true, 'imperative step');
  assertRule('You should run the tests.', 7, false, 'hedge');
  assertRule('Run the tests.', 7, true, 'must fact');
  assertRule('Use XYZQ to parse the file.', 8, false, 'undefined acronym');
  assertRule('Use XYZQ (Extensible Query Language) to parse the file.', 8, true, 'defined acronym');
  assertRule('Open the workspace and the project.', 9, false, 'mixed terms');
  assertRule('Open the workspace.', 9, true, 'one term');
  assertRule('This is very good.', 10, false, 'banned intensifier');
  assertRule('This is good.', 10, true, 'no intensifier');
  assertRule('One. Two. Three. Four. Five.', 11, false, 'wall paragraph');
  assertRule('One. Two. Three. Four.', 11, true, 'short paragraph');
  assertRule('Great question!\nUse this.', '12a', false, 'preamble');
  assertRule('Use this.', '12a', true, 'no preamble');
  assertRule('- Install the tool.\n\nRequires Node 18.', '12b', false, 'prerequisite after step');
  assertRule('Requires Node 18.\n\n- Install the tool.', '12b', true, 'prerequisite before step');
  assertRule('Use this tool.', 13, false, 'no example');
  assertRule('Use this tool. For example, run it.', 13, true, 'example');
  assertRule('Run npm install --global pkg.', 14, false, 'bare code');
  assertRule('Run `npm install` with `--global` and `package.json`.', 14, true, 'backticked code');
  assertRule('Handle errors appropriately.', 15, false, 'vague');
  assertRule('Log the error and return 400.', 15, true, 'concrete');
  assertRule('Setup done.\nNext: run the tests.', 16, true, 'next line');
  assertRule('Setup done.\n\nNext:\n```sh\nnpm test\n```', 16, true, 'next block');
  assertRule('Setup done.', 16, false, 'no next');
  assertRule('Use an em dash — here.', 17, false, 'em dash');
  assertRule('Use a comma here.', 17, true, 'no em dash');
  assertRule('Please run this.', 18, false, 'please');
  assertRule('Run this.', 18, true, 'no google style');
  assertRule('This is a long line that stops without any punctuation\nand continues on the next line.', 19, false, 'wrapped');
  assertRule('This is a long line that stops with punctuation.\nIt continues on the next line.', 19, true, 'unwrapped');
  assertRule('```markdown\n## Head\n\nRun `npm install`.\n\n```sh\nnpm install\n```\n\nDone.\n```', 14, true, 'markdown wrapper');
  assertRule('```\nUse an em dash — here.\n```', 17, false, 'untagged wrapper keeps prose');

  fs.rmSync(tempDir, { recursive: true, force: true });
};

try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

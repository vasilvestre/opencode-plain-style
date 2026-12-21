# AGENTS.md: benchmark suite

A/B benchmark that measures the plain-style rulebook. Same agent, same pinned
model, two config replicas that differ only in the plugin. Deterministic
scoring, zero LLM judging. Maintainer policy (experiment log, rule gates,
variant immutability) lives in the root `AGENTS.md`.

## Where to look

| Task | Location | Notes |
| ---- | -------- | ----- |
| Run a benchmark | `harness.sh` | Builds replicas, runs probes, writes `runs/<timestamp>/` |
| Score one transcript | `score.mjs` | Exports `analyzeText` and `analyzeFile` |
| Aggregate a run | `aggregate.mjs` | `METRICS` + `RULES` tables drive all output rows |
| Probe prompts | `prompts/*.txt` | Blind probes, one per file |
| Targeted probes | `prompts-targeted/*.txt` | One probe per candidate rule, run with `--prompts-dir prompts-targeted` |
| Scorer fixtures | `fixtures/` | Compliant and violating samples for tests |
| Aggregator test data | `testdata/mini-runs/` | Tiny fake run dir for `test-aggregate.mjs` |
| Ablation snapshots | `variants/` | Immutable. See root `AGENTS.md` |
| Candidate rulebook | `plain-style.candidate.md` | Passed via `--candidate` |

## Entry points

- `harness.sh`: main driver. Sources `lib-replica.sh`, calls `opencode run`,
  writes raw transcripts to `runs/<timestamp>/{control,treatment}/*.txt`.
- `score.mjs`: scorer library plus CLI (`node score.mjs [--json] file.txt`).
- `aggregate.mjs`: `node aggregate.mjs runs/<timestamp>` writes `results.json`
  and `scoreboard.md` into the run dir.
- `test-scorer.mjs`, `test-aggregate.mjs`, `test-harness.sh`: unit and smoke
  tests. Run with `node`.
- `multiturn.sh`: alternate multi-turn harness.

## Commands

```bash
./harness.sh 0                          # smoke check: build and verify replicas only
./harness.sh 1 --probe commit-msg       # single probe
./harness.sh 9 --jobs 2                 # standard run, 108 transcripts
./harness.sh 9 --probe explain-present-tense --prompts-dir prompts-targeted
node test-scorer.mjs                    # scorer unit tests
node test-aggregate.mjs                 # aggregator unit tests
```

## Gotchas

- Requires a live opencode config at `$XDG_CONFIG_HOME/opencode/opencode.json`
  (default `~/.config/opencode/opencode.json`). The harness exits if missing.
- Requires `bun` for inline JS snippets. Without it, replica generation fails.
- Each run sets `XDG_CONFIG_HOME` to the per-arm replica and runs opencode from
  `/tmp`. This keeps the repo's own config out of the benchmark.
- opencode v2 attaches `run` and `debug config` to the live background server
  unless you pass `--standalone`. The harness always passes it, so both arms read
  their own replica.
- Runs use `--archived`, so benchmark sessions stay out of session lists.
- The harness prints a progress bar with elapsed time and ETA as cells finish.
- The harness stubs every MCP with `{ command: ["true"] }` and disables it.
  No MCP may leak into a run.
- In `--candidate` mode the treatment plugin files are real copies, not
  symlinks. ESM resolution must read the candidate rulebook, not the live one.
- `@vasilvestre/opencode-harness` mounts plain-style as a bundled child. The
  harness disables that child in both arms, so control has no plain style and
  treatment loads only the candidate copy.
- Each cell retries 4 times by default with 15/30/60s waits (`BENCH_RETRIES`,
  `BENCH_RETRY_WAIT`). Each call has a 180s timeout (`BENCH_TIMEOUT`). See
  `runs/<timestamp>/retries.log`.
- `harness.sh --run-dir <dir>` resumes an existing run and skips completed
  non-empty `.txt` cells. Use it after provider errors or an interrupted batch.
- `runs/` is large and mostly gitignored. Commit only baseline runs that the
  README links to.

## Scoring

`score.mjs` checks every rulebook item through deterministic fields and a
`rules` map (true means pass). An untagged outer code fence counts as a
markdown wrapper, so a fenced commit message keeps its body for scoring. Semantic rules use documented proxies, for
example second person for rule 2, future auxiliaries for rule 3, synonym pairs
for rule 9, and backticked-code patterns for rule 14. `aggregate.mjs` maps each
check to one scoreboard row via its `METRICS` table and each rule to one
`R<n>` row via its `RULES` table. Rules that govern docs or steps only count on
applicable probes (`readme-install` and `docs*` for docs, `git-undo` and
`postgres` for instructions). Rule 16 applies to replies to the user, so other
probes count it. Docs probes pass it when the `Next:` line is absent. Targeted
probes in `prompts-targeted/` exercise one
candidate rule at a time and run only during cut confirmation. Add a new check
in `score.mjs` first, then add one row to `METRICS` or `RULES`, then extend both
test files.

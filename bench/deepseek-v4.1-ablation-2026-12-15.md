# DeepSeek V4.1 ablation results (2026-12-15)

**Date:** 2026-12-15
**Model:** `opencode-go/deepseek-v4.1-flash`
**Rulebook:** `.opencode/plugins/plain-style.md` at commit `bdca719` (20 rules). Snapshot: `variants/v8-r20-full.md`.
**Method:** 5 probes x 9 reps x 2 arms = 90 runs per variant, n=45 per arm. Standard A/B harness, deterministic scorer, zero LLM judging.

## Harness note (opencode v2.5.1)

The harness needed three fixes to isolate the arms on opencode v2.5.1:

- `opencode run` and `opencode debug config` attach to the live background server unless you pass `--standalone`. Without it, both arms read the live config.
- opencode v2 reads the `plugins` array key. The harness edited only the v1 `plugin` key.
- MCP servers live at `mcp.servers.<name>.disabled` in v2. The harness wrote the v1 `mcp.<name>.enabled` shape.

The fix is in `harness.sh`. `test-harness.sh` passes.

## Baseline: full rulebook

| Rule                    | Control % | Treatment % | Delta (pts) |
| ----------------------- | --------: | ----------: | ----------: |
| Banned-intensifier-free |     64.4% |      91.1% |       +26.7 |
| Hedge-free              |     86.7% |      82.2% |        -4.5 |
| Sentences ≤25 words     |     48.9% |      75.6% |       +26.7 |
| Fully compliant         |     31.1% |      55.6% |       +24.5 |
| Mean passive hits       |       1.3 |         0.7 |        -0.6 |
| Mean words              |     264.8 |       258.5 |        -6.3 |
| Next-step present       |      0.0% |       0.0% |         0.0 |
| List blocks ≤5          |     91.1% |      93.3% |        +2.2 |
| Em-dash-free            |      2.2% |      100.0% |       +97.8 |
| Repeated-opener-free    |     71.1% |      66.7% |        -4.4 |
| Google-style-free       |     82.2% |      100.0% |       +17.8 |

Next-step present stays at 0% because all 5 probes are chat replies and rule 16 excludes chat.

## Single-rule ablations

Each variant removes one rule from `variants/v8-r20-full.md`. The comparison is the variant treatment arm against the full baseline treatment arm, both n=45. Lift is treatment minus control inside the same run.

| Rule removed            | Own metric (full -> variant)                  | Fully compliant (full -> variant) | Lift (pts) | Read |
| ----------------------- | --------------------------------------------- | --------------------------------- | ---------: | ---- |
| 1 Active voice          | Passive hits 0.7 -> 0.9 (mean per answer)     | 55.6% -> 46.7%                    |       +4.5 | Mixed. Passive hits barely move. Banned-free also drops (91.1% -> 77.8%) and full compliance drops. Keep, mechanism unclear. |
| 4 Sentence length       | Sentences ≤25 words 75.6% -> 60.0%            | 55.6% -> 44.4%                    |      +13.3 | Useful. Own metric drops 15.6 pts and full compliance drops 11.2 pts. |
| 7 Must requirements     | Hedge-free 82.2% -> 77.8%                     | 55.6% -> 55.6%                    |      +17.8 | Weak. Own metric drops 4.4 pts, full compliance unchanged. |
| 10 Vague intensifiers   | Banned-free 91.1% -> 84.4%                    | 55.6% -> 55.6%                    |      +22.3 | Weak. Own metric drops 6.7 pts, full compliance unchanged. |
| 17 Em dash              | Em-dash-free 100.0% -> 42.2%                  | 55.6% -> 40.0%                    |       +8.9 | Strongly useful. Own metric drops 57.8 pts. Sentences ≤25 also drops (75.6% -> 53.3%). |
| 18 Google style         | Google-style-free 100.0% -> 95.6%             | 55.6% -> 48.9%                    |      +13.3 | Weak. Own metric drops 4.4 pts, full compliance drops 6.7 pts. |

The other 13 rules have no deterministic scorer metric: 2, 3, 5, 6, 8, 9, 11, 12 (most important first), 12 (prerequisites), 13, 14, 15, 19. This bench cannot measure them.

Rule 19 never fired: no transcript in the control or treatment arm wraps prose at a fixed column. Zero wrapped prose lines in 45 answers per arm.

## Rule 16 docs probe

The 5 standard probes are chat replies, so they never trigger rule 16. To test it, I ran one extra probe in a scratch copy of the harness:

> Write the installation section of the README for a small Node.js CLI. It needs one global npm install, one config file in ~/.config, and a first run command.

Method: 1 probe x 9 reps x 2 arms = 18 runs per variant. Full rulebook vs `variants/v15-r20-no-next-line.md`.

| Arm                     | `Next:` line present |
| ----------------------- | -------------------: |
| Control                 |                  0/9 |
| Full rulebook           |                  6/9 |
| Without rule 16         |                  0/9 |

Rule 16 works on the docs probe: 6 of 9 treatment answers carry a `Next:` line, and 0 of 9 answers without the rule do.

The scorer's `nextStep` field reports 0.0% for all arms. The model puts the `Next:` line inside a fenced markdown block and adds a trailing note, and `score.mjs` only checks the last non-empty line after stripping fenced blocks. Fix the scorer before using `nextStep` on docs answers.

## Free-model sweep (full rulebook)

Each model: 5 probes x 3 reps x 2 arms = 30 runs, n=15 per arm.

| Model                              | Control % | Treatment % | Delta (pts) | Notes |
| ---------------------------------- | --------: | ----------: | ----------: | ----- |
| `opencode-go/iceman-contributor-free` | 46.7% | 60.0%       |       +13.3 | Sentences +20.0, em-dash +40.0, Google-style +33.3. Banned and hedge flat. |
| `opencode-go/muse-ember-1.1-free`     | 60.0% | 93.3%       |       +33.3 | Banned +13.3, hedge +6.6, sentences +26.7, em-dash +100.0, Google-style +13.3. Passive hits -1.4. |
| `opencode-go/subq-savant-1.4-free`    | 33.3% | 53.3%       |       +20.0 | Sentences +20.0, em-dash +60.0, Google-style +13.3. Hedge-free -13.3. |

The subq-savant hedge regression is scorer precision, not real hedging: all 3 hits are epistemic or in notes ("may apply to every request", "others may have pulled it", "your handler should be fast"). Earlier runs saw the same pattern on other free models.

## Verdict

- The rulebook still lifts DeepSeek V4.1 flash: +24.5 points fully compliant (31.1% -> 55.6%, n=45 per arm).
- Clearly useful on this model: rule 4 (sentence length), rule 17 (em dash), rule 16 (`Next:` line, docs probe).
- Weak or unproven on this model: rules 7, 10, 18 (small drops in their own metric, within noise) and rule 1 (no passive change, mixed full-compliance result).
- Untested: the 13 rules with no deterministic scorer metric, plus rule 19 (never triggered).
- Policy gate: a rule can be cut only on the Kimi primary model, and only if the model stays at ≥86.7% fully compliant without it. No variant reaches 86.7% on DeepSeek (best 55.6%). This run is evidence for the next Kimi run, not a cut decision.

## Run IDs

| Run | ID |
| --- | --- |
| Full rulebook, n=45 | `20261215-104530`, `20261215-114514-base6` |
| No rule 1, n=45 | `20261215-105208`, `20261215-114513-no1-6` |
| No rule 4, n=45 | `20261215-105635`, `20261215-114514-no4-6` |
| No rule 7, n=45 | `20261215-110053`, `20261215-115558-no7-6` |
| No rule 10, n=45 | `20261215-110552`, `20261215-115558-no10-6` |
| No rule 17, n=45 | `20261215-110952`, `20261215-115558-no17-6` |
| No rule 18, n=45 | `20261215-111346`, `20261215-115558-no18-6` |
| Docs probe, full rulebook | `20261215-120836-docs16-full` |
| Docs probe, no rule 16 | `20261215-121306-docs16-none2` |
| Free: iceman-contributor-free | `20261215-111800` |
| Free: muse-ember-1.1-free | `20261215-112249` |
| Free: subq-savant-1.4-free | `20261215-113919` |

Next:

```bash
cd bench
BENCH_MODEL=opencode-go/deepseek-v4.1-flash ./harness.sh 6 --jobs 2 --candidate variants/v8-r20-full.md
node aggregate.mjs runs/<timestamp>
```

## Systematic all-rule update (2026-12-15, later)

The earlier sections above measured 7 rules. The scorer now returns a deterministic check for all 20 rulebook items, and `aggregate.mjs` writes one `R<n>` row per rule. Documented proxies cover the semantic rules: second person for rule 2, future auxiliaries for rule 3, short step candidates for rule 5, synonym pairs for rule 9, backticked-code patterns for rule 14, and vague phrases for rule 15. Docs-only rules count on `readme-install` and `docs*` probes. Instruction rules count on `git-undo` and `postgres`. The standard harness now includes `readme-install`, so rule 16 is part of every run. The default model is now `opencode-go/deepseek-v4.1-flash`.

Method: 6 probes x 3 reps x 2 arms, n=18 per arm, for the full rulebook (`variants/v8-r20-full.md`) and one variant per rule (`v9` to `v28`). The earlier n=45 runs for rules 1, 4, 7, 10, 17, and 18 were re-scored with the new checks.

| Rule | Own metric full -> no-rule | Own delta | Full compliant full -> no-rule | Full delta | Run |
| --- | ---: | ---: | ---: | ---: | --- |
| R1 Active voice | 72.2% -> 50.0% | -22.2 | 66.7% -> 83.3% | +16.6 | `20261215-130450-no1-6p` |
| R2 Second person | 88.9% -> 88.9% | 0.0 | 66.7% -> 61.1% | -5.6 | `20261215-130232-no2` |
| R3 Present tense | 94.4% -> 88.9% | -5.5 | 66.7% -> 61.1% | -5.6 | `20261215-130713-no3` |
| R4 Short sentences | 77.8% -> 77.8% | 0.0 | 66.7% -> 72.2% | +5.5 | `20261215-130712-no4-6p` |
| R5 One action per step | 100.0% -> 88.9% | -11.1 | 66.7% -> 61.1% | -5.6 | `20261215-130712-no5` |
| R6 Imperative steps | 100.0% -> 100.0% | 0.0 | 66.7% -> 61.1% | -5.6 | `20261215-130712-no6` |
| R7 Must requirements | 83.3% -> 83.3% | 0.0 | 66.7% -> 61.1% | -5.6 | `20261215-130713-no7-6p` |
| R8 Terms defined | 88.9% -> 94.4% | +5.5 | 66.7% -> 55.6% | -11.1 | `20261215-130713-no8` |
| R9 One term per concept | 88.9% -> 94.4% | +5.5 | 66.7% -> 44.4% | -22.3 | `20261215-131240-no9` |
| R10 No vague intensifiers | 88.9% -> 88.9% | 0.0 | 66.7% -> 72.2% | +5.5 | `20261215-131243-no10-6p` |
| R11 Lists over walls | 83.3% -> 83.3% | 0.0 | 66.7% -> 77.8% | +11.1 | `20261215-131257-no11` |
| R12a Conclusion first | 100.0% -> 100.0% | 0.0 | 66.7% -> 66.7% | 0.0 | `20261215-131305-no12a` |
| R12b Prerequisites first | 100.0% -> 100.0% | 0.0 | 66.7% -> 61.1% | -5.6 | `20261215-131408-no12b` |
| R13 Examples present | 80.0% -> 60.0% | -20.0 | 66.7% -> 72.2% | +5.5 | `20261215-131412-no13` |
| R14 Backticked code | 100.0% -> 94.4% | -5.6 | 66.7% -> 27.8% | -38.9 | `20261215-131740-no14` |
| R15 Concrete wording | 100.0% -> 100.0% | 0.0 | 66.7% -> 50.0% | -16.7 | `20261215-131831-no15` |
| R16 Next line | 100.0% -> 0.0% | -100.0 | 66.7% -> 27.8% | -38.9 | `20261215-131853-no16-6p` |
| R17 No em dash | 100.0% -> 5.6% | -94.4 | 66.7% -> 38.9% | -27.8 | `20261215-131900-no17-6p` |
| R18 Google style | 88.9% -> 88.9% | 0.0 | 66.7% -> 33.3% | -33.4 | `20261215-132005-no18-6p` |
| R19 No hard wrap | 100.0% -> 94.4% | -5.6 | 66.7% -> 38.9% | -27.8 | `20261215-132024-no19` |

Baseline run: `20261215-125639-full6p` (control 16.7%, treatment 66.7% fully compliant, n=18 per arm).

High-confidence re-scoring of the earlier n=45 runs with the new checks:

| Rule | Own metric full -> no-rule | Own delta | Full compliant full -> no-rule | Full delta |
| --- | ---: | ---: | ---: | ---: |
| R1 Active voice | 60.0% -> 46.7% | -13.3 | 55.6% -> 46.7% | -8.9 |
| R4 Short sentences | 75.6% -> 60.0% | -15.6 | 55.6% -> 44.4% | -11.2 |
| R7 Must requirements | 82.2% -> 77.8% | -4.4 | 55.6% -> 55.6% | 0.0 |
| R10 No vague intensifiers | 91.1% -> 84.4% | -6.7 | 55.6% -> 55.6% | 0.0 |
| R17 No em dash | 100.0% -> 42.2% | -57.8 | 55.6% -> 40.0% | -15.6 |
| R18 Google style | 100.0% -> 95.6% | -4.4 | 55.6% -> 48.9% | -6.7 |

Docs probe for rule 16, n=9 per arm after re-scoring the earlier docs runs: full rulebook 66.7% vs without rule 16 0.0%, control 0.0%.

Verdict:

- Rules with a clear DeepSeek effect: rule 4 (sentence length), rule 16 (`Next:` line), rule 17 (em dash).
- Rules 1 and 13 show own-metric drops. Rule 1 also lowers full compliance in the n=45 run.
- Rules 7, 8, 10, and 18 show small or inconsistent drops.
- Rules 2, 3, 5, 6, 9, 11, 12a, 12b, 14, 15, and 19 are saturated, noisy, or unproven at n=18.
- No ablation reaches the 86.7% cut gate. Saturated checks mean "no violation on these probes", not proof that the rule is useless.

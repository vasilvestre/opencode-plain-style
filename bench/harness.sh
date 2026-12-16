#!/usr/bin/env bash
# harness.sh — A/B benchmark harness for the plain-style plugin.
#
# Usage: harness.sh [reps] [--jobs 2] [--probe NAME]
#   reps        number of repetitions per cell (default 3; 0 = build/verify only)
#   --jobs 2    run each control/treatment pair in parallel (default: sequential)
#   --probe N   run only prompts/<NAME>.txt (smoke runs)
#   --prompts-dir DIR  read probes from DIR instead of prompts/
#   --run-dir DIR  reuse or create an exact run directory (resumable)
#
# SAFETY: this script writes ONLY under $BENCH (this bench/ directory).
# The live config $LIVE is read-only input — never modified, never rm'd.
# Do NOT set XDG_DATA_HOME: opencode auth lives in ~/.local/share/opencode.
set -euo pipefail

BENCH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly BENCH
readonly LIVE="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
readonly MODEL="${BENCH_MODEL:-opencode-go/deepseek-v4.1-flash}"
# opencode walks up from the cwd and merges any opencode.jsonc it finds as
# project config — if the bench dir lives inside the config tree, every
# opencode call must run from a neutral cwd or the live config leaks in.
readonly NEUTRAL_CWD="/tmp"

if [[ ! -f "$LIVE/opencode.jsonc" ]]; then
  echo "SAFETY: no live opencode config at '$LIVE' — this harness measures your installed config." >&2
  exit 1
fi

usage() { sed -n '2,11p' "$0"; }

REPS=3
JOBS=1
PROBE=""
PROMPTS_DIR="$BENCH/prompts"
CANDIDATE_FILE="$BENCH/plain-style.candidate.md"
RUN_DIR_ARG=""
RETRIES="${BENCH_RETRIES:-4}"
RETRY_WAIT="${BENCH_RETRY_WAIT:-15}"
TIMEOUT="${BENCH_TIMEOUT:-180}"
while (($#)); do
  case "$1" in
    --jobs)      JOBS="$2"; shift 2 ;;
    --probe)     PROBE="$2"; shift 2 ;;
    --prompts-dir) PROMPTS_DIR="$2"; shift 2 ;;
    --candidate) CANDIDATE_FILE="$2"; shift 2 ;;
    --run-dir)   RUN_DIR_ARG="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) if [[ "$1" =~ ^[0-9]+$ ]]; then REPS="$1"; shift
       else echo "unknown arg: $1" >&2; usage >&2; exit 1; fi ;;
  esac
done

# --- replica build ---------------------------------------------------------

# debug_config <arm>: dump merged config to $BENCH/.cache/<arm>.debug.json
# (bun fd-0 reads mangle this large output, so always go through a file).
debug_config() {
  mkdir -p "$BENCH/.cache"
  # --standalone: opencode v2 otherwise talks to the live background server
  # and ignores XDG_CONFIG_HOME, so every arm would use the live config.
  (cd "$NEUTRAL_CWD" && XDG_CONFIG_HOME="$BENCH/$1" opencode --standalone debug config 2>/dev/null) > "$BENCH/.cache/$1.debug.json"
}

# enabled_mcps <file>: space-separated names of MCPs not marked disabled:true.
# Handles both the v2 debug-config shape (array of {type,info} documents,
# mcp.servers.<name>) and the v1 shape (one object, mcp.<name>).
enabled_mcps() {
  bun -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const docs = (Array.isArray(j) ? j : [j]).map((d) => d.info ?? d);
    const out = [];
    for (const info of docs) {
      for (const [k, v] of Object.entries(info.mcp ?? {})) {
        if (k === "servers" && v && typeof v === "object") {
          for (const [n, s] of Object.entries(v)) if (s && s.disabled !== true) out.push(n);
        } else if (v && typeof v === "object" && v.disabled !== true) out.push(k);
      }
    }
    console.log([...new Set(out)].join(" "));
  ' "$1"
}

# gen_config <arm> <dst>: copy live opencode.jsonc with all mcp.*.enabled=false;
# control also drops the ./plugins/plain-style.js plugin entry; treatment with
# a candidate file repoints plain-style entries at the local copy. The
# @vasilvestre/opencode-harness bundle also mounts plain-style, so disable its
# plain-style child in both arms; treatment loads the candidate plugin itself.
gen_config() {
  local arm="$1" dst="$2" cand=0
  [[ "$arm" == treatment && -f "$CANDIDATE_FILE" ]] && cand=1
  SRC="$LIVE/opencode.jsonc" DST="$dst" ARM="$arm" CAND="$cand" bun -e '
    const fs = require("fs");
    const src = fs.readFileSync(process.env.SRC, "utf8");
    // JSONC: drop full-line // comments only (never touch inline content);
    // dropping a comment line after the last array entry leaves a trailing
    // comma, which the JSON parser rejects (remove those too).
    const stripped = src.split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join("\n").replace(/,(\s*[}\]])/g, "$1");
    const cfg = JSON.parse(stripped);
    // v2 stores server entries under mcp.servers; v1 at mcp.<name>.
    for (const [k, v] of Object.entries(cfg.mcp ?? {})) {
      if (k === "servers" && v && typeof v === "object") {
        for (const s of Object.values(v)) if (s && typeof s === "object") s.disabled = true;
      } else if (v && typeof v === "object") {
        v.disabled = true;
      }
    }
    // opencode v1 uses "plugin", v2 uses "plugins".
    for (const key of ["plugins", "plugin"]) {
      if (!Array.isArray(cfg[key])) continue;
      const name = (p) => String(typeof p === "object" && p !== null ? p.package : p);
      if (process.env.ARM === "control")
        cfg[key] = cfg[key].filter(p => !name(p).includes("plain-style"));
      else if (process.env.CAND === "1") {
        let found = false;
        cfg[key] = cfg[key].map(p => {
          if (!name(p).includes("plain-style")) return p;
          found = true;
          return "./plugins/plain-style.js";
        });
        if (!found) cfg[key].push("./plugins/plain-style.js");
      }
      cfg[key] = cfg[key].map(p => {
        const pkg = typeof p === "string" ? p : p?.package;
        if (typeof pkg !== "string" || !pkg.includes("opencode-harness")) return p;
        const entry = typeof p === "object" && p !== null ? p : { package: p };
        const options = entry.options && typeof entry.options === "object" ? entry.options : {};
        const disabled = Array.isArray(options.disabled) ? options.disabled : [];
        entry.options = { ...options, disabled: disabled.includes("plain-style") ? disabled : [...disabled, "plain-style"] };
        return entry;
      });
    }
    fs.writeFileSync(process.env.DST, JSON.stringify(cfg, null, 2) + "\n");
  '
  # Pass 2: plugins (oh-my-openagent) inject extra MCPs; a user-config entry
  # with the same name wins the merge, so stub out every injected name.
  debug_config "$arm"
  local names
  names="$(bun -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const docs = (Array.isArray(j) ? j : [j]).map((d) => d.info ?? d);
    const names = new Set();
    for (const info of docs) {
      for (const [k, v] of Object.entries(info.mcp ?? {})) {
        if (k === "servers" && v && typeof v === "object") {
          for (const n of Object.keys(v)) names.add(n);
        } else if (v && typeof v === "object") names.add(k);
      }
    }
    console.log([...names].join(" "));
  ' "$BENCH/.cache/$arm.debug.json")"
  DST="$dst" NAMES="$names" bun -e '
    const fs = require("fs");
    const cfg = JSON.parse(fs.readFileSync(process.env.DST, "utf8"));
    cfg.mcp ??= {};
    cfg.mcp.servers ??= {};
    for (const n of (process.env.NAMES || "").split(" ").filter(Boolean)) {
      const cur = cfg.mcp.servers[n] ?? { type: "local", command: ["true"] }; // ponytail: stub for plugin-injected MCPs; merge keeps real fields if deep, entry stays disabled either way
      cfg.mcp.servers[n] = { ...cur, disabled: true };
      if (cfg.mcp[n] && typeof cfg.mcp[n] === "object") cfg.mcp[n].disabled = true;
    }
    fs.writeFileSync(process.env.DST, JSON.stringify(cfg, null, 2) + "\n");
  '
}

# gen_omo_config <arm> <dst>: copy live oh-my-openagent.json with every
# still-enabled injected MCP added to disabled_mcps (websearch/lsp ignore
# user-config stubs; only this plugin-level switch turns them off).
gen_omo_config() {
  local arm="$1" dst="$2"
  [[ -f "$LIVE/oh-my-openagent.json" ]] || return 0
  debug_config "$arm"
  local names
  names="$(enabled_mcps "$BENCH/.cache/$arm.debug.json")"
  SRC="$LIVE/oh-my-openagent.json" DST="$dst" NAMES="$names" bun -e '
    const fs = require("fs");
    const stripped = fs.readFileSync(process.env.SRC, "utf8")
      .split(/\r?\n/).filter(l => !/^\s*\/\//.test(l)).join("\n")
      .replace(/,(\s*[}\]])/g, "$1");
    const cfg = JSON.parse(stripped);
    const dis = new Set(cfg.disabled_mcps ?? []);
    for (const n of (process.env.NAMES || "").split(" ").filter(Boolean)) dis.add(n);
    cfg.disabled_mcps = [...dis];
    fs.writeFileSync(process.env.DST, JSON.stringify(cfg, null, 2) + "\n");
  '
}

# build_replica <control|treatment>: recreate $BENCH/<arm>/opencode from live.
build_replica() {
  local arm="$1"
  [[ "$arm" == control || "$arm" == treatment ]] || { echo "bad arm: $arm" >&2; exit 1; }
  local dir="$BENCH/$arm/opencode"
  rm -rf "$dir" # safe: $BENCH validated above, $arm whitelisted
  mkdir -p "$dir/plugins"
  local item f base
  for item in agents agent skills command instructions .ponytail-active; do
    [[ -e "$LIVE/$item" ]] && ln -sfn "$LIVE/$item" "$dir/$item"
  done
  for f in "$LIVE"/plugins/*; do
    base="$(basename "$f")"
    # Skip every plain-style entry (file or opencode-plain-style dir) unless
    # treatment runs in stock mode with no candidate file to copy.
    if [[ "$base" == *plain-style* ]]; then
      [[ "$arm" == treatment && ! -f "$CANDIDATE_FILE" ]] || continue
    fi
    ln -sfn "$f" "$dir/plugins/$base"
  done
  # Candidate mode: treatment gets the repo plugin + candidate rulebook as
  # REAL files — ESM realpath resolution would read plain-style.md through a
  # symlink and bypass the candidate. rm first: cp onto a symlink would
  # overwrite the LIVE target.
  if [[ "$arm" == treatment && -f "$CANDIDATE_FILE" ]]; then
    rm -f "$dir/plugins/plain-style.js" "$dir/plugins/plain-style.md"
    cp "$BENCH/../.opencode/plugins/plain-style.js" "$dir/plugins/plain-style.js"
    cp "$CANDIDATE_FILE" "$dir/plugins/plain-style.md"
  fi
  gen_config "$arm" "$dir/opencode.jsonc"
  gen_omo_config "$arm" "$dir/oh-my-openagent.json"
}

# verify_replica <arm>: print grep results; fail if expectations not met.
verify_replica() {
  local arm="$1" ps en
  debug_config "$arm"
  ps="$(grep -cE 'plain-style\.(js|md)|\./plugins/opencode-plain-style' "$BENCH/.cache/$arm.debug.json" || true)"
  en="$(enabled_mcps "$BENCH/.cache/$arm.debug.json")"
  echo "--- verify $arm ---"
  echo "plain-style plugin refs: $ps"
  echo "mcp still enabled: ${en:-none}"
  if [[ "$arm" == control && "$ps" != 0 ]]; then echo "FAIL: plain-style present in control" >&2; return 1; fi
  if [[ "$arm" == treatment && "$ps" == 0 ]]; then echo "FAIL: plain-style absent in treatment" >&2; return 1; fi
  if [[ -n "$en" ]]; then echo "FAIL: MCPs still enabled in $arm: $en" >&2; return 1; fi
  echo "OK"
}

# --- run matrix ------------------------------------------------------------

# run_cell <cond> <probe> <rep>: one opencode run; atomic output and retry
# with backoff. An existing non-empty output counts as done for resume.
run_cell() {
  local cond="$1" probe="$2" rep="$3"
  local out="$RUN_DIR/$cond/$probe-$rep.txt" err="$RUN_DIR/$cond/$probe-$rep.err"
  if [[ -s "$out" ]]; then return 0; fi
  local prompt attempt tmp wait
  prompt="$(cat "$PROMPTS_DIR/$probe.txt")"
  for ((attempt = 1; attempt <= RETRIES; attempt++)); do
    tmp="$out.tmp.$$"
    rm -f "$tmp"
    if (cd "$NEUTRAL_CWD" && XDG_CONFIG_HOME="$BENCH/$cond" timeout "$TIMEOUT" opencode --standalone run --archived -m "$MODEL" "$prompt") >"$tmp" 2>"$err" && [[ -s "$tmp" ]]; then
      mv "$tmp" "$out"
      return 0
    fi
    rm -f "$tmp"
    if (( attempt < RETRIES )); then
      wait=$((RETRY_WAIT * (1 << (attempt - 1))))
      printf '%s retry %s/%s-%s attempt=%s/%s wait=%ss\n' "$(date -Is)" "$cond" "$probe" "$rep" "$attempt" "$RETRIES" "$wait" >> "$RUN_DIR/retries.log"
      sleep "$wait"
    else
      printf '%s FAILED %s/%s-%s attempts=%s\n' "$(date -Is)" "$cond" "$probe" "$rep" "$RETRIES" >> "$RUN_DIR/retries.log"
    fi
  done
  return 1
}

# --- main ------------------------------------------------------------------

build_replica control
build_replica treatment
verify_replica control
verify_replica treatment

(( REPS > 0 )) || { echo "reps=0: build/verify done, no runs."; exit 0; }

if [[ -n "$RUN_DIR_ARG" ]]; then
  RUN_DIR="$RUN_DIR_ARG"
else
  RUN_DIR="$BENCH/runs/$(date +%Y%m%d-%H%M%S)"
fi
mkdir -p "$RUN_DIR/control" "$RUN_DIR/treatment"
touch "$RUN_DIR/retries.log"

mapfile -t PROBES < <(cd "$PROMPTS_DIR" && printf '%s\n' *.txt | sed 's/\.txt$//' | sort)
if [[ -n "$PROBE" ]]; then
  [[ -f "$PROMPTS_DIR/$PROBE.txt" ]] || { echo "no such probe: $PROBE" >&2; exit 1; }
  PROBES=("$PROBE")
fi

echo "runs: $RUN_DIR (reps=$REPS jobs=$JOBS probes=${PROBES[*]})"
fail=0
total=$((REPS * ${#PROBES[@]}))
done_count=0
started=$(date +%s)
progress() {
  local width=24 filled elapsed eta line bar rem=0
  filled=$((done_count * width / total))
  elapsed=$(( $(date +%s) - started ))
  eta="--"
  if (( done_count > 0 )); then
    rem=$((elapsed * (total - done_count) / done_count))
    eta=$(printf '%02dm%02ds' $((rem / 60)) $((rem % 60)))
  fi
  printf -v bar '%*s' "$filled" ''
  bar="${bar// /#}"
  printf -v line '%*s' "$((width - filled))" ''
  line="${line// /-}"
  line="[$bar$line] $done_count/$total ($((done_count * 100 / total))%) elapsed $(printf '%02dm%02ds' $((elapsed / 60)) $((elapsed % 60))) ETA $eta"
  if [[ -t 1 ]]; then
    printf '\r%s' "$line"
    if (( done_count == total )); then printf '\n'; fi
  else
    printf '%s\n' "$line"
  fi
}
progress
for (( rep=1; rep<=REPS; rep++ )); do
  for probe in "${PROBES[@]}"; do
    if (( JOBS >= 2 )); then
      run_cell control   "$probe" "$rep" & p1=$!
      run_cell treatment "$probe" "$rep" & p2=$!
      wait "$p1" || fail=1
      wait "$p2" || fail=1
    else
      run_cell control   "$probe" "$rep" || fail=1
      run_cell treatment "$probe" "$rep" || fail=1
    fi
    done_count=$((done_count + 1))
    progress
  done
done

(( fail == 0 )) && echo "all cells OK" || echo "some cells FAILED (see $RUN_DIR/retries.log)"
exit "$fail"

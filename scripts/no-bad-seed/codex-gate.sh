#!/usr/bin/env bash
# No Bad Seed review gate. Runs a Codex review of the current changes.
# Exit codes: 0 = PASS, 1 = BLOCK (or no clear verdict), 3 = Codex missing or failed.
# Usage: scripts/no-bad-seed/codex-gate.sh [--uncommitted | --base <branch>]
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
prompt_file="$root/scripts/no-bad-seed/review-prompt.md"
out_dir="$root/.no-bad-seed"
out="$out_dir/last-review.md"
mkdir -p "$out_dir"

if ! command -v codex >/dev/null 2>&1; then
  echo "codex CLI not found. Review the diff yourself with $prompt_file and report that no Codex review ran." >&2
  exit 3
fi

scope=("${@:---uncommitted}")
if ! codex review "${scope[@]}" "$(cat "$prompt_file")" >"$out" 2>&1; then
  echo "codex review failed; see $out" >&2
  exit 3
fi

verdict="$(grep -E '^VERDICT: (PASS|BLOCK)$' "$out" | tail -n 1 || true)"
echo "Review saved to $out"
if [[ "$verdict" == "VERDICT: PASS" ]]; then
  echo "$verdict"
  exit 0
fi
echo "${verdict:-VERDICT: BLOCK (no clear verdict)}"
exit 1

#!/usr/bin/env bash
# Never print private site content, model responses or raw errors in public CI logs.
set -euo pipefail

response="$RUNNER_TEMP/claude.json"
status=0
claude -p --restricted --no-session-persistence --max-turns 60 --output-format json \
  --tools "Read,Glob,Grep,Edit" --allowedTools "Read,Glob,Grep,Edit(content/docs/**)" \
  -- "qas-cli $VERSION just published to npm. Follow the instructions below.
$(cat ../.github/release-docs.md)" > "$response" 2> "$RUNNER_TEMP/claude.stderr" || status=$?

if (( status == 0 )) && jq -er '
  select(.type == "result" and .subtype == "success" and .is_error == false)
  | .result | strings | select(test("\\S"))
' "$response" > "$RUNNER_TEMP/summary.md" 2>/dev/null; then
  exit 0
fi

details=$(jq -er '
  (if .subtype == "error_max_turns" then "turn limit reached"
   elif .api_error_status == 401 or .api_error_type == "authentication_error" then "authentication failed"
   elif .subtype == "error_during_execution" then "execution failed"
   elif .is_error then "API or model error"
   else "missing or invalid summary" end) as $reason
  | (.num_turns | if type == "number" then . else "unknown" end) as $turns
  | "\($reason), turns: \($turns)"
' "$response" 2>/dev/null) || details="missing or invalid JSON response"
echo "::error::Claude failed (exit $status, $details)"
exit 1

#!/usr/bin/env bash
# Exercise the release scripts without network access or credentials.
set -euo pipefail

scripts=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export RUNNER_TEMP="$tmp" GITHUB_OUTPUT="$tmp/output" SITE=mock VERSION=1.0.0
export RELEASE_TAG=v1.0.0 GITHUB_REPOSITORY=mock/cli GITHUB_SERVER_URL=https://example.org
export GIT_CONFIG_GLOBAL=/dev/null
mkdir -p review/content/docs .github
cp "$scripts/release-docs.md" .github/

gh() {
  case "$1 $2" in
    'pr list') echo "${existing:-}" ;;
    'pr create') cat > "$RUNNER_TEMP/body"; return "${failure:-0}" ;;
    *) exit 2 ;;
  esac
}
claude() {
  echo 'private stderr' >&2
  echo "$mock_response"
  return "${failure:-0}"
}
export -f gh claude

cd review
export mock_response='{"type":"result","subtype":"success","is_error":false,"result":"Update CLI examples"}'
bash "$scripts/update-docs.sh"
grep -qx 'Update CLI examples' ../summary.md
for mock_response in '{"is_error":true,"subtype":"success","api_error_status":401,"result":"private","num_turns":1}' \
                '{"subtype":"error_max_turns","num_turns":60}' 'private malformed output'; do
  if log=$(failure=1 bash "$scripts/update-docs.sh" 2>&1); then exit 1; fi
  [[ "$log" != *private* ]]
  case "$mock_response" in
    *401*) [[ "$log" == *'authentication failed, turns: 1'* ]] ;;
    *max_turns*) [[ "$log" == *'turn limit reached, turns: 60'* ]] ;;
    *) [[ "$log" == *'invalid JSON'* ]] ;;
  esac
done

cd ..
git init -q --bare origin
git init -q site
cd site
git remote add origin ../origin
mkdir -p content/docs
echo old > content/docs/page.mdx
git add .
git -c user.name=test -c user.email=test@example.org commit -qm initial
cp content/docs/page.mdx ../review/content/docs/

pr() { bash "$scripts/open-docs-pr.sh" "$@"; }
pr check
grep -qx 'generate=true' "$GITHUB_OUTPUT"
echo 'NO_CHANGES.' > ../summary.md
log=$(pr create)
[[ $log == *'::warning::'* ]]
[[ ! -f ../body ]]

# A Markdown hard break must survive a failed PR creation and retry.
echo 'new  ' > ../review/content/docs/page.mdx
echo 'Update CLI examples' > ../summary.md
if failure=1 pr create; then exit 1; fi
git --git-dir=../origin show docs/qas-cli-1.0.0:content/docs/page.mdx | grep -qx 'new  '
echo NO_CHANGES > ../summary.md
: > "$GITHUB_OUTPUT"
: > ../body
pr check
[[ ! -s "$GITHUB_OUTPUT" ]]
grep -qx 'Update CLI examples' ../body
grep -q '/releases/tag/v1.0.0' ../body
: > ../body
existing=https://example.org/pr pr check
[[ ! -s ../body && ! -s "$GITHUB_OUTPUT" ]]

export VERSION=1.0.1 RELEASE_TAG=v1.0.1
echo newer > ../review/content/docs/page.mdx
echo NO_CHANGES > ../summary.md
log=$(pr create)
[[ $log == *'::warning::'* ]]
grep -qx 'Review the documentation changes for qas-cli 1.0.1.' ../body

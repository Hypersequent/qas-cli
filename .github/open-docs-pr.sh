#!/usr/bin/env bash
# Run from the sparse site checkout. Only copy edits to existing docs from Claude's workspace.
set -euo pipefail

branch="docs/qas-cli-$VERSION"
git config credential.helper '!gh auth git-credential'
existing=$(gh pr list --repo "$SITE" --head "$branch" --state all --json url --jq '.[0].url')
if [[ -n "$existing" ]]; then
  echo "Already proposed in $existing"
  exit 0
fi

# A retry after a successful push but failed PR creation can reuse the branch.
if [[ -z "$(git ls-remote --heads origin "refs/heads/$branch")" ]]; then
  while IFS= read -r -d '' file; do
    cp "../review/$file" "$file"
  done < <(find content/docs -type f \( -name '*.md' -o -name '*.mdx' \) -print0)

  if git diff --quiet -- content/docs; then
    grep -qx 'NO_CHANGES' "$RUNNER_TEMP/summary.md"
    echo 'No documentation changes needed.'
    exit 0
  fi

  git diff --check -- content/docs > /dev/null
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git commit -qm "docs(cli): update for qas-cli $VERSION" -- content/docs
  git push origin "HEAD:refs/heads/$branch"
fi

{
  echo "Released in [$GITHUB_REPOSITORY $VERSION]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/releases/tag/$GITHUB_REF_NAME)."
  echo
  cat "$RUNNER_TEMP/summary.md"
} | gh pr create --repo "$SITE" --base main --head "$branch" \
  --title "docs(cli): update for qas-cli $VERSION" --body-file -

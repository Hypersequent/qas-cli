#!/usr/bin/env bash
# Run from the sparse site checkout.
set -euo pipefail

branch="docs/qas-cli-$VERSION"
title="docs(cli): update for qas-cli $VERSION"
summary="$RUNNER_TEMP/summary.md"
git config credential.helper '!gh auth git-credential'

if [[ $1 == check ]]; then
  existing=$(gh pr list --repo "$SITE" --head "$branch" --state all --json url --jq '.[0].url')
  if [[ -n "$existing" ]]; then
    echo "Already proposed in $existing"
    exit 0
  fi

  remote=$(git ls-remote --heads origin "refs/heads/$branch")
  if [[ -z "$remote" ]]; then
    echo 'generate=true' >> "$GITHUB_OUTPUT"
    exit 0
  fi

  # A previous attempt pushed successfully but failed to open the PR.
  git fetch --quiet origin "refs/heads/$branch"
  git log -1 --format=%b FETCH_HEAD > "$summary"
else
  # Only copy edits to existing docs from Claude's workspace.
  while IFS= read -r -d '' file; do
    cp "../review/$file" "$file"
  done < <(find content/docs -type f \( -name '*.md' -o -name '*.mdx' \) -print0)

  if git diff --quiet -- content/docs; then
    if [[ $(cat "$summary") != NO_CHANGES ]]; then
      echo '::warning::Claude edited no existing page but did not return NO_CHANGES.'
    fi
    echo 'No documentation changes needed.'
    exit 0
  fi
fi

if ! grep -q '[[:alnum:]]' "$summary" || grep -Eq '^[^[:alnum:]]*NO_CHANGES[^[:alnum:]]*$' "$summary"; then
  echo '::warning::No usable summary for the documentation edits. Using a generic description.'
  echo "Review the documentation changes for qas-cli $VERSION." > "$summary"
fi

if [[ $1 == create ]]; then
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  { echo "$title"; echo; cat "$summary"; } | git commit -q -F - -- content/docs
  git push origin "HEAD:refs/heads/$branch"
fi

{
  echo "Released in [$GITHUB_REPOSITORY $VERSION]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/releases/tag/$RELEASE_TAG)."
  echo
  cat "$summary"
} | gh pr create --repo "$SITE" --base main --head "$branch" --title "$title" --body-file -

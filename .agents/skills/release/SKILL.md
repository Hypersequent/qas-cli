---
name: release
description: Prepare or publish a qas-cli release, or resume its QA Sphere site documentation update after publication.
---

## Prepare

- Compare the target commit with the previous reachable `vX.Y.Z` tag listed in `npm view qas-cli versions --json` (strip the `v` for lookup). Skip unpublished tags. For an already published target, go straight to the site review.
- Check whether `main` already has the intended version bump. Otherwise propose a version from the user-visible changes and bump `package.json` and `skills/qas-cli/SKILL.md` together in a release PR.
- Follow the `getAgents()` release checklist in `CLAUDE.md`. Run `pnpm build` and check the README and bundled skill against the built CLI help. Run `pnpm check` and `pnpm test`.

## Publish

With release approval, publish a GitHub release tagged `vX.Y.Z` at the reviewed commit on `main`. Highlight breaking changes and migration steps in the notes. Publishing triggers `.github/workflows/npm.yml`. Watch the run and verify `npm view qas-cli@X.Y.Z version` before proceeding. A green run can mean publication was skipped.

## Review the site

- In `Hypersequent/qasphere-site`, compare the changes between the two release tags with `content/docs/cli/` and affected guides under `content/docs/integrations/{result-upload,ci-cd}/`. Check open PRs for the same changes and flag overlaps. Skip changes already covered.
- Verify examples and defaults against the tagged source. Keep the command tree in `cli/public-api.mdx` in help order, including nested commands. Use the shipped version for new features and preserve existing minimum versions.
- Validate changes using the site's instructions and open a site PR linking the release. Report the release and PR links, or explain why no PR was needed. Keep private site details out of public release notes.

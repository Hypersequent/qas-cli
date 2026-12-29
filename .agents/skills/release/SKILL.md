---
name: release
description: Prepare or publish a qas-cli release, or resume its QA Sphere site documentation update after publication.
---

## 1. Open the version bump PR

- Compare `main` with the last reachable release tag whose version appears in `npm view qas-cli versions --json`. Skip unpublished tags. If the target is already on npm, resume at step 4.
- Choose the version from user-visible changes. Update `package.json` and `metadata.version` in `skills/qas-cli/SKILL.md` together. Reuse any open or merged bump PR for that version.

### Agent table

Compare `getAgents()` in `src/utils/skill.ts` with [upstream agent definitions](https://github.com/vercel-labs/skills/blob/main/src/agents/definitions.ts) for every supported agent.

- Match `globalSkillsDir` and `detectInstalled`. When `skillsDir` is `.agents/skills` and `globalReadsCanonical !== false`, use the shared directory directly. A separate link loads the skill twice.
- Keep displaced paths in `legacySkillsDirs` for refresh and cleanup. Test migration from the previous release, including preservation of user files. Flag any old path still used by another agent.

### Before opening the PR

Run `pnpm build`, compare the README and bundled skill with CLI help, then run `pnpm check` and `pnpm test`. Include agent changes, upgrade instructions and any PRs required before publication in the bump PR, as in [#134](https://github.com/Hypersequent/qas-cli/pull/134).

## 2. Wait for a human to merge

Share the PR link and wait for a human to merge it. Never merge it yourself. Before publishing, verify the bump and all required PRs are on `main`. Check changes since the bump and confirm both version fields at the release commit.

## 3. Publish

With release approval, publish the GitHub release tagged `vX.Y.Z` at that exact commit. Include breaking changes and migration steps from the bump PR. Watch `.github/workflows/npm.yml` and verify `npm view qas-cli@X.Y.Z version`. A green run can mean publication was skipped.

## 4. Open the qasphere-site PR

- In `Hypersequent/qasphere-site`, compare the diff from the previous npm-published tag to the target tag with `content/docs/cli/` and affected guides under `content/docs/integrations/{result-upload,ci-cd}/`. Check open PRs for the same changes and flag overlaps. Skip changes already covered.
- Verify examples and defaults against the tagged source. Keep the command tree in `cli/public-api.mdx` in help order, including nested commands. Keep version guidance at the command group level and point readers to `--help` for their installed version.
- Document current behavior and distinguish CLI checks from server limits. Keep one-time migrations and changes to flag validation in the release notes.
- Validate changes using the site's instructions and open a site PR linking the release. Report the release and PR links, or explain why no PR was needed. Keep private site details out of public release notes.

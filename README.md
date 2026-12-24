# QAS CLI

[![npm version](https://img.shields.io/npm/v/qas-cli.svg)](https://www.npmjs.com/package/qas-cli)
[![license](https://img.shields.io/npm/l/qas-cli)](https://github.com/Hypersequent/qas-cli/blob/main/LICENSE)
[![CI](https://github.com/Hypersequent/qas-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/Hypersequent/qas-cli/actions/workflows/ci.yml)

## Table of Contents

- [Description](#description)
- [Example Workflows](#example-workflows)
- [Installation](#installation)
  - [Requirements](#requirements)
  - [Via NPX](#via-npx)
  - [Via NPM](#via-npm)
- [Shell Completion](#shell-completion)
- [Authentication](#authentication)
  - [Other auth commands](#other-auth-commands)
  - [Credential resolution order](#credential-resolution-order)
  - [Manual configuration](#manual-configuration)
- [Command: `api`](#command-api)
  - [API Command Tree](#api-command-tree)
- [Commands: `junit-upload`, `playwright-json-upload`, `allure-upload`](#commands-junit-upload-playwright-json-upload-allure-upload)
  - [Options](#options)
  - [Run Name Template Placeholders](#run-name-template-placeholders)
  - [Usage Examples](#usage-examples)
- [Test Report Requirements](#test-report-requirements)
  - [JUnit XML](#junit-xml)
  - [Playwright JSON](#playwright-json)
  - [Allure](#allure)
  - [Run-Level Logs](#run-level-logs)
- [AI Agent Skill](#ai-agent-skill)
- [Development](#development-for-those-who-want-to-contribute-to-the-tool)

## Description

QAS CLI (`qasphere`) is the official command-line interface for [QA Sphere](https://qasphere.com/). It exposes the full QA Sphere public API and supports the following use cases:

- **Ad-hoc terminal use** — run one-off `qasphere api <resource> <action>` commands to inspect or change QA Sphere state. Every command prints JSON to stdout for easy inspection or piping into tools like `jq`. See [Command: `api`](#command-api).
- **Scripts and CI/CD automation** — orchestrate QA Sphere projects, folders, test cases, milestones, runs, and results from shell scripts and CI pipelines. The same `api` commands that work for one-off use compose cleanly into automated flows. See [Example Workflows](#example-workflows).
- **Test result uploads** — upload JUnit XML, Playwright JSON, and Allure result directories at the end of an automated test run. The CLI matches test case markers to QA Sphere test cases and attaches files. See [Commands: `junit-upload`, `playwright-json-upload`, `allure-upload`](#commands-junit-upload-playwright-json-upload-allure-upload).
- **AI agents** — the project ships a [SKILL.md](./skills/qas-cli/SKILL.md) so coding agents (Claude Code, Cursor, etc.) can operate QA Sphere on the user's behalf — listing projects, authoring test cases, opening and closing runs, recording results, and more. See [AI Agent Skill](#ai-agent-skill).

## Example Workflows

The examples below show what end-to-end automation with `qas-cli` looks like. They assume `QAS_URL` and `QAS_TOKEN` are configured (see [Environment](#environment)) and use [`jq`](https://stedolan.github.io/jq/) for JSON parsing. For the full list of resources and actions, see the [API Command Tree](#api-command-tree).

**1. Open a run, post results, and close it** — useful when results come from a tool that doesn't produce JUnit/Playwright/Allure output:

```bash
RUN_ID=$(qasphere api runs create --project-code PRJ \
  --title "Smoke $(date +%Y-%m-%d)" --type static \
  --query-plans '[{"tcaseIds": ["4", "5"]}]' | jq -r '.id')

qasphere api results batch-create --project-code PRJ --run-id "$RUN_ID" \
  --items '[{"tcaseId": "4", "status": "passed"}, {"tcaseId": "5", "status": "failed", "comment": "timeout on /cart"}]'

qasphere api runs close --project-code PRJ --run-id "$RUN_ID"
```

**2. Run progress report** — list open runs with their pass/fail/open counts:

```bash
qasphere api runs list --project-code PRJ --closed false --include statusCounts \
  | jq '.data[] | {title, passed: .statusCounts.passed, failed: .statusCounts.failed, open: .statusCounts.open, total: .statusCounts.all}'
```

**3. Pair the API with the result uploader** — pre-create a run with custom metadata in CI, then upload automation results into it:

```bash
RUN_ID=$(qasphere api runs create --project-code PRJ \
  --title "CI build $BUILD_NUMBER" --type static \
  --query-plans '[{"tcaseIds": ["4"]}]' \
  --milestone-id 7 | jq -r '.id')

qasphere junit-upload -r "$QAS_URL/project/PRJ/run/$RUN_ID" ./test-results.xml
```

**4. File a Jira issue for a failure and link it to the result** — the result links back to the issue, and the issue to the result:

```bash
JIRA_ID=$(qasphere api integrations list --project-code PRJ \
  | jq -r '.integrations[] | select(.type == "jira") | .id')

ISSUE=$(qasphere api integrations jira issues create --project-code PRJ \
  --integration-id "$JIRA_ID" --issue-type-id 10001 --summary "Checkout times out")

qasphere api results create --project-code PRJ --run-id "$RUN_ID" --tcase-id 5 \
  --status failed --comment "timeout on /cart" \
  --links "$(jq -c --arg i "$JIRA_ID" '[{integrationId: $i, url, text: .key, meta: {id}}]' <<< "$ISSUE")"
```

**5. AI agent workflows — reports and visualizations** — once the [skill](#ai-agent-skill) is registered with a coding agent (Claude Code, Cursor, etc.), the agent can drive ad-hoc reporting, dashboards, and charts in natural language. Under the hood it calls `qasphere api ...` to fetch the data, then renders it however the conversation needs (Markdown tables, matplotlib/Plotly charts, HTML/SVG, CSV exports, etc.). Example prompts:

- _"Plot the pass rate of the last 20 closed runs in project PRJ as a line chart."_ — agent calls `qasphere api runs list --project-code PRJ --closed true --include statusCounts`, computes `passed / all` per run from `statusCounts`, renders the chart.
- _"Which folders in PRJ have the most failing tests this week?"_ — agent combines `runs list`, `runs test-cases list`, and `folders list` to aggregate failures by folder.
- _"Generate a markdown summary of run 42 with the pass/fail breakdown and a list of failing test case titles."_ — agent calls `runs test-cases list --project-code PRJ --run-id 42` and formats the output.

Because the agent reads the same `--help` output a human would, you don't need to pre-script the queries — describe the report you want and let the agent compose the API calls.

## Installation

### Requirements

Node.js version 22.0.0 or higher.

### Via NPX

Simply run `npx qas-cli`. On first use, you'll need to agree to download the package. You can use `npx qas-cli` in all contexts instead of the `qasphere` command.

Verify installation: `npx qas-cli --version`

**Note:** npx caches packages. To ensure latest version, clear cache with `npx clear-npx-cache`.

### Via NPM

```bash
npm install -g qas-cli
```

Verify installation: `qasphere --version`

**Update:** Run `npm update -g qas-cli` to get the latest version.

## Shell Completion

The CLI supports shell completion for commands and options. To enable it, append the completion script to your shell profile:

**Zsh:**

```bash
qasphere completion >> ~/.zshrc
```

**Bash:**

```bash
qasphere completion >> ~/.bashrc
```

Then restart your shell or source the profile (e.g., `source ~/.zshrc`). After that, pressing `Tab` will autocomplete commands and options.

## Authentication

### OAuth (recommended)

The recommended way to authenticate is using the interactive login command:

```bash
qasphere auth login
```

This opens your browser to complete authentication and securely stores your credentials in the system keyring. If a keyring is not available, credentials are stored in `~/.config/qasphere/credentials.json` with restricted file permissions.

If it finds AI coding agents on your machine (Claude Code, Codex, Cursor, etc.) without the current [agent skill](#ai-agent-skill), login then offers to install it.

OAuth sessions are valid for 90 days. The 90-day window resets every time the CLI is used — as long as you keep running `qasphere` commands, you won't need to re-authenticate. `qasphere auth status` shows the current remaining time.

Other auth commands:

```bash
qasphere auth status    # Show current authentication status
qasphere auth logout    # Clear stored credentials
```

### API Key

Instead of using `auth login`, you can manually set the required variables:

- `QAS_TOKEN` - QA Sphere API token (see [docs](https://qasphere.com/docs/api/authentication/) if you need help generating one)
- `QAS_URL` - Base URL of your QA Sphere instance (e.g., `https://qas.eu2.qasphere.com`)

These variables can be defined as environment variables, in a `.env` file, or in a `.qaspherecli` configuration file:

```sh
# .qaspherecli
QAS_TOKEN=your_token
QAS_URL=https://qas.eu1.qasphere.com
```

### Credential resolution order

OAuth (`auth login`) is the recommended source. The CLI resolves credentials in the following order (first match wins):

1. `QAS_TOKEN` and `QAS_URL` environment variables
2. `.env` file in the current working directory
3. System keyring (set by `qasphere auth login`)
4. `~/.config/qasphere/credentials.json` (fallback when keyring is unavailable)
5. `.qaspherecli` file in the current directory or any parent directory

## Command: `api`

The `api` command provides direct access to the QA Sphere public API from the command line. Outputting JSON to stdout for easy scripting and piping.

### API Command Tree

```
qasphere api <resource> <action> [options]
```

Each line lists the options a command requires. Commands that send a request body also take it whole with `--body '<json>'` or `--body-file <path>`, and their field options override its keys. Run any command with `-h` to see all of its options.

```
qasphere api
├── ai-rules
│   └── list --project-code                                                       # List AI rules that apply in a project
├── audit-logs
│   └── list                                                                      # List audit log entries
├── configurations
│   ├── list --project-code                                                       # List configurations
│   ├── get --project-code --configuration-id                                     # Get configuration
│   ├── create --project-code --title                                             # Create configuration
│   ├── update --project-code --configuration-id --title                          # Rename configuration
│   └── delete --project-code --configuration-id                                  # Delete configuration
├── custom-fields
│   └── list --project-code                                                       # List custom fields
├── files
│   └── upload --file                                                             # Upload a file attachment
├── folders
│   ├── list --project-code                                                       # List folders
│   ├── get --project-code --folder-id                                            # Get folder
│   ├── tree --project-code                                                       # Get folder tree
│   ├── path --project-code --folder-id                                           # Get folder path
│   ├── create --project-code --title                                             # Create folder
│   ├── bulk-create --project-code --folders                                      # Create/update folders
│   ├── update --project-code --folder-id                                         # Rename folder or edit its comment
│   ├── move --project-code --new-parent-id --items                               # Move folders
│   ├── copy --project-code --folder-ids                                          # Copy folders
│   └── delete --project-code --folder-ids                                        # Delete folders (to trash)
├── integrations
│   ├── list --project-code                                                       # List a project's integrations
│   ├── get --project-code --integration-id                                       # Get integration
│   ├── jira
│   │   ├── issues
│   │   │   ├── search --project-code --integration-id                            # Search Jira issues
│   │   │   ├── get --project-code --integration-id --issue-id                    # Get Jira issue
│   │   │   └── create --project-code --integration-id --summary --issue-type-id  # Create Jira issue
│   │   └── issue-types
│   │       ├── list --project-code --integration-id                              # List Jira issue types
│   │       └── fields --project-code --integration-id --issue-type-id            # List an issue type's fields
│   ├── github
│   │   └── issues
│   │       ├── get --project-code --integration-id --issue-number                # Get GitHub issue
│   │       └── create --project-code --integration-id --summary                  # Create GitHub issue
│   └── linear
│       └── issues
│           ├── search --project-code --integration-id                            # Search Linear issues
│           ├── get --project-code --integration-id --issue-id                    # Get Linear issue
│           └── create --project-code --integration-id --summary                  # Create Linear issue
├── milestones
│   ├── list --project-code                                                       # List milestones
│   ├── get --project-code --milestone-id                                         # Get milestone
│   ├── create --project-code --title                                             # Create milestone
│   ├── update --project-code --milestone-id                                      # Rename milestone
│   ├── archive --project-code --milestone-id                                     # Archive milestone, closing its plans and runs
│   ├── unarchive --project-code --milestone-id                                   # Unarchive milestone
│   └── delete --project-code --milestone-id                                      # Delete milestone with its plans and runs (to trash)
├── projects
│   ├── list                                                                      # List all projects
│   ├── get --project-code                                                        # Get project
│   ├── create --code --title                                                     # Create project
│   ├── update --project-code                                                     # Update project (owner/admin)
│   └── users
│       └── list --project-code                                                   # List users with access to project
├── reports
│   ├── list --project-code                                                       # List reports
│   ├── get --project-code --report-id                                            # Get report (what it covers, not its data)
│   ├── create --project-code --type --name                                       # Create report
│   ├── update --project-code --report-id --name                                  # Rename report
│   └── delete --project-code --report-ids                                        # Delete reports
├── requirements
│   ├── list --project-code                                                       # List requirements
│   ├── get --project-code --requirement-id                                       # Get requirement
│   ├── create --project-code --text                                              # Create requirement
│   ├── update --project-code --requirement-id                                    # Update requirement
│   └── delete --project-code --requirement-id                                    # Delete requirement
├── results
│   ├── get --project-code --run-id --result-id                                   # Get result
│   ├── daily-stats --project-code                                                # Count results added each day
│   ├── create --project-code --run-id --tcase-id --status                        # Create result
│   ├── batch-create --project-code --run-id --items                              # Batch create results
│   └── update --project-code --run-id --result-id                                # Edit a result's comment, time taken or links
├── runs
│   ├── list --project-code                                                       # List runs
│   ├── list-assigned                                                             # List open runs assigned to you
│   ├── open-status-counts --project-code                                         # Status counts of open runs
│   ├── get --project-code --run-id                                               # Get run
│   ├── selections --project-code --run-id                                        # Get a run's query plans
│   ├── folders --project-code --run-id                                           # Get a run's folder tree
│   ├── status-counts --project-code --run-id                                     # Count a run's test cases by status
│   ├── preview --project-code --run-type --query-plans                           # Preview a selection's test cases
│   ├── create --project-code --title --type --query-plans                        # Create run
│   ├── clone --project-code --run-id --title                                     # Clone run
│   ├── update --project-code --run-id                                            # Update run
│   ├── close --project-code --run-id                                             # Close run
│   ├── reopen --project-code --run-id                                            # Reopen run
│   ├── bulk-close --project-code --run-ids                                       # Close runs
│   ├── bulk-reopen --project-code --run-ids                                      # Reopen runs
│   ├── move --project-code --run-ids --milestone-id                              # Move runs to milestone
│   ├── delete --project-code --run-ids                                           # Delete runs (to trash)
│   ├── test-cases
│   │   ├── list --project-code --run-id                                          # List test cases in run
│   │   ├── get --project-code --run-id --tcase-id                                # Get test case in run
│   │   ├── update-version --project-code --run-id --tcase-id                     # Move to the latest test case version
│   │   └── assign --project-code --run-id --tcase-ids --assignee-id              # Assign or unassign test cases in run
│   ├── logs
│   │   ├── list --project-code --run-id                                          # List run logs
│   │   └── create --project-code --run-id --comment                              # Create run log
│   └── time-trackers
│       ├── list-running --project-code --run-id                                  # List running time trackers
│       ├── get --project-code --run-id --tcase-id                                # Get tracked time
│       ├── start --project-code --run-id --tcase-id                              # Start or resume the timer
│       ├── pause --project-code --run-id --tcase-id                              # Pause the timer
│       └── set --project-code --run-id --tcase-id --duration                     # Replace tracked time and pause the timer
├── settings
│   ├── list-statuses                                                             # List result statuses
│   └── update-statuses --statuses                                                # Update custom statuses
├── shared-preconditions
│   ├── list --project-code                                                       # List shared preconditions
│   ├── get --project-code --id                                                   # Get shared precondition
│   ├── create --project-code --title --text                                      # Create shared precondition
│   ├── update --project-code --id                                                # Update shared precondition
│   └── delete --project-code --id                                                # Delete shared precondition
├── shared-steps
│   ├── list --project-code                                                       # List shared steps
│   ├── get --project-code --id                                                   # Get shared step
│   ├── create --project-code --title --sub-steps                                 # Create shared step
│   ├── update --project-code --id                                                # Update shared step
│   └── delete --project-code --id                                                # Delete shared step
├── tags
│   ├── list --project-code                                                       # List tags
│   ├── create --project-code --title                                             # Create tag
│   ├── update --project-code --tag-id --title                                    # Update tag
│   ├── rename --project-code --tags                                              # Rename several tags
│   └── delete --project-code --tag-ids                                           # Delete tags
├── test-cases
│   ├── list --project-code                                                       # List test cases
│   ├── count --project-code                                                      # Count test cases
│   ├── daily-stats --project-code                                                # Daily test case counts
│   ├── get --project-code --tcase-id                                             # Get test case
│   ├── get-version --project-code --tcase-id --tcase-version                     # Get a test case version
│   ├── create --project-code --title --type --folder-id --priority               # Create test case
│   ├── copy --project-code --tcase-ids --target-folder-id                        # Copy test cases
│   ├── update --project-code --tcase-id                                          # Update test case
│   ├── rollback --project-code --tcase-id --tcase-version                        # Roll back to a version
│   ├── move --project-code --new-parent-id --items                               # Move test cases
│   ├── update-priority --project-code --tcase-ids --priority                     # Set priority
│   ├── update-tags --project-code --tcase-ids                                    # Add/remove tags
│   ├── update-requirements --project-code --tcase-ids                            # Add/remove requirements
│   ├── delete --project-code --tcase-ids                                         # Delete test cases (to trash)
│   └── results
│       └── list --project-code --tcase-id                                        # List a test case's result history
├── test-plans
│   ├── list --project-code                                                       # List test plans
│   ├── get --project-code --plan-id                                              # Get test plan with its runs
│   ├── create --project-code --title --runs                                      # Create test plan
│   ├── update --project-code --plan-id                                           # Update test plan
│   ├── update-run --project-code --plan-id --run-id                              # Update a run of a test plan
│   ├── close --project-code --plan-id                                            # Close test plan and its runs
│   ├── reopen --project-code --plan-id                                           # Reopen test plan and its runs
│   ├── move --project-code --plan-ids --milestone-id                             # Move test plans to milestone
│   └── delete --project-code --plan-id                                           # Delete test plan with its runs (to trash)
├── trash
│   ├── list --project-code                                                       # List trash entries
│   └── restore --project-code --ids                                              # Restore trash entries
└── users
    └── list                                                                      # List all users
```

Note: `qasphere api files upload --file ...` uses the public batch upload endpoint internally and returns the first uploaded file from that response.

Deleted folders, test cases, runs, test plans and milestones go to the project's trash, where `qasphere api trash restore` brings them back within 60 days. A test plan comes back with its runs, and a milestone with its test plans and runs. Deleted tags, requirements, shared steps, shared preconditions, configurations and reports can't be restored.

`test-cases list` and `test-cases count`, and the run commands `runs test-cases list`, `runs folders` and `runs status-counts`, also filter by custom field, with `--cf-<system name> <value>` (system names come from `custom-fields list`). Repeat the option for several values of one field, which match with OR: `--cf-automation Automated --cf-automation Partial`.

Results and runs created with the CLI count as automated. To record a result a person reported, pass `--is-automated false` to `results create`, or set `"isAutomated": false` on the item in `results batch-create`. `runs create` and `runs clone` take the same flag for a run people execute manually, and test plan runs take `"isAutomated": false`.

### Pagination

List commands that take `--offset` and `--limit` return one page, as `{"total": N, "offset": O, "limit": L, "data": [...]}`. `--offset` defaults to 0 and `--limit` to 100, at most 1000; `--limit 0` returns only the total. Use `--offset` to read further pages. Most also take `--sort-field` and `--sort-order` (asc/desc). The `audit-logs list` command uses cursor-based pagination with `--after` and `--count` instead, and the Jira and Linear issue searches take `--next-page-token`: pass each response's `nextPageToken` until `isLast` is `true`.

## Commands: `junit-upload`, `playwright-json-upload`, `allure-upload`

The `junit-upload`, `playwright-json-upload`, and `allure-upload` commands upload test results to QA Sphere.

There are two modes for uploading results using the commands:

1. Upload to an existing test run by specifying its URL via `--run-url` flag
2. Create a new test run and upload results to it (when `--run-url` flag is not specified)

### Options

- `<files..>` / `<directories..>` - Input paths. Use report files for `junit-upload` and `playwright-json-upload`, and Allure results directories for `allure-upload`
- `-r`/`--run-url` - Upload results to an existing test run
- `--project-code`, `--run-name`, `--create-tcases` - Create a new test run and upload results to it
  - `--project-code` - Project code for creating new test run. It can also be auto detected from test case markers in the results, but this is not fully reliable, so it is recommended to specify the project code explicitly
  - `--run-name` - Optional name template for creating new test run. It supports `{env:VAR}`, `{YYYY}`, `{YY}`, `{MM}`, `{MMM}`, `{DD}`, `{HH}`, `{hh}`, `{mm}`, `{ss}`, `{AMPM}` placeholders (default: `Automated test run - {MMM} {DD}, {YYYY}, {hh}:{mm}:{ss} {AMPM}`)
  - `--create-tcases` - Automatically create test cases in QA Sphere for results that don't have valid test case markers. A mapping file (`qasphere-automapping-YYYYMMDD-HHmmss.txt`) is generated showing the sequence numbers assigned to each new test case (default: `false`)
- `--attachments` - Try to detect and upload any attachments with the test result
- `--force` - Ignore API request errors, invalid or duplicate test case mappings, or attachments
- `--ignore-unmatched` - Suppress individual unmatched test messages, show summary only
- `--skip-report-stdout` - Control when to skip stdout blocks from test report (choices: `on-success`, `never`; default: `never`)
- `--skip-report-stderr` - Control when to skip stderr blocks from test report (choices: `on-success`, `never`; default: `never`)
- `-h, --help` - Show command help

### Run Name Template Placeholders

The `--run-name` option supports the following placeholders:

- `{env:VARIABLE_NAME}` - Environment variables (e.g., `{env:BUILD_NUMBER}`, `{env:CI_COMMIT_SHA}`)
- `{YYYY}` - 4-digit year
- `{YY}` - 2-digit year
- `{MMM}` - 3-letter month (e.g., Jan, Feb, Mar)
- `{MM}` - 2-digit month
- `{DD}` - 2-digit day
- `{HH}` - 2-digit hour in 24-hour format
- `{hh}` - 2-digit hour in 12-hour format
- `{mm}` - 2-digit minute
- `{ss}` - 2-digit second

**Note:** The `--run-name` option is only used when creating new test runs (i.e., when `--run-url` is not specified).

### Usage Examples

Ensure the required environment variables are defined before running these commands.

**Note:** The following examples use `junit-upload`, but you can replace it with `playwright-json-upload` and adjust the file extension from `.xml` to `.json` to upload Playwright JSON reports instead.

1. Upload to an existing test run:

   ```bash
   qasphere junit-upload -r https://qas.eu1.qasphere.com/project/P1/run/23 ./test-results.xml
   ```

2. Create a new test run with default name template and upload results:

   ```bash
   qasphere junit-upload ./test-results.xml
   ```

   Project code is detected from test case markers in the results.

3. Create a new test run with name template without any placeholders and upload results:

   ```bash
   qasphere junit-upload --project-code P1 --run-name "v1.4.4-rc5" ./test-results.xml
   ```

4. Create a new test run with name template using environment variables and date placeholders and upload results:

   ```bash
   qasphere junit-upload --project-code P1 --run-name "CI Build {env:BUILD_NUMBER} - {YYYY}-{MM}-{DD}" ./test-results.xml
   ```

   If `BUILD_NUMBER` environment variable is set to `v1.4.4-rc5` and today's date is January 1, 2025, the run would be named "CI Build v1.4.4-rc5 - 2025-01-01".

5. Create a new test run with name template using date/time placeholders and create test cases for results without valid markers and upload results:

   ```bash
   qasphere junit-upload --project-code P1 --run-name "Nightly Tests {YYYY}/{MM}/{DD} {HH}:{mm}" --create-tcases ./test-results.xml
   ```

   If the current time is 10:34 PM on January 1, 2025, the run would be named "Nightly Tests 2025/01/01 22:34". This also creates new test cases in QA Sphere for any results that doesn't have a valid test case marker. A mapping file (`qasphere-automapping-YYYYMMDD-HHmmss.txt`) is generated showing the sequence numbers assigned to each newly created test case. Update your test cases to include the markers in the name, for future uploads.

6. Upload results with attachments:

   ```bash
   qasphere junit-upload --attachments ./test1.xml
   ```

7. Force upload even with missing test cases or attachments:

   ```bash
   qasphere junit-upload --force ./test-results.xml
   ```

8. Suppress unmatched test messages (useful during gradual test case linking):

   ```bash
   qasphere junit-upload --ignore-unmatched ./test-results.xml
   ```

   This will show only a summary like "Skipped 5 unmatched tests" instead of individual error messages for each unmatched test.

9. Skip stdout for passed tests to reduce result payload size:

   ```bash
   qasphere junit-upload --skip-report-stdout on-success ./test-results.xml
   ```

   This will exclude stdout from passed tests while still including it for failed, blocked, or skipped tests.

10. Skip both stdout and stderr for passed tests:

    ```bash
    qasphere junit-upload --skip-report-stdout on-success --skip-report-stderr on-success ./test-results.xml
    ```

    This is useful when you have verbose logging in tests but only want to see output for failures.

11. Upload Allure results from a directory:

    ```bash
    qasphere allure-upload -r https://qas.eu1.qasphere.com/project/P1/run/23 ./allure-results
    ```

12. Continue Allure upload when some `*-result.json` files are malformed (skip invalid files):

    ```bash
    qasphere allure-upload --force -r https://qas.eu1.qasphere.com/project/P1/run/23 ./allure-results
    ```

## Test Report Requirements

The QAS CLI maps test results from your reports (JUnit XML, Playwright JSON, or Allure) to corresponding test cases in QA Sphere. If a test result lacks a valid marker/reference, or multiple results resolve to the same run test case, the CLI will display an error unless you use `--create-tcases` to automatically create test cases, or `--ignore-unmatched`/`--force` to bypass the mapping issue.

### JUnit XML

Test case names in JUnit XML reports must include a QA Sphere test case marker. The following marker formats are supported (checked in order):

#### 1. Hyphenated Marker (all languages)

Format: `PROJECT-SEQUENCE` where **PROJECT** is your QA Sphere project code and **SEQUENCE** is the test case sequence number (minimum 3 digits, zero-padded if needed). The marker can appear anywhere in the test name and is matched case-insensitively.

**Examples:**

- `PRJ-002: Login with valid credentials`
- `Login with invalid credentials: PRJ-1312`

#### 2. Underscore-Separated Hyphenless Marker (pytest, Go, Rust, etc.)

For languages where test names are function identifiers and hyphens are not allowed, the CLI supports hyphenless markers separated by underscores. The test name must start with `test` (case-insensitive).

**Examples (pytest):**

- `test_prj002_login_with_valid_credentials`
- `test_login_with_invalid_credentials_prj1312`

#### 3. CamelCase Hyphenless Marker (Go, Java)

For CamelCase test function names, the CLI detects markers at the start (immediately after the `Test` prefix) or at the end of the name. The test name must start with `Test` (case-insensitive).

**Examples (Go):**

- `TestPrj002LoginWithValidCredentials` (marker at start)
- `TestLoginWithValidCredentialsPrj1312` (marker at end)

**Note:** Hyphenless matching (formats 2 and 3) is only available for `junit-upload`. For `playwright-json-upload`, only the hyphenated format is supported (or test annotations, see below).

### Playwright JSON

Playwright JSON reports support two methods for referencing test cases (checked in order):

1. **Test Annotations (Recommended)** - Add a [test annotation](https://playwright.dev/docs/test-annotations#annotate-tests) with:
   - `type`: `"test case"` (case-insensitive)
   - `description`: Full QA Sphere test case URL

   ```typescript
   test(
     'user login',
     {
       annotation: {
         type: 'test case',
         description: 'https://qas.eu1.qasphere.com/project/PRJ/tcase/123',
       },
     },
     async ({ page }) => {
       // test code
     }
   )
   ```

2. **Hyphenated Marker in Name** - Include the `PROJECT-SEQUENCE` marker in the test name (same format as JUnit XML format 1). Hyphenless markers are **not** supported for Playwright JSON

### Allure

Allure results use one `*-result.json` file per test in a results directory. `allure-upload` matches test cases using:

1. **TMS links (Recommended)** - `links[]` entries with:
   - `type`: `"tms"`
   - `url`: QA Sphere test case URL, e.g. `https://qas.eu1.qasphere.com/project/PRJ/tcase/123`
2. **TMS link name fallback** - If `url` is not a QA Sphere URL, a marker in `links[].name` is used (for example `PRJ-123`)
3. **Test case marker in name** - Marker in `name` field (same `PROJECT-SEQUENCE` format as JUnit XML)

Only Allure JSON result files (`*-result.json`) are supported. Legacy Allure 1 XML files are ignored.

### Run-Level Logs

Run-level logs are HTML messages attached to a test run rather than to a specific test case. They are useful for capturing CI/CD output, automation framework output, or any external system message produced during test execution.

The CLI automatically detects global or suite-level failures and uploads them as run-level logs to QA Sphere. These failures are typically caused by setup/teardown issues that aren't tied to specific test cases.

- **JUnit XML**: Suite-level `<system-err>` elements and empty-name `<testcase>` entries with `<error>` or `<failure>` (synthetic entries from setup/teardown failures, e.g., Maven Surefire) are extracted as run-level logs.
- **Playwright JSON**: Top-level `errors` array entries (global setup/teardown failures) are extracted as run-level logs.
- **Allure**: Failed or broken `befores`/`afters` fixtures in `*-container.json` files (e.g., session/module-level setup/teardown failures from pytest) are extracted as run-level logs.

Run-level logs can also be created manually via [`qasphere api runs logs create`](#api-command-tree).

## AI Agent Skill

qas-cli bundles a [SKILL.md](./skills/qas-cli/SKILL.md) that gives AI coding agents (Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot and others) full documentation of the CLI commands, options, and conventions, so they can drive QA Sphere on your behalf.

`qasphere auth login` offers to install the skill for the agents it detects. To install, check, or remove it yourself:

```bash
qasphere skill install                       # Install or update for every detected agent
qasphere skill install --agent claude-code   # Only the given agents; repeat --agent for several
qasphere skill status                        # Installed skill version per agent
qasphere skill uninstall                     # Remove from every agent
```

Run `qasphere skill install -h` for the list of supported agents. If it finds none of them, it still installs the skill to `~/.agents/skills/qas-cli/`. For agents that read neither, see [Other agents](https://qasphere.com/docs/cli/agent-skill/#other-agents).

The skill is written once to `~/.agents/skills/qas-cli/`, and symlinked into the skills directory of every other agent (e.g. `~/.claude/skills/qas-cli`). Where symlinks are unavailable, the agent gets a copy instead. Codex, Cursor, Gemini CLI, GitHub Copilot, and other agents that read `~/.agents/skills` load it from there, so they get it with any install and no link of their own. This is the same layout `npx skills add -g` uses, so either tool can update the other's install.

The skill version always matches the CLI version. When the CLI finds an older installed copy, it updates it on the next `qasphere` command. If it can't, for example inside an agent's sandbox, it warns at most once a day; run `qasphere skill install` from your terminal to update it.

## Development (for those who want to contribute to the tool)

This project uses [pnpm](https://pnpm.io/) (declared via the `packageManager` field — `corepack enable` will pick it up automatically).

1. Install and build: `pnpm install && pnpm build && pnpm link --global`
2. Get test account at [qasphere.com](https://qasphere.com/) (includes demo project)
3. Authenticate: run `qasphere auth login` (OAuth via browser — no API key to create or `.qaspherecli` to manage), or configure `QAS_TOKEN`/`QAS_URL` in a `.qaspherecli` file
4. Test with sample reports from [bistro-e2e](https://github.com/Hypersequent/bistro-e2e)

Tests: `pnpm test` (Vitest) and `cd mnode-test && ./docker-test.sh` (Node.js 22+ compatibility)

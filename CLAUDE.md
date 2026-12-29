# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

QAS CLI (`qas-cli`) is a Node.js CLI tool for uploading test automation results (JUnit XML / Playwright JSON / Allure results directories) to [QA Sphere](https://qasphere.com/). It matches test case references (e.g., `PRJ-123` markers or Allure TMS links) to QA Sphere test cases, creates or reuses test runs, and uploads results with optional attachments.

For releases, follow the [release skill](.agents/skills/release/SKILL.md).

## Commands

This project uses **pnpm** (declared via the `packageManager` field in `package.json`; run `corepack enable` to use it automatically).

```bash
pnpm install             # Install dependencies
pnpm build               # Clean, compile TS, add .js extensions, chmod entry point
pnpm check               # Typecheck + lint + format check
pnpm test                # Run all tests (Vitest)
pnpm exec vitest run src/tests/junit-xml-parsing.spec.ts   # Run a single test file
pnpm exec vitest run -t "test name"                        # Run a specific test by name
pnpm lint                # ESLint
pnpm lint:fix            # ESLint — auto-fix
pnpm format              # Prettier — auto-fix
pnpm format:check        # Prettier — check only
pnpm typecheck           # tsc --noEmit
```

Node.js compatibility tests: `cd mnode-test && ./docker-test.sh` (requires Docker, tests against Node 18+).

## Architecture

### Entry Point & CLI Framework

- `src/bin/qasphere.ts` — Entry point (`#!/usr/bin/env node`). Validates Node version, updates an outdated installed agent skill (except for `skill` commands and tab completion), delegates to `run()`.
- `src/commands/main.ts` — Yargs setup. Registers three upload commands (`junit-upload`, `playwright-json-upload`, `allure-upload`) as instances of `ResultUploadCommandModule`, plus the `auth`, `api` and `skill` commands.
- `src/commands/skill.ts` — `skill install|status|uninstall` and the skill offer at the end of `auth login`. The file operations live in `src/utils/skill.ts`:
  - The agent table mirrors the global paths and detection of [vercel-labs/skills](https://github.com/vercel-labs/skills). Agents move their skill directories, so whenever you touch the skill code or prepare a release, compare `getAgents()` with upstream's [`src/agents/definitions.ts`](https://github.com/vercel-labs/skills/blob/main/src/agents/definitions.ts):
    - Update the paths and detected directories of the agents we list from upstream's `globalSkillsDir` and `detectInstalled`.
    - An agent for which upstream's `readsCanonicalGlobally()` is true (its `skillsDir` is `.agents/skills` and `globalReadsCanonical` isn't `false`) reads `~/.agents/skills`. Its `skillsDir` here is the shared directory, since a link of its own would load the skill twice.
    - When an agent's directory moves, keep the old one in `legacySkillsDirs`. Install and uninstall then remove what earlier installs left there, and refresh keeps an old copy current.
  - One real copy lives in `~/.agents/skills/qas-cli/`, symlinked into other agents' skill directories, with a copy as the fallback.
  - Install and uninstall touch only the skill's own files. A copy with the user's files next to it gets its `SKILL.md` rewritten in place, or removed on uninstall, and a folder without our `SKILL.md` is left alone.
  - Installed copies are kept at `CLI_VERSION`, but the `auth login` offer never replaces a newer shared copy.
- `skills/qas-cli/SKILL.md` — The bundled agent skill, shipped in the npm package. Its `metadata.version` must equal the `package.json` version; `src/tests/skill.spec.ts` fails otherwise, so bump both together.
- `src/commands/resultUpload.ts` — `ResultUploadCommandModule` defines CLI options shared by both commands. Loads env vars, then delegates to `ResultUploadCommandHandler`.

### Core Upload Pipeline (src/utils/result-upload/)

The upload flow has two stages handled by two classes, with a shared `MarkerParser` instance:

1. **`MarkerParser`** — Centralizes all test case marker detection/extraction/matching logic:
   - Supports three marker formats: hyphenated (`PRJ-123`), underscore-separated hyphenless (`test_prj123_foo`), and CamelCase hyphenless (`TestPrj123Foo` or `TestFooPrj123`)
   - Hyphenless matching (underscore-separated and CamelCase) is gated on `type === 'junit-upload'` and requires the test name to start with `test` (case-insensitive)
   - Created by `ResultUploadCommandHandler` and passed to `ResultUploader` — both share one instance
   - Also exports a standalone `formatMarker()` function used by parsers

2. **`ResultUploadCommandHandler`** — Orchestrates the overall flow:
   - Parses report inputs using the appropriate parser (JUnit XML file, Playwright JSON file, or Allure results directory), which return `ParseResult` objects containing both `testCaseResults` and `runFailureLogs`. File-based parsers receive file contents; directory-based parsers (Allure) receive the path — controlled by the module-level `directoryInputTypes` Set
   - `ParserOptions` includes `allowPartialParse` (set from `--force`) to skip invalid files instead of aborting
   - Detects project code from test case names via `MarkerParser` (or from `--run-url`)
   - Creates a new test run (or reuses an existing one if title conflicts)
   - Collects run-level logs from all parsed files and passes them to `ResultUploader`

3. **`ResultUploader`** — Handles the upload-to-run mechanics:
   - Fetches test cases from the run, maps parsed results to them via `MarkerParser` matching
   - Validates unmatched/missing test cases (respects `--force`, `--ignore-unmatched`)
   - If run-level log is present, uploads it via `createRunLog` API before uploading test case results
   - Uploads file attachments concurrently (max 10 parallel), then creates results in batches (max 50 per request)

### Report Parsers

- `junitXmlParser.ts` — Parses JUnit XML via `xml2js` + Zod validation. Extracts attachments from `[[ATTACHMENT|path]]` markers in system-out/failure/error/skipped elements. Extracts suite-level `<system-err>` and empty-name `<testcase>` errors as run level error logs.
- `playwrightJsonParser.ts` — Parses Playwright JSON report. Supports two test case linking methods: (1) test annotations with `type: "test case"` and URL description, (2) marker in test name. Handles nested suites recursively. Extracts top-level `errors[]` as run level error logs.
- `allureParser.ts` — Parses Allure JSON results directories (`*-result.json` and `*-container.json` files; XML/images ignored). Supports test case linking via TMS links (`type: "tms"`) or marker in test name, maps Allure statuses to QA Sphere result statuses (`unknown→open`, `broken→blocked`), strips ANSI codes and HTML-escapes messages, and resolves attachments via `attachments[].source`. Uses `formatMarker()` from `MarkerParser`. Extracts run-level failure logs from container files by checking `befores`/`afters` fixtures with `failed`/`broken` status — primarily useful for pytest (allure-junit5 and allure-playwright leave container fixtures empty).
- `types.ts` — Shared `TestCaseResult`, `ParseResult`, and `Attachment` interfaces used by both parsers.

### API Command (src/commands/api/)

The `api` command provides direct programmatic access to the QA Sphere public API: `qasphere api <resource> <action> [options]`. Each resource (e.g., `projects`, `runs`, `test-cases`) is a subcommand with its own actions. Some resources have nested subgroups (e.g., `qasphere api runs test-cases list`).

**Architecture**: The API command uses a manifest-based pattern. Each resource defines its endpoints as declarative `ApiEndpointSpec` objects (in `src/commands/api/manifests/`), and shared infrastructure handles yargs registration, validation, and execution.

**Key files**:

- `types.ts` — Defines `ApiEndpointSpec` as a discriminated union on `bodyMode` (`'none'` | `'json'` | `'file'`), plus supporting types (`ApiPathParamSpec`, `ApiFieldSpec`, `ApiQueryOptionSpec`, `ExecuteFn`)
- `manifests/` — One file per resource (e.g., `runs.ts`, `test-cases.ts`), each exporting an array of `ApiEndpointSpec` objects. `manifests/index.ts` aggregates all specs into a single `allSpecs` array. `manifests/utils.ts` has shared param definitions (e.g., `projectCodeParam`) and `paginationOptions()` for list options. The array order is the order `-h` lists the commands in: list, get (and other reads), create, update, other updates, delete, then nested groups. Define the specs in the same order, and keep the README and SKILL.md command trees in it too
- `builder.ts` — `buildCommandsFromSpecs()` builds a yargs command tree from the flat specs array, handling nested command paths automatically. Creates yargs options from path params, query options, field options, and body mode
- `executor.ts` — `executeCommand()` orchestrates execution: collects and validates path params → processes body (based on `bodyMode` discriminant) → collects and validates query options → connects to API (lazy env loading) → executes with error mapping
- `main.ts` — Registers the `api` command, delegates to `buildCommandsFromSpecs()`
- `utils.ts` — Shared helpers: `printJson()`, `apiDocsEpilog()`, `formatApiError()`, `ArgumentValidationError`, `kebabToCamelCase()`, body parsing (`parseBodyInput`, `mergeBodyWithFields`), validation (`validateFieldValues`, `validateOptionValues`), collection helpers (`collectFieldValues`, `collectPathParamValues`, `collectQueryValues`), and `handleApiValidationError()` for reformatting API errors into CLI argument names

Important note: Online documentation is available at https://qasphere.com/docs. Most leaf pages have a markdown version: drop the trailing slash and any `#` fragment from the URL and append `.md` (e.g. `https://qasphere.com/docs/api/run/#list-runs` → `https://qasphere.com/docs/api/run.md`). Use the markdown version before falling back to the original URL if the markdown version returns >= 400 status.

**Key design patterns**:

- **Manifest-based declarations**: Each endpoint is a plain object (`ApiEndpointSpec`) declaring its command path, params, options, body mode, and execute function. The builder and executor handle all yargs wiring, validation, and error handling generically
- **Lazy env loading**: `QAS_URL`/`QAS_TOKEN` are loaded only when the API is actually called (inside `executeCommand()`), so flag schema errors are reported before credential errors
- **Validation flow**: Path params and query options are validated against optional Zod schemas. For `json` body mode, individual field values are validated (with JSON parsing for complex fields), then merged with `--body`/`--body-file` input. API-level `RequestValidationError` is caught and reformatted into CLI argument names (e.g., `--query-plans: [0].tcaseIds: not allowed for "live" runs`)
- **Validation lives in the request schemas** (`src/api/`): they check flag and `--body` input alike, after credentials are resolved. A flag `schema` reuses a request schema field (`Schema.shape.x`), guards a conversion that could turn a bad value into a valid but wrong one, or checks the format of an ID-list flag on a command that changes data (`intListSchema`, `hqidListSchema`, `idListSchema`, `tcaseRefListSchema` in `manifests/utils.ts`). Otherwise it doesn't repeat what the request schema checks, so filters of list commands have no flag schema
- **Unknown keys are dropped, not rejected**: use `z.object`, not `z.strictObject` or `.strict()`. The API ignores unknown keys, and JSON printed by a `get` command (with `id`, `tcaseSeq`, …) must work as `create`/`update` input wherever the API takes the shape `get` prints, so a field `get` prints as `null` is `.nullable()`. Where the API takes a different shape (tags by title, a shared step as `{"sharedStepId": …}`), the CLI doesn't convert one into the other: it sends what the API takes, and rejects the `get` shape with a message naming the expected one when sending it would silently drop or change data. The exception is an object whose keys are all optional and which is valid empty, like a run's query plan: there a dropped misspelled key silently changes what the request does. A key that similar requests take but this one doesn't, like a live type or filters on a test plan's run, is rejected by name (`z.never()`), as dropping it would make a different request than the one asked for. Beyond these cases, a misspelled or unsupported `--body` key is the caller's mistake: don't add checks for it, or for a request that ends up changing nothing because of it
- **Test case references in a path** (`--tcase-id`) use `tcaseRefSchema`: a legacy ID can hold any character, so the schema rejects only what would change the path, and the API layer encodes the reference with `encodeURIComponent`
- **Comma-separated flags** are split with `splitList`/`splitIntList`, which trim items and drop empty ones. `Number('')` is `0`, which is a valid value in some filters
- **Missing flag values are rejected**: `valueOption()` in `builder.ts` makes a string or number flag without a value fail, and a number flag with an empty one, so a flag that an unset shell variable left without a value can't clear a field. A quoted variable on a string flag (`--tags "$UNSET"`) still does, as it looks the same as an explicit `""`. Build every value-taking option with it
- **`bodyKey`**: set it when `transformFields` puts a flag under another body property, so request schema errors name the flag

### API Layer (src/api/)

Composable fetch wrappers using higher-order functions:

- `utils.ts` — `withBaseUrl`, `withAuth`, `withJson`, `withUserAgent`, `withHttpRetry` decorators that wrap `fetch` via middleware pattern; `jsonResponse<T>()` for parsing responses; `appendSearchParams()` for building query strings; `iteratePages()` for reading a paginated list page by page (the next offset is the number of rows read so far, so shorter pages than requested lose nothing), and `fetchAllPages()` to collect them into one array
- `index.ts` — `createApi(baseUrl, token)` assembles the API client from all sub-modules using `withFetchMiddlewares`. All requests authenticate with `Authorization: Bearer <token>` (works for both API keys and OAuth access tokens)
- `schemas.ts` — Shared types (`ResourceId`, `ResultStatus`, `PaginatedResponse<T>`, `MessageResponse`), `RequestValidationError` class, `validateRequest()` helper, the API limits (`MAX_PAGE_SIZE`, `MAX_BULK_ITEMS`) and common Zod field definitions (`paginationParams`, `sortFieldParam`, `sortOrderParam`, `offsetParam`, `limitParam` etc.). List endpoints use the `/paginated` routes; the older unpaginated routes are deprecated.
- One sub-module per resource (e.g., `projects.ts`, `runs.ts`, `tcases.ts`, `folders.ts`), each exporting a `create<Resource>Api(fetcher)` factory function. Each module defines Zod schemas for its request types (PascalCase, e.g., `CreateRunRequestSchema`), derives TypeScript types via `z.infer`, and validates inputs with `validateRequest()` inside API functions
- Response interfaces follow what the API sends: `| null` for a key that is always sent but can be null, `?` only for a key the API can leave out
- String length limits use `.refine(maxChars(n), …)`, not `.max(n)`: the API counts characters, while older zod 4 releases count UTF-16 units. Jira's issue fields are the exception, counted in UTF-16 units (`s.length`) as Jira does. Minimums stay `.min(n)`: `min(1)` means not empty in either unit, and the project code's `min(2)` is ASCII only

### Configuration (src/utils/)

- `env.ts` — Loads `QAS_TOKEN` and `QAS_URL` from environment variables, `.env`, or `.qaspherecli` (searched up the directory tree). Optional `QAS_DEV_AUTH` adds a dev cookie via the `withDevAuth` fetch decorator
- `config.ts` — Constants (required Node version)
- `misc.ts` — URL parsing, template string processing (`{env:VAR}`, date placeholders), error handling utilities. Note: marker-related functions have been moved to `MarkerParser.ts`
- `version.ts` — Reads version from `package.json` by traversing parent directories

## Testing

Tests use **Vitest** with **MSW** (Mock Service Worker) for API mocking. Test files are in `src/tests/`.

### Upload Command Tests

- `result-upload.spec.ts` — Integration tests for the full upload flow (JUnit, Playwright, and Allure), with MSW intercepting all API calls. Includes hyphenless and CamelCase marker tests (JUnit only)
- `marker-parser.spec.ts` — Unit tests for `MarkerParser` (detection, extraction, matching across all marker formats and command types)
- `junit-xml-parsing.spec.ts` — Unit tests for JUnit XML parser
- `playwright-json-parsing.spec.ts` — Unit tests for Playwright JSON parser
- `allure-parsing.spec.ts` — Unit tests for Allure parser
- `template-string-processing.spec.ts` — Unit tests for run name template processing

Test fixtures live in `src/tests/fixtures/` (XML files, JSON files, and mock test case data).

### API Command Tests (src/tests/api/)

Tests for the `api` command are organized by resource under `src/tests/api/`, with one spec file per action (e.g., `projects/list.spec.ts`, `runs/create.spec.ts`). Tests support both mocked and live modes.

**Shared infrastructure** (`src/tests/api/test-helper.ts`):

- `baseURL`, `token` — Configured base URL and token (mocked values or real from env vars)
- `useMockServer(...handlers)` — Sets up MSW server with lifecycle hooks (before/after each test)
- `runCli(...args)` — Invokes the CLI programmatically via `run(args)`, captures and parses JSON output. Useful only if the command prints JSON.
- `test` fixture — Extended Vitest `test` that provides a `project` fixture (mock project in mocked mode, real project with cleanup in live mode)
- `expectValidationError(runner, pattern)` — Asserts a command exits with a validation error matching the given regex
- Helper functions for live tests: `createFolder()`, `createTCase()`, `createRun()`

**Global setup** (`src/tests/global-setup.ts`): Authenticates against the live API (if env vars are set) and provides a session token for test project cleanup.

**Test pattern**: Each spec file typically contains:

1. A `describe('mocked', ...)` block with MSW handlers and assertions on request headers/params
2. Validation error tests checking CLI argument validation
3. Live tests tagged with `{ tags: ['live'] }` that run against a real QA Sphere instance. They set up data through `runCli` or the `test-helper` functions, never `fetch`, which would duplicate the auth logic

**Other tests**:

- `missing-subcommand-help.spec.ts` — Verifies incomplete commands (e.g., `api` alone, `api projects` alone) show help text
- `api/utils.spec.ts` — Unit tests for API command utility functions

### Running Tests

```bash
pnpm test                                       # Run all tests (mocked only by default)
pnpm test:live                                  # Run live tests only (requires env vars)
```

### Environment Variables for Live API Tests

Live tests require all four variables to be set; otherwise tests run in mocked mode only:

| Variable            | Purpose                                               |
| ------------------- | ----------------------------------------------------- |
| `QAS_TEST_URL`      | Base URL of the QA Sphere instance                    |
| `QAS_TEST_TOKEN`    | API token for authenticated API calls                 |
| `QAS_TEST_USERNAME` | Email for login endpoint (used by global setup)       |
| `QAS_TEST_PASSWORD` | Password for login endpoint (used by global setup)    |
| `QAS_DEV_AUTH`      | (Optional) Dev auth cookie value for dev environments |

The `tsconfig.json` excludes `src/tests` from compilation output.

## Build

ESM project (`"type": "module"`). TypeScript compiles to `build/`, then `ts-add-js-extension` adds `.js` extensions to imports (required for ESM). The CLI binary is `build/bin/qasphere.js`.

## Linting & Formatting

- **Linter**: ESLint with typescript-eslint (config: `eslint.config.mjs`)
- **Formatter**: Prettier (config: `.prettierrc`)
- **Pre-commit hook** (Husky): runs lint-staged (Prettier + ESLint on staged files)
- **Commits and PRs**: Do NOT add `Co-Authored-By` lines to commit messages, or a "Generated with Claude Code" footer to PR descriptions

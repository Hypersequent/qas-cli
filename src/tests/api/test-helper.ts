import {
	inject,
	test as baseTest,
	describe,
	vi,
	expect,
	beforeAll,
	afterAll,
	afterEach,
} from 'vitest'
import { setupServer, type SetupServer } from 'msw/node'
import type { RequestHandler } from 'msw'
import { createApi } from '../../api/index'
import {
	withAuth,
	withBaseUrl,
	withDevAuth,
	withFetchMiddlewares,
	withHttpRetry,
} from '../../api/utils'
import { randomBytes } from 'node:crypto'
import { run } from '../../commands/main'

declare module 'vitest' {
	export interface ProvidedContext {
		sessionToken: string | null
	}
}

const { QAS_TEST_URL, QAS_TEST_TOKEN, QAS_TEST_USERNAME, QAS_TEST_PASSWORD } = process.env

const isRealApi = !!(QAS_TEST_URL && QAS_TEST_TOKEN && QAS_TEST_USERNAME && QAS_TEST_PASSWORD)

function configureEnv(): { baseURL: string; token: string } {
	if (isRealApi) {
		const baseURL = QAS_TEST_URL!
		const token = QAS_TEST_TOKEN!
		process.env['QAS_URL'] = baseURL
		process.env['QAS_TOKEN'] = token
		return { baseURL, token }
	}
	const baseURL = 'https://qas.eu1.qasphere.com'
	process.env['QAS_URL'] = baseURL
	process.env['QAS_TOKEN'] = 'QAS_TOKEN'
	return { baseURL, token: 'QAS_TOKEN' }
}

export const { baseURL, token } = configureEnv()

interface TestProject {
	code: string
	id: string
}

function generateProjectCode(): string {
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
	const bytes = randomBytes(4)
	let code = 'T'
	for (let i = 0; i < 4; i++) {
		code += chars[bytes[i] % chars.length]
	}
	return code
}

async function createTestProject(baseURL: string, token: string): Promise<TestProject> {
	const api = createApi(baseURL, token)
	// Another test or an old project can already own this five-character code.
	const attempted = new Set<string>()
	for (;;) {
		const code = generateProjectCode()
		if (attempted.has(code)) continue
		attempted.add(code)
		try {
			const created = await api.projects.create({ code, title: `[CLI] Test ${code}` })
			return { code, id: created.id }
		} catch (error) {
			if (
				attempted.size >= 3 ||
				!(error instanceof Error) ||
				error.message !== 'a project with the same title or code already exists'
			) {
				throw error
			}
		}
	}
}

// The public API can't delete a project, so this uses the login session. It goes as a bearer token,
// as the server takes a session cookie only from a browser.
async function deleteTestProject(
	baseURL: string,
	code: string,
	sessionToken: string
): Promise<void> {
	const fetcher = withFetchMiddlewares(
		fetch,
		withBaseUrl(baseURL),
		withDevAuth,
		withAuth(sessionToken),
		withHttpRetry
	)
	const response = await fetcher(`/api/project/${code}`, { method: 'DELETE' })
	// Unnoticed leftovers pile up until new projects clash with their codes
	if (!response.ok) {
		throw new Error(
			`Failed to delete test project ${code}: ${response.status} ${await response.text()}`
		)
	}
}

function mockConsoleLog() {
	const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
	return spy
}

export function useMockServer(...handlers: RequestHandler[]): SetupServer {
	const server = setupServer(...handlers)
	beforeAll(() => server.listen())
	afterAll(() => server.close())
	afterEach(() => server.resetHandlers())
	return server
}

export async function runCli<T = unknown>(...args: string[]): Promise<T> {
	const spy = mockConsoleLog()
	try {
		await run(args)
		const calls = spy.mock.calls
		if (calls.length === 0) return undefined as T
		return JSON.parse(calls[calls.length - 1][0] as string) as T
	} finally {
		spy.mockRestore()
	}
}

export async function createFolder(projectCode: string): Promise<{ ids: number[][] }> {
	const uid = randomBytes(4).toString('hex')
	return runCli<{ ids: number[][] }>(
		'api',
		'folders',
		'bulk-create',
		'--project-code',
		projectCode,
		'--folders',
		JSON.stringify([{ path: [`CLITest_${uid}`] }])
	)
}

export async function createTCase(
	projectCode: string,
	folderId: number
): Promise<{ id: string; seq: number }> {
	const uid = randomBytes(4).toString('hex')
	return runCli<{ id: string; seq: number }>(
		'api',
		'test-cases',
		'create',
		'--project-code',
		projectCode,
		'--body',
		JSON.stringify({
			title: `CLI Test ${uid}`,
			type: 'standalone',
			folderId,
			priority: 'medium',
		})
	)
}

export async function createRun(projectCode: string, tcaseIds: string[]): Promise<{ id: number }> {
	const uid = randomBytes(4).toString('hex')
	return runCli<{ id: number }>(
		'api',
		'runs',
		'create',
		'--project-code',
		projectCode,
		'--title',
		`CLI Run ${uid}`,
		'--type',
		'static',
		'--query-plans',
		JSON.stringify([{ tcaseIds }])
	)
}

/** Creates a run scorecard report of a new run with one test case. */
export async function createReport(
	projectCode: string
): Promise<{ id: string; seq: number; name: string }> {
	const folder = await createFolder(projectCode)
	const tcase = await createTCase(projectCode, folder.ids[0][0])
	const run = await createRun(projectCode, [tcase.id])
	const uid = randomBytes(4).toString('hex')
	return runCli<{ id: string; seq: number; name: string }>(
		'api',
		'reports',
		'create',
		'--project-code',
		projectCode,
		'--type',
		'runScorecard',
		'--name',
		`CLI Report ${uid}`,
		'--run-ids',
		String(run.id)
	)
}

export async function createMilestone(projectCode: string): Promise<{ id: number }> {
	const uid = randomBytes(4).toString('hex')
	return runCli<{ id: number }>(
		'api',
		'milestones',
		'create',
		'--project-code',
		projectCode,
		'--title',
		`CLI Milestone ${uid}`
	)
}

export async function createTestPlan(
	projectCode: string,
	tcaseIds: string[]
): Promise<{ id: number }> {
	const uid = randomBytes(4).toString('hex')
	return runCli<{ id: number }>(
		'api',
		'test-plans',
		'create',
		'--project-code',
		projectCode,
		'--title',
		`CLI Plan ${uid}`,
		'--runs',
		JSON.stringify([{ title: `CLI Plan Run ${uid}`, queryPlans: [{ tcaseIds }] }])
	)
}

type ParamType = 'code' | 'int' | 'resource' | 'tcaseRef'

const paramTypePatterns: Record<ParamType, RegExp> = {
	code: /must contain only latin letters, digits and underscores/,
	int: /must be a positive integer/,
	resource: /must contain only alphanumeric characters, dashes, and underscores/,
	tcaseRef: /must not be "\.", "\.\." or contain "\/"/,
}

export function testRejectsInvalidIdentifier(
	runCommand: (...args: string[]) => Promise<unknown>,
	paramName: string,
	type: ParamType,
	otherRequiredArgs: string[] = []
) {
	test(`rejects ${paramName} with special characters`, async () => {
		await expectValidationError(
			() => runCommand(`--${paramName}`, 'PRJ/123', ...otherRequiredArgs),
			paramTypePatterns[type]
		)
	})
	if (type === 'tcaseRef') {
		test(`rejects ${paramName} ".."`, async () => {
			await expectValidationError(
				() => runCommand(`--${paramName}`, '..', ...otherRequiredArgs),
				paramTypePatterns[type]
			)
		})
	}
}

export async function expectValidationError(
	runner: () => Promise<unknown>,
	expectedPattern: RegExp
): Promise<void> {
	const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
		throw new Error('process.exit')
	})
	const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
	try {
		await expect(runner()).rejects.toThrow('process.exit')
		const errorOutput = errorSpy.mock.calls.map((c) => c.join(' ')).join('\n')
		expect(errorOutput).toMatch(expectedPattern)
	} finally {
		exitSpy.mockRestore()
		errorSpy.mockRestore()
	}
}

interface BodyInputHelpers {
	testInlineBody: (validBody: unknown, expectedRequest: unknown, requiredArgs?: string[]) => void
	testBodyFile: (validBody: unknown, expectedRequest: unknown, requiredArgs?: string[]) => void
	testFieldOverride: (opts: {
		body: unknown
		flags: string[]
		expectedRequest: unknown
		requiredArgs?: string[]
	}) => void
	testInvalidJson: (requiredArgs?: string[]) => void
	testInvalidBody: (invalidBody: unknown, expectedPattern: RegExp, requiredArgs?: string[]) => void
}

export function testBodyInput(
	runCommand: (...args: string[]) => Promise<unknown>,
	getLastRequest: () => unknown,
	fn: (helpers: BodyInputHelpers) => void
): void {
	const helpers: BodyInputHelpers = {
		testInlineBody(validBody, expectedRequest, requiredArgs = []) {
			test('accepts inline --body JSON', async () => {
				await runCommand(...requiredArgs, '--body', JSON.stringify(validBody))
				expect(getLastRequest()).toEqual(expectedRequest)
			})
		},

		testBodyFile(validBody, expectedRequest, requiredArgs = []) {
			test('accepts --body-file', async () => {
				const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
				const { join } = await import('node:path')
				const { tmpdir } = await import('node:os')
				const dir = mkdtempSync(join(tmpdir(), 'qas-body-test-'))
				try {
					const filePath = join(dir, 'body.json')
					writeFileSync(filePath, JSON.stringify(validBody))
					await runCommand(...requiredArgs, '--body-file', filePath)
					expect(getLastRequest()).toEqual(expectedRequest)
				} finally {
					rmSync(dir, { recursive: true })
				}
			})
		},

		testFieldOverride({ body, flags, expectedRequest, requiredArgs = [] }) {
			test('individual field overrides --body', async () => {
				await runCommand(...requiredArgs, '--body', JSON.stringify(body), ...flags)
				expect(getLastRequest()).toEqual(expectedRequest)
			})
		},

		testInvalidJson(requiredArgs = []) {
			test('rejects invalid JSON in --body', async () => {
				await expectValidationError(
					() => runCommand(...requiredArgs, '--body', 'not-json'),
					/Failed to parse --body as JSON/
				)
			})

			test.each(['[]', 'null', '"text"'])(
				'rejects --body %s, which is not an object',
				async (body) => {
					await expectValidationError(
						() => runCommand(...requiredArgs, '--body', body),
						/--body: must be a JSON object/
					)
				}
			)

			test('rejects a directory as --body-file', async () => {
				const { tmpdir } = await import('node:os')
				await expectValidationError(
					() => runCommand(...requiredArgs, '--body-file', tmpdir()),
					/Not a file for --body-file/
				)
			})
		},

		testInvalidBody(invalidBody, expectedPattern, requiredArgs = []) {
			test('rejects --body with invalid field value', async () => {
				await expectValidationError(
					() => runCommand(...requiredArgs, '--body', JSON.stringify(invalidBody)),
					expectedPattern
				)
			})
		},
	}

	describe('body input', () => fn(helpers))
}

export async function withLiveProject(
	{ baseURL, token }: { baseURL: string; token: string },
	sessionToken: string | null,
	use: (project: TestProject) => Promise<void>,
	signal: AbortSignal
): Promise<void> {
	if (!sessionToken) {
		throw new Error('No session token provided — check globalSetup login')
	}
	const project = await createTestProject(baseURL, token)
	try {
		// Setup can finish after Vitest has already timed out the test.
		signal.throwIfAborted()
		await use(project)
	} finally {
		await deleteTestProject(baseURL, project.code, sessionToken)
	}
}

export const test = baseTest.extend<{ project: TestProject }>({
	project: async ({ signal }, use) => {
		if (!isRealApi) {
			await use({ code: 'PRJ', id: 'mock-id' })
			return
		}
		await withLiveProject(configureEnv(), inject('sessionToken'), use, signal)
	},
})

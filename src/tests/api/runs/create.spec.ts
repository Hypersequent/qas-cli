import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import type { CreateRunRequest, CreateRunResponse } from '../../../api/runs'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	createFolder,
	createTCase,
	expectValidationError,
	testRejectsInvalidIdentifier,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) => runCli<T>('api', 'runs', 'create', ...args)

describe('mocked', () => {
	let lastCreateRunRequest: CreateRunRequest | null = null
	let lastParams: PathParams = {}

	useMockServer(
		http.post(`${baseURL}/api/public/v0/project/:projectCode/run`, async ({ request, params }) => {
			expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
			lastParams = params
			lastCreateRunRequest = (await request.json()) as CreateRunRequest
			return HttpResponse.json({ id: 42 })
		})
	)

	beforeEach(() => {
		lastCreateRunRequest = null
		lastParams = {}
	})

	describe('successful requests', () => {
		test('creates a static run with tcaseIds', async ({ project }) => {
			const result = await runCommand(
				'--project-code',
				project.code,
				'--title',
				'Sprint 1',
				'--type',
				'static',
				'--query-plans',
				'[{"tcaseIds": ["abc", "def"]}]'
			)

			expect(lastParams.projectCode).toBe(project.code)
			expect(lastCreateRunRequest).toEqual({
				title: 'Sprint 1',
				type: 'static',
				queryPlans: [{ tcaseIds: ['abc', 'def'] }],
			})
			expect(result).toEqual({ id: 42 })
		})

		test('creates a static_struct run with several filter query plans', async ({ project }) => {
			await runCommand(
				'--project-code',
				project.code,
				'--title',
				'Structured Run',
				'--type',
				'static_struct',
				'--query-plans',
				'[{"folderIds": [1, 2], "priorities": ["high"]}, {"tagIds": [3]}]'
			)

			expect(lastParams.projectCode).toBe(project.code)
			expect(lastCreateRunRequest).toEqual({
				title: 'Structured Run',
				type: 'static_struct',
				queryPlans: [{ folderIds: [1, 2], priorities: ['high'] }, { tagIds: [3] }],
			})
		})

		test('creates a live run with multiple query plans', async ({ project }) => {
			await runCommand(
				'--project-code',
				project.code,
				'--title',
				'Live Run',
				'--type',
				'live',
				'--query-plans',
				'[{"folderIds": [1]}, {"tagIds": [10], "priorities": ["low"]}]'
			)

			expect(lastParams.projectCode).toBe(project.code)
			expect(lastCreateRunRequest).toEqual({
				title: 'Live Run',
				type: 'live',
				queryPlans: [{ folderIds: [1] }, { tagIds: [10], priorities: ['low'] }],
			})
		})

		test('includes optional milestone-id, configuration-id, assignment-id, is-automated and integration-issue-id', async ({
			project,
		}) => {
			await runCommand(
				'--project-code',
				project.code,
				'--title',
				'With Options',
				'--type',
				'static',
				'--milestone-id',
				'5',
				'--configuration-id',
				'cfg-1',
				'--assignment-id',
				'10',
				'--is-automated',
				'false',
				'--integration-issue-id',
				'QA-12',
				'--query-plans',
				'[{"tcaseIds": ["abc"]}]'
			)

			expect(lastParams.projectCode).toBe(project.code)
			expect(lastCreateRunRequest).toEqual({
				title: 'With Options',
				type: 'static',
				milestoneId: 5,
				configurationId: 'cfg-1',
				assignmentId: 10,
				isAutomated: false,
				integrationIssueId: 'QA-12',
				queryPlans: [{ tcaseIds: ['abc'] }],
			})
		})

		test('includes optional description', async ({ project }) => {
			await runCommand(
				'--project-code',
				project.code,
				'--title',
				'With Description',
				'--type',
				'static',
				'--description',
				'Some description',
				'--query-plans',
				'[{"tcaseIds": ["abc"]}]'
			)

			expect(lastParams.projectCode).toBe(project.code)
			expect(lastCreateRunRequest).toEqual({
				title: 'With Description',
				type: 'static',
				description: 'Some description',
				queryPlans: [{ tcaseIds: ['abc'] }],
			})
		})

		test('takes the nulls runs get prints', async () => {
			const body = {
				title: 'Sprint 1',
				type: 'static',
				milestoneId: null,
				assignmentId: null,
				configurationId: null,
				queryPlans: [{ tcaseIds: ['abc'] }],
			}
			await runCommand('--project-code', 'PRJ', '--body', JSON.stringify(body))
			expect(lastCreateRunRequest).toEqual(body)
		})
	})

	const validBody = { title: 'Body Run', type: 'static', queryPlans: [{ tcaseIds: ['abc'] }] }

	testBodyInput(
		runCommand,
		() => lastCreateRunRequest,
		(h) => {
			const requiredArgs = ['--project-code', 'PRJ']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: validBody,
				flags: ['--title', 'Overridden'],
				expectedRequest: { ...validBody, title: 'Overridden' },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody(
				{ title: '', type: 'static', queryPlans: [{ tcaseIds: ['abc'] }] },
				/must not be empty/,
				requiredArgs
			)
		}
	)
})

describe('validation errors', () => {
	test('rejects empty title', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'',
					'--type',
					'static',
					'--query-plans',
					'[{"tcaseIds": ["abc"]}]'
				),
			/--title.*must not be empty/
		)
	})

	test('rejects title exceeding 255 characters', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'x'.repeat(256),
					'--type',
					'static',
					'--query-plans',
					'[{"tcaseIds": ["abc"]}]'
				),
			/--title.*must be at most 255 characters/
		)
	})

	test('rejects invalid JSON in --query-plans', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'not-json'
				),
			/Failed to parse --query-plans as JSON/
		)
	})

	test('rejects empty query plans array', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[]'
				),
			/Must contain at least one query plan/
		)
	})

	test('rejects tcaseIds combined with a filter, even an empty one', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[{"tcaseIds": ["abc"], "folderIds": []}]'
				),
			/tcaseIds can't be combined with folderIds, tagIds or priorities/
		)
	})

	test('rejects unknown keys in query plan (strict mode)', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[{"unknownKey": true}]'
				),
			/Unrecognized key/
		)
	})

	test('rejects invalid priority values', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[{"priorities": ["critical"]}]'
				),
			/Invalid option.*expected one of "low"\|"medium"\|"high"/
		)
	})

	test('rejects tcaseIds in live runs', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'live',
					'--query-plans',
					'[{"tcaseIds": ["abc"]}]'
				),
			/--query-plans\.0\.tcaseIds: tcaseIds is not allowed for "live" runs/
		)
	})

	test.each([
		{ label: 'beside a filter query plan', plans: '[{"tcaseIds": ["abc"]}, {"folderIds": [1]}]' },
		{ label: 'in two query plans', plans: '[{"tcaseIds": ["abc"]}, {"tcaseIds": ["def"]}]' },
	])('rejects tcaseIds $label', async ({ plans }) => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static_struct',
					'--query-plans',
					plans
				),
			/tcaseIds are only allowed in a single query plan/
		)
	})

	test('rejects an empty query plan beside another in a static run', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[{"folderIds": [1]}, {}]'
				),
			/query plan without filters lists test cases.*must be the only query plan/
		)
	})

	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--title',
		'Test',
		'--type',
		'static',
		'--query-plans',
		JSON.stringify([{ tcaseIds: ['abc'] }]),
	])

	test('rejects non-integer folderIds', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'static',
					'--query-plans',
					'[{"folderIds": [1.5]}]'
				),
			/expected int/
		)
	})
})

test('creates a run on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const tcase = await createTCase(project.code, folderId)
	const created = await runCli<CreateRunResponse>(
		'api',
		'runs',
		'create',
		'--project-code',
		project.code,
		'--title',
		'Live Run',
		'--type',
		'static',
		'--query-plans',
		JSON.stringify([{ tcaseIds: [tcase.id] }])
	)
	expect(created).toHaveProperty('id')
	expect(typeof created.id).toBe('number')
})

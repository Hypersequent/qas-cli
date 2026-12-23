import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import { createApi } from '../../../api/index'
import type { RunTCase, UpdateRunTCasesResponse } from '../../../api/runs'
import type { PaginatedResponse } from '../../../api/schemas'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	createFolder,
	createTCase,
	createRun,
	testRejectsInvalidIdentifier,
	testBodyInput,
	expectValidationError,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'runs', 'test-cases', 'assign', ...args)

describe('mocked', () => {
	const mockResponse = {
		tcases: [
			{ id: 'tc12', seq: 12, version: 1, removed: false },
			{ id: 'tc1', seq: 1, version: 2, removed: false },
		],
	}
	let lastParams: PathParams = {}
	let lastRequest: unknown = null

	useMockServer(
		http.patch(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/tcase`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json(mockResponse)
			}
		)
	)

	beforeEach(() => {
		lastParams = {}
		lastRequest = null
	})

	test('assigns test cases of a run to a user', async ({ project }) => {
		const result = await runCommand(
			'--project-code',
			project.code,
			'--run-id',
			'42',
			'--tcase-ids',
			'12, tc1, TC 1.2:a',
			'--assignee-id',
			'5'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastParams.runId).toBe('42')
		expect(lastRequest).toEqual({
			tcases: [
				{ tcaseId: '12', assigneeId: 5 },
				{ tcaseId: 'tc1', assigneeId: 5 },
				{ tcaseId: 'TC 1.2:a', assigneeId: 5 },
			],
		})
		expect(result).toEqual(mockResponse)
	})

	test('unassigns test cases with --assignee-id 0', async () => {
		await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'42',
			'--tcase-ids',
			'12',
			'--assignee-id',
			'0'
		)
		expect(lastRequest).toEqual({ tcases: [{ tcaseId: '12', assigneeId: 0 }] })
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = {
				tcases: [
					{ tcaseId: '12', assigneeId: 5 },
					{ tcaseId: '13', assigneeId: 6 },
				],
			}
			const requiredArgs = ['--project-code', 'PRJ', '--run-id', '42']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: validBody,
				flags: ['--tcase-ids', '14', '--assignee-id', '0'],
				expectedRequest: { tcases: [{ tcaseId: '14', assigneeId: 0 }] },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody({ tcases: [] }, /Must contain at least one test case/, requiredArgs)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'1',
		'--tcase-ids',
		'12',
		'--assignee-id',
		'5',
	])

	test('requires --assignee-id', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--run-id', '1', '--tcase-ids', '12'),
			/Either --body, --body-file, or --tcase-ids and --assignee-id is required/
		)
	})

	test('requires --tcase-ids with --assignee-id when --body is passed', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--body',
					JSON.stringify({ tcases: [{ tcaseId: '12', assigneeId: 5 }] }),
					'--assignee-id',
					'6'
				),
			/--tcase-ids and --assignee-id must be passed together/
		)
	})

	test('rejects a negative assignee ID', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--tcase-ids',
					'12',
					'--assignee-id',
					'-1'
				),
			/--assignee-id.*assigneeId must be a non-negative integer/
		)
	})

	test('rejects an empty test case ID', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--tcase-ids',
					'12,,13',
					'--assignee-id',
					'5'
				),
			/--tcase-ids: must be comma-separated test case IDs.*none of them empty/
		)
	})

	test('rejects more than 1000 test cases', async () => {
		const tcaseIds = Array.from({ length: 1001 }, (_, i) => String(i + 1)).join(',')
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--tcase-ids',
					tcaseIds,
					'--assignee-id',
					'5'
				),
			/--tcase-ids: Must contain at most 1000 test cases/
		)
	})
})

test(
	'assigns and unassigns run test cases on live server',
	{ tags: ['live'] },
	async ({ project }) => {
		const me = await createApi(baseURL, token).users.me()
		const folder = await createFolder(project.code)
		const tcase = await createTCase(project.code, folder.ids[0][0])
		const run = await createRun(project.code, [tcase.id])
		const listByAssignee = (assigneeIds: string) =>
			runCli<PaginatedResponse<RunTCase>>(
				'api',
				'runs',
				'test-cases',
				'list',
				'--project-code',
				project.code,
				'--run-id',
				String(run.id),
				'--assignee-ids',
				assigneeIds
			)

		const assigned = await runCommand<UpdateRunTCasesResponse>(
			'--project-code',
			project.code,
			'--run-id',
			String(run.id),
			'--tcase-ids',
			tcase.id,
			'--assignee-id',
			String(me.id)
		)
		expect(assigned.tcases.map((t) => t.id)).toEqual([tcase.id])
		const mine = await listByAssignee(String(me.id))
		expect(mine.data.map((t) => t.assignee?.id)).toEqual([me.id])

		await runCommand(
			'--project-code',
			project.code,
			'--run-id',
			String(run.id),
			'--tcase-ids',
			String(tcase.seq),
			'--assignee-id',
			'0'
		)
		const unassigned = await listByAssignee('0')
		expect(unassigned.data.map((t) => t.assignee)).toEqual([null])
	}
)

import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import type { CreateResultResponse } from '../../../api/results'
import type { RunTCase } from '../../../api/runs'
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
	expectValidationError,
	testRejectsInvalidIdentifier,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'results', 'create', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}

	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/tcase/:tcaseId/result`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json({ id: 1 })
			}
		)
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	// A legacy ID can hold characters that need encoding in the path.
	test.for(['tc1', 'TC.12: Login #1?'])('creates a result for %s', async (ref) => {
		const result = await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'1',
			'--tcase-id',
			ref,
			'--status',
			'passed'
		)
		expect(lastParams.projectCode).toBe('PRJ')
		expect(lastParams.runId).toBe('1')
		expect(lastParams.tcaseId).toBe(ref)
		expect(lastRequest).toEqual({ status: 'passed' })
		expect(result).toEqual({ id: 1 })
	})

	test('creates a result with issue links', async () => {
		await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'1',
			'--tcase-id',
			'tc1',
			'--status',
			'passed',
			'--links',
			'[{"integrationId": "i1", "url": "https://acme.atlassian.net/browse/QA-1", "text": "Login fails", "meta": {"id": "10001"}}, {"integrationId": "i2", "url": "https://ci.example.com/build/7"}]'
		)
		expect(lastParams.projectCode).toBe('PRJ')
		expect(lastParams.runId).toBe('1')
		expect(lastParams.tcaseId).toBe('tc1')
		expect(lastRequest).toEqual({
			status: 'passed',
			links: [
				{
					integrationId: 'i1',
					url: 'https://acme.atlassian.net/browse/QA-1',
					text: 'Login fails',
					meta: { id: '10001' },
				},
				{ integrationId: 'i2', url: 'https://ci.example.com/build/7' },
			],
		})
	})

	test('creates a result with optional fields', async () => {
		await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'1',
			'--tcase-id',
			'tc1',
			'--status',
			'failed',
			'--comment',
			'Bug found',
			'--time-taken',
			'5000',
			'--is-automated',
			'false'
		)
		expect(lastParams.projectCode).toBe('PRJ')
		expect(lastParams.runId).toBe('1')
		expect(lastParams.tcaseId).toBe('tc1')
		expect(lastRequest).toEqual({
			status: 'failed',
			comment: 'Bug found',
			timeTaken: 5000,
			isAutomated: false,
		})
	})

	const requiredArgs = ['--project-code', 'PRJ', '--run-id', '1', '--tcase-id', 'tc1']

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = { status: 'passed' }
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: { status: 'passed' },
				flags: ['--status', 'failed'],
				expectedRequest: { status: 'failed' },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody({ status: 'invalid-status' }, /Invalid option/, requiredArgs)
			const link = { integrationId: 'i1', url: 'https://ci.example.com/1', text: 'CI Log' }
			h.testInvalidBody(
				{ status: 'failed', links: Array(6).fill(link) },
				/Must contain at most 5 links/,
				requiredArgs
			)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'1',
		'--tcase-id',
		'tc1',
		'--status',
		'passed',
	])
	testRejectsInvalidIdentifier(runCommand, 'tcase-id', 'tcaseRef', [
		'--project-code',
		'PRJ',
		'--run-id',
		'1',
		'--status',
		'passed',
	])

	test('rejects a link without an integration', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--tcase-id',
					'tc1',
					'--status',
					'failed',
					'--links',
					'[{"text": "CI Log", "url": "https://ci.example.com/123"}]'
				),
			/--links.*integrationId/
		)
	})
})

test('creates a result on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const tcase = await createTCase(project.code, folderId)
	const runObj = await createRun(project.code, [tcase.id])
	const tcases = await runCli<PaginatedResponse<RunTCase>>(
		'api',
		'runs',
		'test-cases',
		'list',
		'--project-code',
		project.code,
		'--run-id',
		String(runObj.id)
	)
	const tcaseId = tcases.data[0].id
	const result = await runCli<CreateResultResponse>(
		'api',
		'results',
		'create',
		'--project-code',
		project.code,
		'--run-id',
		String(runObj.id),
		'--tcase-id',
		tcaseId,
		'--status',
		'passed'
	)
	expect(result).toHaveProperty('id')
})

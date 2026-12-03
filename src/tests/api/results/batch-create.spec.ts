import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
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
	runCli<T>('api', 'results', 'batch-create', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}

	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/result/batch`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json({ ids: [1, 2] })
			}
		)
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	test('batch creates results with links', async () => {
		await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'1',
			'--items',
			'[{"tcaseId": "tc1", "status": "passed", "links": [{"integrationId": "i1", "url": "https://acme.atlassian.net/browse/QA-1", "text": "Login fails", "meta": {"id": "10001"}}]}]'
		)
		expect(lastParams.projectCode).toBe('PRJ')
		expect(lastParams.runId).toBe('1')
		expect(lastRequest).toEqual({
			items: [
				{
					tcaseId: 'tc1',
					status: 'passed',
					links: [
						{
							integrationId: 'i1',
							url: 'https://acme.atlassian.net/browse/QA-1',
							text: 'Login fails',
							meta: { id: '10001' },
						},
					],
				},
			],
		})
	})

	test('batch creates results', async () => {
		const result = await runCommand(
			'--project-code',
			'PRJ',
			'--run-id',
			'1',
			'--items',
			'[{"tcaseId": "tc1", "status": "passed", "timeTaken": null, "links": null}, {"tcaseId": "tc2", "status": "failed", "isAutomated": false}]'
		)
		expect(lastParams.projectCode).toBe('PRJ')
		expect(lastParams.runId).toBe('1')
		expect(lastRequest).toEqual({
			items: [
				{ tcaseId: 'tc1', status: 'passed', timeTaken: null, links: null },
				{ tcaseId: 'tc2', status: 'failed', isAutomated: false },
			],
		})
		expect(result).toEqual({ ids: [1, 2] })
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = { items: [{ tcaseId: 'tc1', status: 'passed' }] }
			const requiredArgs = ['--project-code', 'PRJ', '--run-id', '1']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody({ items: [] }, /Must contain at least one result item/, requiredArgs)
			const item = { tcaseId: 'tc1', status: 'passed' }
			h.testInvalidBody(
				{ items: Array(1001).fill(item) },
				/Must contain at most 1000 result items/,
				requiredArgs
			)
			const link = { integrationId: 'i1', url: 'https://ci.example.com/1', text: 'CI Log' }
			h.testInvalidBody(
				{ items: Array(21).fill({ ...item, links: Array(5).fill(link) }) },
				/Must contain at most 100 links across the result items/,
				requiredArgs
			)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'1',
		'--items',
		JSON.stringify([{ tcaseId: 'tc1', status: 'passed' }]),
	])

	test('rejects items with invalid status', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--items',
					JSON.stringify([{ tcaseId: 'tc1', status: 'invalid-status' }])
				),
			/Invalid option/
		)
	})

	test('rejects items missing required fields', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'1',
					'--items',
					JSON.stringify([{ status: 'passed' }])
				),
			/--items\.0\.tcaseId: .*expected string, received undefined/
		)
	})

	test.each([
		{ items: [], error: /Must contain at least one result item/ },
		{
			items: { items: [{ tcaseId: 'tc1', status: 'passed' }] },
			error: /--items: .*expected array/,
		},
	])('rejects --items $items', async ({ items, error }) => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--run-id', '1', '--items', JSON.stringify(items)),
			error
		)
	})
})

test('batch creates results on live server', { tags: ['live'] }, async ({ project }) => {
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
	const result = await runCli<{ ids: number[] }>(
		'api',
		'results',
		'batch-create',
		'--project-code',
		project.code,
		'--run-id',
		String(runObj.id),
		'--items',
		JSON.stringify([{ tcaseId, status: 'passed' }])
	)
	expect(result).toHaveProperty('ids')
	expect(Array.isArray(result.ids)).toBe(true)
})

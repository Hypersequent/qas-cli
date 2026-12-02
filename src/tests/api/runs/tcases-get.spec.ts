import type { RunTCase } from '../../../api/runs'
import type { PaginatedResponse } from '../../../api/schemas'
import { HttpResponse, http, type PathParams } from 'msw'
import { afterEach, describe, expect } from 'vitest'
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
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'runs', 'test-cases', 'get', ...args)

describe('mocked', () => {
	const mockTCase = { id: 'tc1', title: 'Login test', seq: 1, status: 'open' }

	let lastParams: PathParams = {}

	useMockServer(
		http.get(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/tcase/:tcaseId`,
			({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				return HttpResponse.json(mockTCase)
			}
		)
	)

	afterEach(() => {
		lastParams = {}
	})

	// A legacy ID can hold characters that need encoding in the path.
	test.for(['tc1', 'TC.12: Login #1?'])('gets test case %s in a run', async (ref, { project }) => {
		const result = await runCommand(
			'--project-code',
			project.code,
			'--run-id',
			'42',
			'--tcase-id',
			ref
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastParams.runId).toBe('42')
		expect(lastParams.tcaseId).toBe(ref)
		expect(result).toEqual(mockTCase)
	})
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'1',
		'--tcase-id',
		'tc1',
	])
	testRejectsInvalidIdentifier(runCommand, 'tcase-id', 'tcaseRef', [
		'--project-code',
		'PRJ',
		'--run-id',
		'1',
	])
})

test('gets a test case in a run on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const tcase = await createTCase(project.code, folderId)
	const run = await createRun(project.code, [tcase.id])
	const tcases = await runCli<PaginatedResponse<RunTCase>>(
		'api',
		'runs',
		'test-cases',
		'list',
		'--project-code',
		project.code,
		'--run-id',
		String(run.id)
	)
	const firstTcase = tcases.data[0]
	const result = await runCli<RunTCase>(
		'api',
		'runs',
		'test-cases',
		'get',
		'--project-code',
		project.code,
		'--run-id',
		String(run.id),
		'--tcase-id',
		firstTcase.id
	)
	expect(result).toHaveProperty('id', firstTcase.id)
	expect(result).toHaveProperty('title')
})

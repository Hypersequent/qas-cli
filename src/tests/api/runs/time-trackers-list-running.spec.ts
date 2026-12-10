import type { TimeTracker } from '../../../api/runs'
import { http, HttpResponse } from 'msw'
import { describe, expect } from 'vitest'
import {
	test,
	runCli,
	useMockServer,
	testRejectsInvalidIdentifier,
	createFolder,
	createRun,
	createTCase,
	baseURL,
	token,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'runs', 'time-trackers', 'list-running', ...args)
const requiredArgs = ['--project-code', 'PRJ', '--run-id', '42']

describe('mocked', () => {
	const tracker: TimeTracker = {
		id: 'timer1',
		runId: 42,
		tcaseId: 'tc1',
		running: true,
		duration: 0,
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-01-01T00:00:00Z',
	}
	const response = { total: 1, offset: 0, limit: 10, data: [tracker] }

	useMockServer(
		http.get(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/time-tracking/active/paginated`,
			({ request, params }) => {
				expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`)
				expect(params).toEqual({ projectCode: 'PRJ', runId: '42' })
				expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
					offset: '0',
					limit: '10',
					sortField: 'started_at',
					sortOrder: 'asc',
				})
				expect(request.body).toBeNull()
				return HttpResponse.json(response)
			}
		)
	)
	test('prints the tracker response', async () => {
		expect(
			await runCommand(
				...requiredArgs,
				'--offset',
				'0',
				'--limit',
				'10',
				'--sort-field',
				'started_at',
				'--sort-order',
				'asc'
			)
		).toEqual(response)
	})
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', ['--run-id', '42'])
})

test('list-running on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const tcase = await createTCase(project.code, folder.ids[0][0])
	const run = await createRun(project.code, [tcase.id])
	const runArgs = ['--project-code', project.code, '--run-id', String(run.id)]
	const args = [...runArgs, '--tcase-id', tcase.id]
	await runCli('api', 'runs', 'time-trackers', 'start', ...args)
	const result = await runCommand<{ data: TimeTracker[] }>(...runArgs)
	expect(result.data).toContainEqual(expect.objectContaining({ tcaseId: tcase.id, running: true }))
})

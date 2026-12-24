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
	runCli<T>('api', 'runs', 'time-trackers', 'pause', ...args)
const requiredArgs = ['--project-code', 'PRJ', '--run-id', '42', '--tcase-id', 'tc1']

describe('mocked', () => {
	const tracker: TimeTracker = {
		id: 'timer1',
		runId: 42,
		tcaseId: 'tc1',
		running: false,
		duration: 0,
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-01-01T00:00:00Z',
	}

	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/tcase/:tcaseId/time-tracking/pause`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`)
				expect(params).toEqual({ projectCode: 'PRJ', runId: '42', tcaseId: 'tc1' })

				expect(await request.text()).toBe('')
				return HttpResponse.json(tracker)
			}
		)
	)
	test('prints the tracker response', async () => {
		expect(await runCommand(...requiredArgs)).toEqual(tracker)
	})
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'42',
		'--tcase-id',
		'tc1',
	])
	testRejectsInvalidIdentifier(runCommand, 'tcase-id', 'tcaseRef', [
		'--project-code',
		'PRJ',
		'--run-id',
		'42',
	])
})

test('pause on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const tcase = await createTCase(project.code, folder.ids[0][0])
	const run = await createRun(project.code, [tcase.id])
	const runArgs = ['--project-code', project.code, '--run-id', String(run.id)]
	const args = [...runArgs, '--tcase-id', tcase.id]
	await runCli('api', 'runs', 'time-trackers', 'start', ...args)
	expect(await runCommand(...args)).toMatchObject({ running: false })
})

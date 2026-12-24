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
	expectValidationError,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'runs', 'time-trackers', 'set', ...args)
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
	let lastBody: unknown
	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/run/:runId/tcase/:tcaseId/time-tracking`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toBe(`Bearer ${token}`)
				expect(params).toEqual({ projectCode: 'PRJ', runId: '42', tcaseId: 'tc1' })

				lastBody = await request.json()
				return HttpResponse.json(tracker)
			}
		)
	)
	test('prints the tracker response', async () => {
		expect(await runCommand(...requiredArgs, '--duration', '0')).toEqual(tracker)
		expect(lastBody).toEqual({ duration: 0 })
	})
	testBodyInput(
		runCommand,
		() => lastBody,
		(h) => {
			const body = { duration: 12000 }
			h.testInlineBody(body, body, requiredArgs)
			h.testBodyFile(body, body, requiredArgs)
			h.testFieldOverride({
				body,
				flags: ['--duration', '0'],
				expectedRequest: { duration: 0 },
				requiredArgs,
			})
			h.testInvalidBody({ duration: -1 }, /duration must be at least 0/, requiredArgs)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'42',
		'--tcase-id',
		'tc1',
		'--duration',
		'1',
	])
	testRejectsInvalidIdentifier(runCommand, 'tcase-id', 'tcaseRef', [
		'--project-code',
		'PRJ',
		'--run-id',
		'42',
		'--duration',
		'1',
	])
	test('requires a duration or JSON body', async () => {
		await expectValidationError(
			() => runCommand(...requiredArgs),
			/Either --body, --body-file, or --duration is required/
		)
	})
	test('rejects --duration= without a value', async () => {
		await expectValidationError(
			() => runCommand(...requiredArgs, '--duration='),
			/--duration: must be a number of milliseconds/
		)
	})
	test.each([
		['-1', /at least 0/],
		['0.5', /integer/],
		['359999001', /at most 359999000/],
		['', /--duration: must be a number of milliseconds/],
		[' ', /--duration: must be a number of milliseconds/],
		['abc', /--duration: must be a number of milliseconds/],
	] as const)('rejects duration "%s"', async (value, pattern) => {
		await expectValidationError(() => runCommand(...requiredArgs, '--duration', value), pattern)
	})
})

test('set on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const tcase = await createTCase(project.code, folder.ids[0][0])
	const run = await createRun(project.code, [tcase.id])
	const runArgs = ['--project-code', project.code, '--run-id', String(run.id)]
	const args = [...runArgs, '--tcase-id', tcase.id]
	expect(await runCommand(...args, '--duration', '12000')).toMatchObject({
		duration: 12000,
		running: false,
	})
})

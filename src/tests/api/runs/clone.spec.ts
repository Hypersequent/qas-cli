import type { CloneRunResponse } from '../../../api/runs'
import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect, vi } from 'vitest'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	createFolder,
	createTCase,
	createRun,
	createTestPlan,
	testRejectsInvalidIdentifier,
	testBodyInput,
	expectValidationError,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) => runCli<T>('api', 'runs', 'clone', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}

	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/run/clone`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json({ id: 99 })
			}
		)
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	test('clones a run', async ({ project }) => {
		const result = await runCommand(
			'--project-code',
			project.code,
			'--run-id',
			'42',
			'--title',
			'Cloned Run',
			'--configuration-id',
			'cfg-1',
			'--integration-issue-id',
			'ENG-34',
			'--is-automated',
			'false'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			runId: 42,
			title: 'Cloned Run',
			configurationId: 'cfg-1',
			integrationIssueId: 'ENG-34',
			isAutomated: false,
		})
		expect(result).toEqual({ id: 99 })
	})

	test('clones a run into a test plan, keeping its test case assignees', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--run-id',
			'42',
			'--title',
			'Firefox',
			'--plan-id',
			'3',
			'--keep-tcase-assignees'
		)
		expect(lastRequest).toEqual({
			runId: 42,
			title: 'Firefox',
			planId: 3,
			keepTCaseAssignees: true,
		})
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = { runId: 1, title: 'Clone' }
			const requiredArgs = ['--project-code', 'PRJ']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: { runId: 1, title: 'Original' },
				flags: ['--title', 'Overridden'],
				expectedRequest: { runId: 1, title: 'Overridden' },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody({ runId: 1, title: '' }, /must not be empty/, requiredArgs)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--run-id',
		'1',
		'--title',
		'Test',
	])

	test('rejects empty title', async () => {
		const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
			throw new Error('process.exit')
		})
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
		try {
			await expect(
				runCommand('--project-code', 'PRJ', '--run-id', '42', '--title', '')
			).rejects.toThrow('process.exit')
			const errorOutput = errorSpy.mock.calls.map((c) => c.join(' ')).join('\n')
			expect(errorOutput).toMatch(/--title.*must not be empty/)
		} finally {
			exitSpy.mockRestore()
			errorSpy.mockRestore()
		}
	})

	test('rejects a non-positive plan-id', async () => {
		await expectValidationError(
			() =>
				runCommand('--project-code', 'PRJ', '--run-id', '42', '--title', 'Clone', '--plan-id', '0'),
			/--plan-id.*planId must be a positive integer/
		)
	})

	test("rejects the fields a test plan's clone takes from the plan", async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--run-id',
					'42',
					'--title',
					'Clone',
					'--plan-id',
					'3',
					'--milestone-id',
					'5'
				),
			/--milestone-id.*milestoneId can't be combined with planId/
		)
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--body',
					JSON.stringify({ runId: 42, title: 'Clone', planId: 3, description: 'Nightly' })
				),
			/description can't be combined with planId/
		)
	})
})

test('clones a run on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const tcase = await createTCase(project.code, folderId)
	const run = await createRun(project.code, [tcase.id])
	const cloned = await runCli<CloneRunResponse>(
		'api',
		'runs',
		'clone',
		'--project-code',
		project.code,
		'--run-id',
		String(run.id),
		'--title',
		'Cloned Run'
	)
	expect(cloned).toHaveProperty('id')
	expect(cloned.id).not.toBe(run.id)
})

test('clones a run into a test plan on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const tcase = await createTCase(project.code, folder.ids[0][0])
	const run = await createRun(project.code, [tcase.id])
	const plan = await createTestPlan(project.code, [tcase.id])
	const cloned = await runCommand<CloneRunResponse>(
		'--project-code',
		project.code,
		'--run-id',
		String(run.id),
		'--title',
		'Cloned Run',
		'--plan-id',
		String(plan.id),
		'--keep-tcase-assignees'
	)
	const details = await runCli<{ planId: number | null }>(
		'api',
		'runs',
		'get',
		'--project-code',
		project.code,
		'--run-id',
		String(cloned.id)
	)
	expect(details.planId).toBe(plan.id)
})

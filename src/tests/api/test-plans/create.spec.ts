import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import type { CreateTestPlanResponse } from '../../../api/test-plans'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	createFolder,
	createTCase,
	testRejectsInvalidIdentifier,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'test-plans', 'create', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}

	useMockServer(
		http.post(`${baseURL}/api/public/v0/project/:projectCode/plan`, async ({ request, params }) => {
			expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
			lastParams = params
			lastRequest = await request.json()
			return HttpResponse.json({ id: 1 })
		})
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	// Takes the nulls test-plans get prints, and a run's type, which v0.10.1 required.
	test('creates a test plan with --body', async ({ project }) => {
		const body = {
			title: 'Plan',
			milestoneId: null,
			runs: [
				{
					title: 'Run 1',
					type: 'static_struct',
					assignmentId: null,
					configurationId: null,
					queryPlans: [{ tcaseIds: ['abc'] }],
				},
			],
		}
		const result = await runCommand('--project-code', project.code, '--body', JSON.stringify(body))
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual(body)
		expect(result).toEqual({ id: 1 })
	})

	test('creates a test plan with individual fields', async ({ project }) => {
		const runs = JSON.stringify([
			{ title: 'Run 1', isAutomated: false, queryPlans: [{ tcaseIds: ['abc'] }] },
		])
		const result = await runCommand(
			'--project-code',
			project.code,
			'--title',
			'My Plan',
			'--runs',
			runs,
			'--description',
			'A test plan',
			'--milestone-id',
			'5',
			'--integration-issue-id',
			'QA-12'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'My Plan',
			description: 'A test plan',
			milestoneId: 5,
			integrationIssueId: 'QA-12',
			runs: [{ title: 'Run 1', isAutomated: false, queryPlans: [{ tcaseIds: ['abc'] }] }],
		})
		expect(result).toEqual({ id: 1 })
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = {
				title: 'Plan',
				runs: [{ title: 'Run 1', queryPlans: [{ tcaseIds: ['abc'] }] }],
			}
			const requiredArgs = ['--project-code', 'PRJ']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: validBody,
				flags: ['--title', 'Overridden Title'],
				expectedRequest: { ...validBody, title: 'Overridden Title' },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody(
				{ title: '', runs: [] },
				/must not be empty|Must contain at least one run/,
				requiredArgs
			)
			// A plan's run lists its test cases; it takes no filters and can't be live.
			h.testInvalidBody(
				{ title: 'Plan', runs: [{ title: 'Run 1', queryPlans: [{ folderIds: [1] }] }] },
				/tcaseIds/,
				requiredArgs
			)
			h.testInvalidBody(
				{
					title: 'Plan',
					runs: [{ title: 'Run 1', queryPlans: [{ tcaseIds: ['abc'], folderIds: [1] }] }],
				},
				/runs\.0\.queryPlans\.0\.folderIds: .*folderIds, tagIds and priorities aren't supported/,
				requiredArgs
			)
			h.testInvalidBody(
				{
					title: 'Plan',
					runs: [{ title: 'Run 1', type: 'live', queryPlans: [{ tcaseIds: ['abc'] }] }],
				},
				/runs\.0\.type: .*a live run can't be part of a plan/,
				requiredArgs
			)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--body',
		JSON.stringify({
			title: 'Plan',
			runs: [{ title: 'Run', queryPlans: [{ tcaseIds: ['abc'] }] }],
		}),
	])
})

test('creates a test plan on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const tcase = await createTCase(project.code, folderId)
	const result = await runCli<CreateTestPlanResponse>(
		'api',
		'test-plans',
		'create',
		'--project-code',
		project.code,
		'--body',
		JSON.stringify({
			title: 'Live Plan',
			runs: [
				{
					title: 'Run 1',
					queryPlans: [{ tcaseIds: [tcase.id] }],
				},
			],
		})
	)
	expect(result).toHaveProperty('id')
})

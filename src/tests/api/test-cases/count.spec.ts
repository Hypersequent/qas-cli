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
	testRejectsInvalidIdentifier,
	expectValidationError,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'test-cases', 'count', ...args)

describe('mocked', () => {
	let lastUrl: URL | null = null
	let lastParams: PathParams = {}

	useMockServer(
		http.get(`${baseURL}/api/public/v0/project/:projectCode/tcase/count`, ({ request, params }) => {
			expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
			lastParams = params
			lastUrl = new URL(request.url)
			return HttpResponse.json({ count: 42 })
		})
	)

	afterEach(() => {
		lastUrl = null
		lastParams = {}
	})

	test('counts test cases', async ({ project }) => {
		const result = await runCommand('--project-code', project.code)
		expect(lastParams.projectCode).toBe(project.code)
		expect(result).toEqual({ count: 42 })
	})

	test('passes filter params as query parameters', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--folders',
			'1, 2,',
			'--recursive',
			'--search',
			'login',
			'--types',
			'standalone, template',
			'--priorities',
			'low, high',
			'--tcase-ids',
			'4,TC-9',
			'--author-ids',
			'2,5',
			'--cf-automation',
			'Automated',
			'--cf-automation',
			'true'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastUrl).not.toBeNull()
		expect(lastUrl!.searchParams.get('recursive')).toEqual('true')
		expect(lastUrl!.searchParams.getAll('folders')).toEqual(['1', '2'])
		expect(lastUrl!.searchParams.get('search')).toEqual('login')
		expect(lastUrl!.searchParams.getAll('types')).toEqual(['standalone', 'template'])
		expect(lastUrl!.searchParams.getAll('priorities')).toEqual(['low', 'high'])
		expect(lastUrl!.searchParams.getAll('tcaseIds')).toEqual(['4', 'TC-9'])
		expect(lastUrl!.searchParams.getAll('authorIds')).toEqual(['2', '5'])
		expect(lastUrl!.searchParams.getAll('cf_automation')).toEqual(['Automated', 'true'])
	})
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code')

	test.each(['folders', 'tags'])('rejects a non-integer in --%s', async (option) => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', `--${option}`, '1,a'),
			new RegExp(`--${option}\\.1: .*expected number`)
		)
	})
})

test('counts test cases on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	await createTCase(project.code, folderId)
	const result = await runCli<{ count: number }>(
		'api',
		'test-cases',
		'count',
		'--project-code',
		project.code
	)
	expect(result.count).toBe(1)
})

import { HttpResponse, http, type PathParams } from 'msw'
import { afterEach, describe, expect } from 'vitest'
import type { TCase } from '../../../api/tcases'
import type { PaginatedResponse } from '../../../api/schemas'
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
	runCli<T>('api', 'test-cases', 'list', ...args)

describe('mocked', () => {
	const mockResponse = { data: [{ id: 'tc1', title: 'Test' }], total: 1, offset: 0, limit: 25 }

	let lastParams: PathParams = {}
	let lastSearchParams: URLSearchParams | null = null

	useMockServer(
		http.get(
			`${baseURL}/api/public/v0/project/:projectCode/tcase/paginated`,
			({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastSearchParams = new URL(request.url).searchParams
				return HttpResponse.json(mockResponse)
			}
		)
	)

	afterEach(() => {
		lastParams = {}
		lastSearchParams = null
	})

	test('lists test cases', async ({ project }) => {
		const result = await runCommand('--project-code', project.code)
		expect(lastParams.projectCode).toBe(project.code)
		expect(result).toEqual(mockResponse)
	})

	test('passes offset and limit as query parameters', async ({ project }) => {
		const result = await runCommand(
			'--project-code',
			project.code,
			'--offset',
			'20',
			'--limit',
			'10'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastSearchParams).not.toBeNull()
		expect(lastSearchParams!.get('offset')).toBe('20')
		expect(lastSearchParams!.get('limit')).toBe('10')
		expect(result).toEqual(mockResponse)
	})

	test('passes filter params', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--folders',
			'1,2',
			'--priorities',
			'high',
			'--search',
			'login'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastSearchParams).not.toBeNull()
		expect(lastSearchParams!.get('priorities')).toBe('high')
		expect(lastSearchParams!.get('search')).toBe('login')
		expect(lastSearchParams!.getAll('folders')).toEqual(['1', '2'])
	})

	test('trims the items of comma-separated filters and drops empty ones', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--folders',
			'1, 2,',
			'--tags',
			'3, ,4',
			'--priorities',
			'low, high',
			'--types',
			'standalone, template',
			'--include',
			'steps, tags'
		)
		expect(lastSearchParams!.getAll('folders')).toEqual(['1', '2'])
		expect(lastSearchParams!.getAll('tags')).toEqual(['3', '4'])
		expect(lastSearchParams!.getAll('priorities')).toEqual(['low', 'high'])
		expect(lastSearchParams!.getAll('types')).toEqual(['standalone', 'template'])
		expect(lastSearchParams!.getAll('include')).toEqual(['steps', 'tags'])
	})
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code')

	test('rejects the removed --page option', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--page', '1'),
			/Unknown argument: page/
		)
	})

	test.each(['folders', 'tags'])('rejects a non-integer in --%s', async (option) => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', `--${option}`, '1,a'),
			new RegExp(`--${option}: ${option}\\.1: .*expected number`)
		)
	})

	test('rejects --limit above 1000', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--limit', '1001'),
			/--limit.*must be at most 1000/
		)
	})

	test('rejects --offset -1', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--offset', '-1'),
			/--offset.*expected number to be >=0/i
		)
	})

	test('rejects --limit -1', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--limit', '-1'),
			/--limit.*expected number to be >=0/i
		)
	})

	test('rejects invalid --sort-order', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--sort-order', 'invalid'),
			/sort-order.*Choices.*asc.*desc/
		)
	})
})

describe('live', { tags: ['live'] }, () => {
	function expectBaseFields(tcase: TCase) {
		expect(tcase).toHaveProperty('id')
		expect(tcase).toHaveProperty('legacyId')
		expect(tcase).toHaveProperty('version')
		expect(tcase).toHaveProperty('type')
		expect(tcase).toHaveProperty('title')
		expect(tcase).toHaveProperty('seq')
		expect(tcase).toHaveProperty('folderId')
		expect(tcase).toHaveProperty('pos')
		expect(tcase).toHaveProperty('priority')
		expect(tcase).toHaveProperty('authorId')
		expect(tcase).toHaveProperty('isDraft')
		expect(tcase).toHaveProperty('isLatestVersion')
		expect(tcase).toHaveProperty('isEmpty')
		expect(tcase).toHaveProperty('createdAt')
		expect(tcase).toHaveProperty('updatedAt')
	}

	test('lists test cases', async ({ project }) => {
		const folder = await createFolder(project.code)
		const folderId = folder.ids[0][0]
		await createTCase(project.code, folderId)
		const result = await runCli<PaginatedResponse<TCase>>(
			'api',
			'test-cases',
			'list',
			'--project-code',
			project.code
		)

		expect(result).toHaveProperty('total')
		expect(Array.isArray(result.data)).toBe(true)
		expect(result.data.length).toBe(1)
		expectBaseFields(result.data[0])
	})

	test('lists test cases with include', async ({ project }) => {
		const folder = await createFolder(project.code)
		const folderId = folder.ids[0][0]
		await createTCase(project.code, folderId)
		const result = await runCli<PaginatedResponse<TCase>>(
			'api',
			'test-cases',
			'list',
			'--project-code',
			project.code,
			'--include',
			'tags,requirements'
		)

		expect(result.data.length).toBe(1)
		const tcase = result.data[0]
		expectBaseFields(tcase)
		expect(Array.isArray(tcase.tags)).toBe(true)
		expect(Array.isArray(tcase.requirements)).toBe(true)
	})
})

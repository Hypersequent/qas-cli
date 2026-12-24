import { HttpResponse, http, type PathParams } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import type { TCase } from '../../../api/tcases'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	createFolder,
	expectValidationError,
	testRejectsInvalidIdentifier,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'test-cases', 'create', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}
	useMockServer(
		http.post(
			`${baseURL}/api/public/v0/project/:projectCode/tcase`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json({ id: 'tc1', seq: 1 }, { status: 201 })
			}
		)
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	test('creates a test case', async ({ project }) => {
		const result = await runCommand(
			'--project-code',
			project.code,
			'--body',
			'{"title": "Login test", "type": "standalone", "folderId": 1, "priority": "high"}'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'Login test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
		})
		expect(result).toEqual({ id: 'tc1', seq: 1 })
	})

	test('creates a test case with all optional fields using correct field names', async ({
		project,
	}) => {
		const body = JSON.stringify({
			title: 'Full test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			tags: ['smoke', 'regression'],
			isDraft: true,
			steps: [{ description: 'Click button', expected: 'Dialog opens' }],
			precondition: { text: 'User is logged in' },
		})
		await runCommand('--project-code', project.code, '--body', body)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'Full test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			tags: ['smoke', 'regression'],
			isDraft: true,
			steps: [{ description: 'Click button', expected: 'Dialog opens' }],
			precondition: { text: 'User is logged in' },
		})
	})

	test('creates a test case with multiple steps', async ({ project }) => {
		const body = JSON.stringify({
			title: 'Multi-step test',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			steps: [
				{ description: 'Navigate to login page', expected: 'Login page is displayed' },
				{ description: 'Enter credentials', expected: 'Fields are filled' },
				{ description: 'Click submit', expected: 'User is logged in' },
			],
		})
		await runCommand('--project-code', project.code, '--body', body)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'Multi-step test',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			steps: [
				{ description: 'Navigate to login page', expected: 'Login page is displayed' },
				{ description: 'Enter credentials', expected: 'Fields are filled' },
				{ description: 'Click submit', expected: 'User is logged in' },
			],
		})
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = { title: 'Body Test', type: 'standalone', folderId: 1, priority: 'high' }
			const requiredArgs = ['--project-code', 'PRJ']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: validBody,
				flags: ['--title', 'Overridden'],
				expectedRequest: {
					title: 'Overridden',
					type: 'standalone',
					folderId: 1,
					priority: 'high',
				},
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody(
				{ title: '', type: 'standalone', folderId: 1, priority: 'high' },
				/must not be empty/,
				requiredArgs
			)
		}
	)

	test('creates a test case with sharedPreconditionId', async ({ project }) => {
		const body = JSON.stringify({
			title: 'With shared precondition',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			precondition: { sharedPreconditionId: 42 },
		})
		await runCommand('--project-code', project.code, '--body', body)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'With shared precondition',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			precondition: { sharedPreconditionId: 42 },
		})
	})

	test('takes the test case get prints', async () => {
		const tcase = {
			id: 'tc1',
			title: 'Copy',
			type: 'standalone',
			folderId: 1,
			priority: 'low',
			files: null,
			links: null,
			precondition: { id: 3, version: 1, type: 'standalone', text: 'Logged in' },
			steps: [{ id: 9, version: 1, type: 'standalone', description: 'Click', expected: 'Opens' }],
		}
		await runCommand('--project-code', 'PRJ', '--body', JSON.stringify(tcase))
		expect(lastRequest).toEqual({
			title: 'Copy',
			type: 'standalone',
			folderId: 1,
			priority: 'low',
			files: null,
			links: null,
			precondition: { text: 'Logged in' },
			steps: [{ description: 'Click', expected: 'Opens' }],
		})
	})

	test('creates a test case with requirements, links and files', async ({ project }) => {
		const requirements = [{ text: 'REQ-1', url: 'https://example.com/req/1' }, { text: 'REQ-2' }]
		const links = [{ text: 'Docs', url: 'https://example.com/docs' }]
		const files = [
			{
				id: 'f1',
				url: 'https://example.com/f1',
				fileName: 'log.txt',
				mimeType: 'text/plain',
				size: 3,
			},
		]
		const expected = {
			title: 'With links',
			type: 'standalone',
			folderId: 1,
			priority: 'low',
			pos: 0,
			requirements,
			links,
			files,
		}
		await runCommand('--project-code', project.code, '--body', JSON.stringify(expected))
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual(expected)

		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'With links',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'low',
			'--pos',
			'0',
			'--requirements',
			JSON.stringify(requirements),
			'--links',
			JSON.stringify(links),
			'--files',
			JSON.stringify(files)
		)
		expect(lastRequest).toEqual(expected)
	})

	test('creates a test case using individual fields', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'CLI Test',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'high'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastRequest).toEqual({
			title: 'CLI Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
		})
	})

	test('individual fields override json body', async ({ project }) => {
		const body = JSON.stringify({
			title: 'From body',
			type: 'standalone',
			folderId: 1,
			priority: 'low',
			precondition: { text: 'Body precondition' },
		})
		await runCommand(
			'--project-code',
			project.code,
			'--body',
			body,
			'--title',
			'Overridden',
			'--priority',
			'high'
		)
		expect(lastRequest).toEqual({
			title: 'Overridden',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { text: 'Body precondition' },
		})
	})

	test('--precondition-text overrides body precondition', async ({ project }) => {
		const body = JSON.stringify({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { text: 'Body precondition' },
		})
		await runCommand(
			'--project-code',
			project.code,
			'--body',
			body,
			'--precondition-text',
			'CLI precondition'
		)
		expect(lastRequest).toEqual({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { items: [{ text: 'CLI precondition' }] },
		})
	})

	test('--precondition-id overrides body precondition', async ({ project }) => {
		const body = JSON.stringify({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { text: 'Body precondition' },
		})
		await runCommand('--project-code', project.code, '--body', body, '--precondition-id', '42')
		expect(lastRequest).toEqual({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { sharedPreconditionId: 42 },
		})
	})

	test('--precondition-items overrides body precondition', async ({ project }) => {
		const items = [
			{ text: 'User is logged in', data: [{ type: 'link', data: { value: 'https://a.example' } }] },
			{ text: 'Cart is empty' },
		]
		const body = JSON.stringify({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { text: 'Body precondition' },
		})
		await runCommand(
			'--project-code',
			project.code,
			'--body',
			body,
			'--precondition-items',
			JSON.stringify(items)
		)
		expect(lastRequest).toEqual({
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { items },
		})
	})

	test('sends every precondition field of the body, as the API picks one', async ({ project }) => {
		const body = {
			title: 'Test',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			precondition: { sharedPreconditionId: 42, items: [{ text: 'Item' }], text: 'Text' },
		}
		await runCommand('--project-code', project.code, '--body', JSON.stringify(body))
		expect(lastRequest).toEqual(body)
	})

	test('creates a template test case with custom fields', async ({ project }) => {
		const body = {
			title: 'With custom fields',
			type: 'template',
			folderId: 1,
			priority: 'medium',
			customFields: {
				field1: { isDefault: false, value: 'custom value' },
				field2: { isDefault: true },
				field3: { value: 'without isDefault' },
			},
		}
		await runCommand('--project-code', project.code, '--body', JSON.stringify(body))
		expect(lastRequest).toEqual(body)
	})

	test('creates a template test case with parameter values', async ({ project }) => {
		const body = {
			title: 'Login ${browser}',
			type: 'template',
			folderId: 1,
			priority: 'medium',
			parameterValues: [
				{ values: { browser: 'Chrome', os: 'Windows' } },
				{ values: { browser: 'Firefox', os: 'Linux' } },
			],
			filledTCaseTitleSuffixParams: ['browser'],
		}
		await runCommand('--project-code', project.code, '--body', JSON.stringify(body))
		expect(lastRequest).toEqual(body)
	})

	test('creates a test case with --custom-fields option', async ({ project }) => {
		const customFields = { field1: { isDefault: false, value: 'test' } }
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'With CF option',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'high',
			'--custom-fields',
			JSON.stringify(customFields)
		)
		expect(lastRequest).toEqual({
			title: 'With CF option',
			type: 'standalone',
			folderId: 1,
			priority: 'high',
			customFields,
		})
	})

	test('creates a template test case with --parameter-values option', async ({ project }) => {
		const parameterValues = [{ values: { browser: 'Chrome' } }]
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'Login ${browser}',
			'--type',
			'template',
			'--folder-id',
			'1',
			'--priority',
			'high',
			'--parameter-values',
			JSON.stringify(parameterValues),
			'--title-suffix-params',
			'browser, device'
		)
		expect(lastRequest).toEqual({
			title: 'Login ${browser}',
			type: 'template',
			folderId: 1,
			priority: 'high',
			parameterValues,
			filledTCaseTitleSuffixParams: ['browser', 'device'],
		})
	})

	test('creates a test case with individual fields and --tags, --is-draft, --steps', async ({
		project,
	}) => {
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'Tagged test',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'medium',
			'--tags',
			'smoke,regression',
			'--is-draft',
			'--steps',
			'[{"description": "Step 1", "expected": "Result 1"}]'
		)
		expect(lastRequest).toEqual({
			title: 'Tagged test',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			tags: ['smoke', 'regression'],
			isDraft: true,
			steps: [{ description: 'Step 1', expected: 'Result 1' }],
		})
	})

	test('--tags "" sends an empty tags array', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'No tags',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'medium',
			'--tags',
			''
		)
		expect(lastRequest).toEqual({
			title: 'No tags',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			tags: [],
		})
	})

	test('trims tag names and drops empty ones', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--title',
			'Messy tags',
			'--type',
			'standalone',
			'--folder-id',
			'1',
			'--priority',
			'medium',
			'--tags',
			' smoke , ,regression, '
		)
		expect(lastRequest).toEqual({
			title: 'Messy tags',
			type: 'standalone',
			folderId: 1,
			priority: 'medium',
			tags: ['smoke', 'regression'],
		})
	})
})

test('creates a test case on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const created = await runCommand<{ id: string; seq: number }>(
		'--project-code',
		project.code,
		'--body',
		JSON.stringify({
			title: 'Live Test Case',
			type: 'standalone',
			folderId,
			priority: 'medium',
		})
	)
	expect(typeof created.id).toBe('string')
	expect(created.seq).toBe(1)
})

test(
	'creates a template test case with parameter values on live server',
	{ tags: ['live'] },
	async ({ project }) => {
		const folder = await createFolder(project.code)
		const folderId = folder.ids[0][0]
		const body = {
			title: 'Login ${browser}',
			type: 'template' as const,
			folderId,
			priority: 'medium' as const,
			parameterValues: [{ values: { browser: 'Chrome' } }, { values: { browser: 'Firefox' } }],
			filledTCaseTitleSuffixParams: ['browser'],
		}
		const created = await runCommand<{ id: string; seq: number }>(
			'--project-code',
			project.code,
			'--body',
			JSON.stringify(body)
		)
		const result = await runCli<TCase>(
			'api',
			'test-cases',
			'get',
			'--project-code',
			project.code,
			'--tcase-id',
			created.id
		)
		expect(result.title).toBe(body.title)
		expect(result.folderId).toBe(body.folderId)
		expect(result).toHaveProperty('id')
	}
)

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--body',
		JSON.stringify({ title: 'Test', type: 'standalone', folderId: 1, priority: 'high' }),
	])

	test('rejects invalid JSON', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--body', 'not-json'),
			/Failed to parse --body as JSON/
		)
	})

	test('rejects missing required fields', async () => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--body', '{"title": "Test"}'),
			/Invalid arguments/
		)
	})

	// The body field has another name than the flag that sets it
	test('reports a title suffix on a standalone test case against --title-suffix-params', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'standalone',
					'--folder-id',
					'1',
					'--priority',
					'high',
					'--title-suffix-params',
					'browser'
				),
			/--title-suffix-params: filledTCaseTitleSuffixParams is only allowed for "template" test cases/
		)
	})

	test.each([
		['precondition-text', 'Some text', 'precondition-id', '42'],
		['precondition-text', 'Some text', 'precondition-items', '[{"text": "Item"}]'],
		['precondition-items', '[{"text": "Item"}]', 'precondition-id', '42'],
	])('rejects --%s and --%s together', async (first, firstValue, second, secondValue) => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'standalone',
					'--folder-id',
					'1',
					'--priority',
					'high',
					`--${first}`,
					firstValue,
					`--${second}`,
					secondValue
				),
			new RegExp(`${first} and ${second} are mutually exclusive`)
		)
	})

	test.each([
		[
			'--body',
			'{"title": "Test", "type": "standalone", "folderId": 1, "priority": "high", "precondition": {}}',
			/precondition requires sharedPreconditionId, items or text/,
		],
		['--precondition-text', '', /--precondition-text: text must not be empty/],
	])('rejects a precondition without content: %s "%s"', async (flag, value, error) => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--title', 'Test', flag, value),
			error
		)
	})

	test('rejects a link that is not an http or https URL', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--title',
					'Test',
					'--type',
					'standalone',
					'--folder-id',
					'1',
					'--priority',
					'high',
					'--links',
					'[{"text": "FTP", "url": "ftp://example.com/spec"}]'
				),
			/--links.*must be an http or https URL/
		)
	})

	test('rejects parameterValues on standalone test case', async () => {
		await expectValidationError(
			() =>
				runCommand(
					'--project-code',
					'PRJ',
					'--body',
					JSON.stringify({
						title: 'Test',
						type: 'standalone',
						folderId: 1,
						priority: 'high',
						parameterValues: [{ values: { browser: 'Chrome' } }],
					})
				),
			/parameterValues.*only allowed for "template"/
		)
	})
})

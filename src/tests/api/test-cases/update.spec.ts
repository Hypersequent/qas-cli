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
	createTCase,
	testRejectsInvalidIdentifier,
	expectValidationError,
	testBodyInput,
} from '../test-helper'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'test-cases', 'update', ...args)

describe('mocked', () => {
	let lastRequest: unknown = null
	let lastParams: PathParams = {}

	useMockServer(
		http.patch(
			`${baseURL}/api/public/v0/project/:projectCode/tcase/:id`,
			async ({ request, params }) => {
				expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
				lastParams = params
				lastRequest = await request.json()
				return HttpResponse.json({ message: 'Test case updated' })
			}
		)
	)

	beforeEach(() => {
		lastRequest = null
		lastParams = {}
	})

	test('updates a test case with new field names', async ({ project }) => {
		const body = JSON.stringify({
			isDraft: false,
			tags: ['smoke'],
			steps: [{ description: 'Step 1', expected: 'Result 1' }],
			precondition: { text: 'Logged in' },
		})
		await runCommand('--project-code', project.code, '--tcase-id', 'tc1', '--body', body)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastParams.id).toBe('tc1')
		expect(lastRequest).toEqual({
			isDraft: false,
			tags: ['smoke'],
			steps: [{ description: 'Step 1', expected: 'Result 1' }],
			precondition: { text: 'Logged in' },
		})
	})

	test('takes the test case get prints', async () => {
		const items = [{ text: '', data: [{ type: 'text', data: { value: 'admin' } }] }]
		const tcase = {
			id: 'tc1',
			seq: 4,
			type: 'standalone',
			title: 'Login',
			files: null,
			links: null,
			precondition: { id: 3, version: 1, type: 'standalone', text: '', items },
			steps: [{ id: 9, version: 1, type: 'standalone', description: 'Click', expected: 'Opens' }],
		}
		await runCommand('--project-code', 'PRJ', '--tcase-id', 'tc1', '--body', JSON.stringify(tcase))
		expect(lastRequest).toEqual({
			title: 'Login',
			files: null,
			links: null,
			precondition: { text: '', items },
			steps: [{ description: 'Click', expected: 'Opens' }],
		})
	})

	test.each([
		{
			body: {
				precondition: { id: 42, type: 'shared', title: 'Logged in', text: '<p>Logged in</p>' },
			},
			error: /precondition: send a shared one as \{"sharedPreconditionId": 42\}/,
		},
		{
			body: { steps: [{ id: 7, type: 'shared', title: 'Open the app', subSteps: [] }] },
			error: /steps\.0: send a shared one as \{"sharedStepId": 7\}/,
		},
	])('rejects a shared item as get prints it: $error', async ({ body, error }) => {
		await expectValidationError(
			() =>
				runCommand('--project-code', 'PRJ', '--tcase-id', 'tc1', '--body', JSON.stringify(body)),
			error
		)
		expect(lastRequest).toBeNull()
	})

	test('updates with --precondition-text', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--precondition-text',
			'User is logged in'
		)
		expect(lastRequest).toEqual({
			precondition: { items: [{ text: 'User is logged in' }] },
		})
	})

	test.each([
		[
			'items with text, data or both',
			[
				{ text: 'User is logged in' },
				{ data: [{ type: 'text', data: { value: 'admin' } }] },
				{ text: 'Cart is empty', data: [{ type: 'text', data: { value: '0' } }] },
			],
		],
		['an empty list, which clears the precondition', []],
	])('updates with --precondition-items: %s', async (_, items) => {
		await runCommand(
			'--project-code',
			'PRJ',
			'--tcase-id',
			'tc1',
			'--precondition-items',
			JSON.stringify(items)
		)
		expect(lastRequest).toEqual({ precondition: { items } })
	})

	test('updates with --precondition-id', async ({ project }) => {
		await runCommand('--project-code', project.code, '--tcase-id', 'tc1', '--precondition-id', '42')
		expect(lastRequest).toEqual({
			precondition: { sharedPreconditionId: 42 },
		})
	})

	test('updates a test case', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--body',
			'{"title": "Updated"}'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastParams.id).toBe('tc1')
		expect(lastRequest).toEqual({ title: 'Updated' })
	})
	test('updates using individual fields', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--title',
			'Updated via CLI'
		)
		expect(lastParams.projectCode).toBe(project.code)
		expect(lastParams.id).toBe('tc1')
		expect(lastRequest).toEqual({ title: 'Updated via CLI' })
	})

	test('individual fields override json body', async ({ project }) => {
		const body = JSON.stringify({
			title: 'From body',
			precondition: { text: 'Body precondition' },
			priority: 'low',
		})
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--body',
			body,
			'--title',
			'Overridden',
			'--priority',
			'high'
		)
		expect(lastRequest).toEqual({
			title: 'Overridden',
			precondition: { text: 'Body precondition' },
			priority: 'high',
		})
	})

	test('updates with --tags, --is-draft, --steps, --requirements, --links, --files', async ({
		project,
	}) => {
		const steps = [
			{
				description: 'Click',
				expected: 'Opens',
				data: [{ type: 'text', label: 'User', data: { value: 'admin' } }],
			},
		]
		const files = [{ id: 'f1', fileName: 'log.txt', mimeType: 'text/plain', size: 3 }]
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--title',
			'With extras',
			'--tags',
			'smoke,e2e',
			'--is-draft',
			'--steps',
			JSON.stringify(steps),
			'--requirements',
			'[{"text": "REQ-1", "url": "https://example.com/req/1"}]',
			'--links',
			'[{"text": "Spec", "url": "https://example.com/spec"}]',
			'--files',
			JSON.stringify(files),
			'--title-suffix-params',
			'browser'
		)
		expect(lastRequest).toEqual({
			title: 'With extras',
			tags: ['smoke', 'e2e'],
			isDraft: true,
			steps,
			requirements: [{ text: 'REQ-1', url: 'https://example.com/req/1' }],
			links: [{ text: 'Spec', url: 'https://example.com/spec' }],
			files,
			filledTCaseTitleSuffixParams: ['browser'],
		})
	})

	test('--tags "" clears tags by sending an empty array, a bare --tags fails', async ({
		project,
	}) => {
		await expectValidationError(
			() =>
				runCommand('--project-code', project.code, '--tcase-id', 'tc1', '--title', 'X', '--tags'),
			/Not enough arguments following: tags/
		)
		expect(lastRequest).toBeNull()

		await runCommand('--project-code', project.code, '--tcase-id', 'tc1', '--tags', '')
		expect(lastRequest).toEqual({ tags: [] })
	})

	test('trims tag names and drops empty ones', async ({ project }) => {
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--tags',
			' smoke , ,e2e '
		)
		expect(lastRequest).toEqual({ tags: ['smoke', 'e2e'] })
	})

	test('updates a test case with custom fields', async ({ project }) => {
		const body = {
			customFields: {
				field1: { isDefault: false, value: 'updated value' },
				field2: { isDefault: true },
			},
		}
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--body',
			JSON.stringify(body)
		)
		expect(lastRequest).toEqual(body)
	})

	test('updates a test case with parameter values', async ({ project }) => {
		const body = {
			parameterValues: [
				{ tcaseId: 'tc-filled-1', values: { browser: 'Chrome' } },
				{ values: { browser: 'Safari' } },
			],
		}
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--body',
			JSON.stringify(body)
		)
		expect(lastRequest).toEqual(body)
	})

	test('updates with --custom-fields option', async ({ project }) => {
		const customFields = { field1: { isDefault: false, value: 'via option' } }
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--custom-fields',
			JSON.stringify(customFields)
		)
		expect(lastRequest).toEqual({ customFields })
	})

	test('updates with --parameter-values option', async ({ project }) => {
		const parameterValues = [{ values: { browser: 'Edge' } }]
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			'tc1',
			'--parameter-values',
			JSON.stringify(parameterValues)
		)
		expect(lastRequest).toEqual({ parameterValues })
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = { title: 'Updated' }
			const requiredArgs = ['--project-code', 'PRJ', '--tcase-id', 'tc1']
			h.testInlineBody(validBody, validBody, requiredArgs)
			h.testBodyFile(validBody, validBody, requiredArgs)
			h.testFieldOverride({
				body: { title: 'Original', priority: 'low' },
				flags: ['--title', 'Overridden'],
				expectedRequest: { title: 'Overridden', priority: 'low' },
				requiredArgs,
			})
			h.testInvalidJson(requiredArgs)
			h.testInvalidBody({ title: '' }, /must not be empty/, requiredArgs)
		}
	)
})

describe('validation errors', () => {
	testRejectsInvalidIdentifier(runCommand, 'project-code', 'code', [
		'--tcase-id',
		'tc1',
		'--body',
		JSON.stringify({ title: 'Updated' }),
	])
	testRejectsInvalidIdentifier(runCommand, 'tcase-id', 'tcaseRef', [
		'--project-code',
		'PRJ',
		'--body',
		JSON.stringify({ title: 'Updated' }),
	])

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
					'--tcase-id',
					'tc1',
					`--${first}`,
					firstValue,
					`--${second}`,
					secondValue
				),
			new RegExp(`${first} and ${second} are mutually exclusive`)
		)
	})

	// The API drops an item without content, so a misspelled key would clear the precondition
	test.each([
		[
			'--precondition-items',
			'[{"txt": "Item"}]',
			/--precondition-items\.0: an item must have text or data/,
		],
		[
			'--precondition-items',
			'[{"text": "Item"}, {"text": " ", "data": []}]',
			/--precondition-items\.1: an item must have text or data/,
		],
		['--precondition-text', ' ', /--precondition-text: text must not be empty/],
		[
			'--body',
			'{"precondition": {"items": [{}]}}',
			/precondition\.items\.0: an item must have text or data/,
		],
	])('rejects a precondition without content: %s %s', async (flag, value, error) => {
		await expectValidationError(
			() => runCommand('--project-code', 'PRJ', '--tcase-id', 'tc1', flag, value),
			error
		)
	})
})

test(
	'updates a template test case with parameter values on live server',
	{ tags: ['live'] },
	async ({ project }) => {
		const folder = await createFolder(project.code)
		const folderId = folder.ids[0][0]
		const createBody = {
			title: 'Template ${env}',
			type: 'template' as const,
			folderId,
			priority: 'medium' as const,
			parameterValues: [{ values: { env: 'staging' } }],
			filledTCaseTitleSuffixParams: ['env'],
		}
		const created = await runCli<{ id: string; seq: number }>(
			'api',
			'test-cases',
			'create',
			'--project-code',
			project.code,
			'--body',
			JSON.stringify(createBody)
		)
		const updatedParams = [{ values: { env: 'staging' } }, { values: { env: 'production' } }]
		await runCommand(
			'--project-code',
			project.code,
			'--tcase-id',
			created.id,
			'--parameter-values',
			JSON.stringify(updatedParams)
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
		expect(result.title).toBe(createBody.title)
		expect(result.folderId).toBe(createBody.folderId)
	}
)

test('updates a test case on live server', { tags: ['live'] }, async ({ project }) => {
	const folder = await createFolder(project.code)
	const folderId = folder.ids[0][0]
	const created = await createTCase(project.code, folderId)
	const updateResult = await runCommand<{ message: string }>(
		'--project-code',
		project.code,
		'--tcase-id',
		created.id,
		'--body',
		JSON.stringify({ title: 'Updated Title' })
	)
	expect(typeof updateResult.message).toBe('string')

	const result = await runCli<TCase>(
		'api',
		'test-cases',
		'get',
		'--project-code',
		project.code,
		'--tcase-id',
		created.id
	)
	expect(result.title).toBe('Updated Title')
})

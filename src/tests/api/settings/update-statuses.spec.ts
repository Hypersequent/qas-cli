import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect } from 'vitest'
import {
	test,
	baseURL,
	token,
	useMockServer,
	runCli,
	expectValidationError,
	testBodyInput,
} from '../test-helper'
import { STATUS_COLORS, type Status } from '../../../api/settings'

const runCommand = <T = unknown>(...args: string[]) =>
	runCli<T>('api', 'settings', 'update-statuses', ...args)

const listStatuses = () => runCli<Status[]>('api', 'settings', 'list-statuses')

describe('mocked', () => {
	let lastRequest: unknown = null

	useMockServer(
		http.post(`${baseURL}/api/public/v0/settings/preferences/status`, async ({ request }) => {
			expect(request.headers.get('Authorization')).toEqual(`Bearer ${token}`)
			lastRequest = await request.json()
			return HttpResponse.json({ message: 'Statuses updated' })
		})
	)

	beforeEach(() => {
		lastRequest = null
	})

	test('updates custom statuses', async () => {
		const statuses = [{ id: 'custom1', name: 'Retest', color: 'orange', isActive: true }]
		await runCommand('--statuses', JSON.stringify(statuses))
		expect(lastRequest).toEqual({
			statuses,
		})
	})

	testBodyInput(
		runCommand,
		() => lastRequest,
		(h) => {
			const validBody = {
				statuses: [{ id: 'custom1', name: 'Retest', color: 'orange', isActive: true }],
			}
			h.testInlineBody(validBody, validBody)
			h.testBodyFile(validBody, validBody)
			h.testInvalidJson()
			h.testInvalidBody(
				{ statuses: [{ id: 'custom1', name: '', color: 'orange', isActive: true }] },
				/name must not be empty/
			)
		}
	)
})

describe('validation errors', () => {
	test.each([
		{ label: 'a hex color', color: '#FF9800' },
		{ label: 'a color the API has no name for', color: 'indigo' },
	])('rejects $label', async ({ color }) => {
		const statuses = [{ id: 'custom1', name: 'Retest', color, isActive: true }]
		await expectValidationError(
			() => runCommand('--statuses', JSON.stringify(statuses)),
			/color.*must be one of/i
		)
	})
})

describe('live', { tags: ['live'] }, () => {
	test('statuses use named colors', async () => {
		const validColors = new Set<string>(STATUS_COLORS)
		const statuses = await listStatuses()
		expect(statuses.length).toBeGreaterThan(0)
		for (const status of statuses) {
			expect(validColors).toContain(status.color)
		}
	})
})

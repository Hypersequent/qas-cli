import { http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import { useMockServer, withLiveProject } from './test-helper'

const env = { baseURL: 'https://test.example', token: 'api-token' }
const signal = new AbortController().signal
const createURL = `${env.baseURL}/api/public/v0/project`
const deleteURL = `${env.baseURL}/api/project/:code`
const duplicate = 'a project with the same title or code already exists'

describe('live project fixture', () => {
	const server = useMockServer()

	test('retries a collision and cleans up only the created project when the test throws', async () => {
		const codes: string[] = []
		const deleted: unknown[] = []
		server.use(
			http.post(createURL, async ({ request }) => {
				const { code } = (await request.json()) as { code: string }
				codes.push(code)
				return codes.length === 1
					? HttpResponse.json({ message: duplicate }, { status: 409 })
					: HttpResponse.json({ id: 'created' })
			}),
			http.delete(deleteURL, ({ request, params }) => {
				deleted.push({ code: params.code, auth: request.headers.get('authorization') })
				return new HttpResponse(null, { status: 204 })
			})
		)

		const use = vi.fn(async () => {
			throw new Error('test failed')
		})
		await expect(withLiveProject(env, 'session', use, signal)).rejects.toThrow('test failed')
		expect(codes).toHaveLength(2)
		expect(codes[1]).not.toBe(codes[0])
		expect(use).toHaveBeenCalledWith({ code: codes[1], id: 'created' })
		expect(deleted).toEqual([{ code: codes[1], auth: 'Bearer session' }])
	})

	test.each([
		[duplicate, 409, 3],
		['permission denied', 403, 1],
	] as const)('limits attempts for %s', async (message, status, attempts) => {
		const create = vi.fn(() => HttpResponse.json({ message }, { status }))
		server.use(http.post(createURL, create))
		await expect(withLiveProject(env, 'session', vi.fn(), signal)).rejects.toThrow(message)
		expect(create).toHaveBeenCalledTimes(attempts)
	})

	test('deletes a project created after the test timed out without starting the test', async () => {
		const controller = new AbortController()
		const use = vi.fn()
		const cleanup = vi.fn(() => new HttpResponse(null, { status: 204 }))
		server.use(
			http.post(createURL, () => {
				controller.abort(new Error('timed out'))
				return HttpResponse.json({ id: 'created' })
			}),
			http.delete(deleteURL, cleanup)
		)
		await expect(withLiveProject(env, 'session', use, controller.signal)).rejects.toThrow(
			'timed out'
		)
		expect(use).not.toHaveBeenCalled()
		expect(cleanup).toHaveBeenCalledTimes(1)
	})

	test('reports failed cleanup', async () => {
		server.use(
			http.post(createURL, () => HttpResponse.json({ id: 'created' })),
			http.delete(deleteURL, () => new HttpResponse('Forbidden', { status: 403 }))
		)
		await expect(withLiveProject(env, 'session', vi.fn(), signal)).rejects.toThrow(
			/Failed to delete test project .*: 403 Forbidden/
		)
	})

	test('requires cleanup credentials before creating a project', async () => {
		const create = vi.fn(() => HttpResponse.json({ id: 'created' }))
		server.use(http.post(createURL, create))
		await expect(withLiveProject(env, null, vi.fn(), signal)).rejects.toThrow('No session token')
		expect(create).not.toHaveBeenCalled()
	})
})

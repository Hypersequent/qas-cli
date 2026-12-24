import { z } from 'zod'
import {
	MessageResponse,
	PaginatedResponse,
	PreconditionItemsSchema,
	ResourceId,
	maxChars,
	paginationParams,
	type PreconditionItem,
	validateRequest,
} from './schemas'
import { appendSearchParams, jsonResponse, withJson } from './utils'

export interface SharedPrecondition {
	id: number
	title: string
	projectId?: string
	version?: number
	type?: string
	/** @deprecated The text of all items joined. */
	text?: string
	items: PreconditionItem[]
	isLatest?: boolean
	createdAt?: string
	updatedAt?: string
	tcaseCount?: number
}

export const ListSharedPreconditionsRequestSchema = z.object({
	...paginationParams,
	include: z.string().optional(),
})

export type ListSharedPreconditionsRequest = z.infer<typeof ListSharedPreconditionsRequestSchema>

const preconditionTitleSchema = z
	.string()
	.min(1, 'title must not be empty')
	.refine(maxChars(255), 'title must be at most 255 characters')

// The API takes an empty list as omitted: it would change nothing, or fall back to text.
const sharedPreconditionItemsSchema = PreconditionItemsSchema.min(
	1,
	'items must have at least one item'
)

// The API uses text, as a single item, only when it gets no items. Blank text is fine next to
// items: `get` prints it when they hold only test data.
const isTextUsable = (req: { text?: string; items?: unknown[] }) =>
	req.items !== undefined || req.text === undefined || !!req.text.trim()
const blankTextError = { path: ['text'], error: 'text must not be empty' }

export const CreateSharedPreconditionRequestSchema = z
	.object({
		title: preconditionTitleSchema,
		text: z.string().optional(),
		items: sharedPreconditionItemsSchema.optional(),
	})
	.refine(isTextUsable, blankTextError)
	.refine((req) => req.text !== undefined || req.items !== undefined, {
		path: ['items'],
		error: 'text or items is required',
	})

export type CreateSharedPreconditionRequest = z.infer<typeof CreateSharedPreconditionRequestSchema>

export const UpdateSharedPreconditionRequestSchema = z
	.object({
		title: preconditionTitleSchema.optional(),
		text: z.string().optional(),
		items: sharedPreconditionItemsSchema.optional(),
	})
	.refine(isTextUsable, blankTextError)

export type UpdateSharedPreconditionRequest = z.infer<typeof UpdateSharedPreconditionRequestSchema>

export const createSharedPreconditionApi = (fetcher: typeof fetch) => {
	fetcher = withJson(fetcher)
	return {
		list: async (projectCode: ResourceId, params?: ListSharedPreconditionsRequest) => {
			const validated = params ? validateRequest(params, ListSharedPreconditionsRequestSchema) : {}
			return fetcher(
				appendSearchParams(
					`/api/public/v0/project/${projectCode}/shared-precondition/paginated`,
					validated
				)
			).then((r) => jsonResponse<PaginatedResponse<SharedPrecondition>>(r))
		},

		get: (projectCode: ResourceId, id: ResourceId) =>
			fetcher(`/api/public/v0/project/${projectCode}/shared-precondition/${id}`).then((r) =>
				jsonResponse<SharedPrecondition>(r)
			),

		create: async (projectCode: ResourceId, req: CreateSharedPreconditionRequest) => {
			const validated = validateRequest(req, CreateSharedPreconditionRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/shared-precondition`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<SharedPrecondition>(r))
		},

		update: async (
			projectCode: ResourceId,
			id: ResourceId,
			req: UpdateSharedPreconditionRequest
		) => {
			const validated = validateRequest(req, UpdateSharedPreconditionRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/shared-precondition/${id}`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<SharedPrecondition>(r))
		},

		delete: (projectCode: ResourceId, id: ResourceId) =>
			fetcher(`/api/public/v0/project/${projectCode}/shared-precondition/${id}`, {
				method: 'DELETE',
			}).then((r) => jsonResponse<MessageResponse>(r)),
	}
}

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
	items?: PreconditionItem[]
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

const preconditionTextSchema = z.string().min(1, 'text must not be empty')

// The API uses text, as a single item, only when it gets no items.
export const CreateSharedPreconditionRequestSchema = z
	.object({
		title: preconditionTitleSchema,
		text: preconditionTextSchema.optional(),
		items: PreconditionItemsSchema.optional(),
	})
	.refine((req) => req.text !== undefined || !!req.items?.length, 'text or items is required')

export type CreateSharedPreconditionRequest = z.infer<typeof CreateSharedPreconditionRequestSchema>

export const UpdateSharedPreconditionRequestSchema = z.object({
	title: preconditionTitleSchema.optional(),
	text: preconditionTextSchema.optional(),
	items: PreconditionItemsSchema.optional(),
})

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

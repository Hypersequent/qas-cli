import { z } from 'zod'
import {
	MAX_BULK_ITEMS,
	PaginatedResponse,
	ResourceId,
	maxChars,
	paginationParams,
	validateRequest,
} from './schemas'
import type { TrashEntry } from './trash'
import { appendSearchParams, jsonResponse, withJson } from './utils'

export interface Folder {
	id: number
	title: string
	comment: string
	pos: number
	parentId: number
	projectId: string
	path?: Folder[]
}

export interface FolderTreeNode extends Folder {
	tcaseCount?: number
	children?: FolderTreeNode[]
}

export interface FolderListResponse<T> {
	folders: T[]
}

export interface FolderIdsResponse {
	folders: Array<{ id: number }>
}

export const ListFoldersRequestSchema = z.object({
	...paginationParams,
	search: z.string().refine(maxChars(255), 'search must be at most 255 characters').optional(),
	include: z.string().optional(),
})

export type ListFoldersRequest = z.infer<typeof ListFoldersRequestSchema>

export const BulkCreateFoldersRequestSchema = z
	.array(
		z.object({
			path: z
				.array(
					z
						.string()
						.min(1, 'folder names must not be empty')
						.refine(maxChars(255), 'folder names must be at most 255 characters')
				)
				.min(1, 'path must have at least one element'),
			comment: z.string().optional(),
		})
	)
	.min(1, 'Must contain at least one folder')
	.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} folders`)

export type BulkCreateFoldersRequest = z.infer<typeof BulkCreateFoldersRequestSchema>

export interface BulkCreateFoldersResponse {
	ids: number[][]
}

export const GetFolderTreeRequestSchema = z.object({
	include: z.string().optional(),
})

export type GetFolderTreeRequest = z.infer<typeof GetFolderTreeRequestSchema>

const folderTitle = z
	.string()
	.min(1, 'title must not be empty')
	.refine(maxChars(255), 'title must be at most 255 characters')

const folderIdList = z
	.array(z.number().int().positive('folder IDs must be positive integers'))
	.min(1, 'Must contain at least one folder')
	.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} folders`)

export const CreateFolderRequestSchema = z.object({
	title: folderTitle,
	parentId: z.number().int().nonnegative('parentId must be a non-negative integer').optional(),
	pos: z.number().int().nonnegative('pos must be a non-negative integer').optional(),
	comment: z.string().optional(),
})

export type CreateFolderRequest = z.infer<typeof CreateFolderRequestSchema>

export const UpdateFolderRequestSchema = z
	.object({
		title: folderTitle.optional(),
		comment: z.string().optional(),
	})
	.refine((req) => req.title !== undefined || req.comment !== undefined, {
		message: 'title or comment is required',
	})

export type UpdateFolderRequest = z.infer<typeof UpdateFolderRequestSchema>

export const FolderPositionsSchema = z
	.array(
		z.object({
			id: z.number().int().positive('id must be a positive integer'),
			pos: z.number().int('pos must be an integer'),
		})
	)
	.min(1, 'Must contain at least one item')
	.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} items`)

export const MoveFoldersRequestSchema = z.object({
	newParentId: z.number().int().nonnegative('newParentId must be a non-negative integer'),
	items: FolderPositionsSchema,
})

export type MoveFoldersRequest = z.infer<typeof MoveFoldersRequestSchema>

export const CopyFoldersRequestSchema = z
	.object({
		folderIds: folderIdList,
		targetFolderId: z
			.number()
			.int()
			.nonnegative('targetFolderId must be a non-negative integer')
			.optional(),
		sourceProjectId: z.string().min(1, 'sourceProjectId must not be empty').optional(),
		move: z.boolean().optional(),
	})
	// The source defaults to the target project, which a move rejects
	.refine((req) => !req.move || req.sourceProjectId !== undefined, {
		message: 'move requires sourceProjectId, the project to move the folders from',
		path: ['sourceProjectId'],
	})

export type CopyFoldersRequest = z.infer<typeof CopyFoldersRequestSchema>

export const DeleteFoldersRequestSchema = z
	.object({
		folderIds: folderIdList,
		tcaseIds: z.array(z.string().min(1, 'test case IDs must not be empty')).optional(),
	})
	.refine((req) => req.folderIds.length + (req.tcaseIds?.length ?? 0) <= MAX_BULK_ITEMS, {
		message: `folderIds and tcaseIds must contain at most ${MAX_BULK_ITEMS} IDs together`,
		path: ['folderIds'],
	})

export type DeleteFoldersRequest = z.infer<typeof DeleteFoldersRequestSchema>

export const createFolderApi = (fetcher: typeof fetch) => {
	fetcher = withJson(fetcher)
	return {
		list: async (projectCode: ResourceId, params?: ListFoldersRequest) => {
			const validated = params ? validateRequest(params, ListFoldersRequestSchema) : {}
			return fetcher(
				appendSearchParams(`/api/public/v0/project/${projectCode}/folder/paginated`, validated)
			).then((r) => jsonResponse<PaginatedResponse<Folder>>(r))
		},

		bulkCreate: async (projectCode: ResourceId, req: BulkCreateFoldersRequest) => {
			const validated = validateRequest(req, BulkCreateFoldersRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder/upsert`, {
				method: 'POST',
				body: JSON.stringify({ folders: validated }),
			}).then((r) => jsonResponse<BulkCreateFoldersResponse>(r))
		},

		get: (projectCode: ResourceId, folderId: ResourceId) =>
			fetcher(`/api/public/v0/project/${projectCode}/folder/${folderId}`).then((r) =>
				jsonResponse<Folder>(r)
			),

		getTree: async (projectCode: ResourceId, request: GetFolderTreeRequest) => {
			const validated = validateRequest(request, GetFolderTreeRequestSchema)
			return fetcher(
				appendSearchParams(`/api/public/v0/project/${projectCode}/folder/tree`, validated)
			).then((r) => jsonResponse<FolderListResponse<FolderTreeNode>>(r))
		},

		getPath: (projectCode: ResourceId, folderId: ResourceId) =>
			fetcher(`/api/public/v0/project/${projectCode}/folder/${folderId}/path`).then((r) =>
				jsonResponse<FolderListResponse<Folder>>(r)
			),

		create: async (projectCode: ResourceId, req: CreateFolderRequest) => {
			const validated = validateRequest(req, CreateFolderRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<Folder>(r))
		},

		update: async (projectCode: ResourceId, folderId: ResourceId, req: UpdateFolderRequest) => {
			const validated = validateRequest(req, UpdateFolderRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder/${folderId}`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<Folder>(r))
		},

		move: async (projectCode: ResourceId, req: MoveFoldersRequest) => {
			const validated = validateRequest(req, MoveFoldersRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder/location`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<FolderIdsResponse>(r))
		},

		copy: async (projectCode: ResourceId, req: CopyFoldersRequest) => {
			const validated = validateRequest(req, CopyFoldersRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder/copy`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<FolderIdsResponse>(r))
		},

		delete: async (projectCode: ResourceId, req: DeleteFoldersRequest) => {
			const validated = validateRequest(req, DeleteFoldersRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/folder/delete`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TrashEntry>(r))
		},
	}
}

export type FolderApi = ReturnType<typeof createFolderApi>

import { z } from 'zod'
import {
	MAX_BULK_ITEMS,
	PaginatedResponse,
	PreconditionItemsSchema,
	ResourceId,
	httpUrlSchema,
	linkSchema,
	filterOpEnum,
	maxChars,
	paginationParams,
	priorityEnum,
	resultStatusEnum,
	tcaseTypeEnum,
	validateRequest,
	DailyStatsRequestSchema,
	type DailyStatsRequest,
	type PreconditionItem,
} from './schemas'
import { appendSearchParams, jsonResponse, withCustomFieldParams, withJson } from './utils'
import type { Folder } from './folders'
import type { Project, ProjectLink } from './projects'
import type { Tag } from './tags'
import type { TrashEntry } from './trash'

export interface TCaseFile {
	id: string
	fileName: string
	mimeType: string
	size: number
	url?: string
}

export interface TCaseRequirement {
	id: string
	text: string
	url: string
}

export interface TCaseSubStep {
	id: number
	type: string
	version: number
	isLatest: boolean
	description?: string
	expected?: string
	deletedAt?: string
}

export interface TCaseStep {
	id: number
	type: string
	version: number
	isLatest: boolean
	title?: string
	subSteps?: TCaseSubStep[]
	description?: string
	expected?: string
	deletedAt?: string
}

export interface TCasePrecondition {
	projectId: string
	id: number
	version: number
	title?: string
	type: string
	/** @deprecated The text of all items joined. */
	text: string
	items: PreconditionItem[]
	isLatest: boolean
	createdAt: string
	updatedAt: string
	deletedAt?: string
}

export interface TCaseParameterValues {
	tcaseId: string
	tcaseSeq: number
	tcaseVersion: number
	values: Record<string, string>
}

export interface TCase {
	id: string
	legacyId: string
	version: number
	type: string
	title: string
	seq: number
	folderId: number
	pos: number
	priority: string
	comment: string
	precondition?: TCasePrecondition
	files: TCaseFile[] | null
	links: ProjectLink[] | null
	authorId: number
	isDraft: boolean
	isLatestVersion: boolean
	isEmpty: boolean
	templateTCaseId?: string
	numFilledTCases?: number
	createdAt: string
	updatedAt: string

	// Fields included via `include` parameter or in get response
	customFields?: Record<string, { value: string; isDefault: boolean }>
	tags?: Tag[]
	steps?: TCaseStep[]
	requirements?: TCaseRequirement[]
	parameterValues?: TCaseParameterValues[]
	filledTCaseTitleSuffixParams?: string[]
	folder?: Folder
	path?: Folder[]
	project?: Project
}

export const tcaseTitleSchema = z
	.string()
	.min(1, 'title must not be empty')
	.refine(maxChars(511), 'title must be at most 511 characters')

export const CreateTCasesBatchRequestSchema = z.object({
	folderPath: z
		.array(z.string().min(1, 'folder names must not be empty'))
		.min(1, 'folderPath must have at least one element'),
	tcases: z
		.array(
			z.object({
				title: tcaseTitleSchema,
				tags: z
					.array(
						z
							.string()
							.min(1, 'tag must not be empty')
							.refine(maxChars(255), 'tag must be at most 255 characters')
					)
					.optional(),
			})
		)
		.min(1, 'Must contain at least one test case')
		.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} test cases`),
})

export type CreateTCasesRequest = z.infer<typeof CreateTCasesBatchRequestSchema>

export interface CreateTCasesResponse {
	tcases: { id: string; seq: number }[]
}

export const GetTCasesBySeqRequestSchema = z.object({
	...paginationParams,
	seqIds: z.array(z.string()).min(1, 'Must contain at least one test case marker'),
})

export type GetTCasesBySeqRequest = z.infer<typeof GetTCasesBySeqRequestSchema>

const idsSchema = z.array(z.number().int().positive()).optional()

// The filters test-cases list and count share.
const TCaseFiltersSchema = z.object({
	search: z.string().refine(maxChars(255), 'search must be at most 255 characters').optional(),
	types: z.array(tcaseTypeEnum).optional(),
	folders: idsSchema,
	recursive: z.boolean().optional(),
	tags: idsSchema,
	tagsFilterOp: filterOpEnum.optional(),
	priorities: z.array(priorityEnum).optional(),
	draft: z.boolean().optional(),
	tcaseIds: z.array(z.string()).optional(),
	templateTCaseIds: z.array(z.string()).optional(),
	requirementIds: z.array(z.string()).optional(),
	preconditionIds: idsSchema,
	stepIds: idsSchema,
	authorIds: idsSchema,
	createdAfter: z.string().optional(),
	createdBefore: z.string().optional(),
	/** Values by custom field system name. */
	customFields: z.record(z.string(), z.array(z.string())).optional(),
})

export const ListTCasesRequestSchema = TCaseFiltersSchema.extend({
	...paginationParams,
	include: z.array(z.string()).optional(),
})

export type ListTCasesRequest = z.infer<typeof ListTCasesRequestSchema>

export const CountTCasesRequestSchema = TCaseFiltersSchema

export type CountTCasesRequest = z.infer<typeof CountTCasesRequestSchema>

// `get` prints a shared step or precondition as {id, type: "shared", …}, which the API doesn't
// take. Dropping its keys would lose the step, or copy the precondition as standalone text.
const rejectSharedFromGet =
	(refKey: 'sharedStepId' | 'sharedPreconditionId') => (value: unknown, ctx: z.RefinementCtx) => {
		if (
			typeof value === 'object' &&
			value !== null &&
			'type' in value &&
			value.type === 'shared' &&
			!(refKey in value)
		) {
			const id = 'id' in value ? JSON.stringify(value.id) : '<id>'
			ctx.addIssue({ code: 'custom', message: `send a shared one as {"${refKey}": ${id}}` })
		}
	}

// Every field is passed on: the API uses the first one that is set, in this order.
const preconditionSchema = z
	.unknown()
	.superRefine(rejectSharedFromGet('sharedPreconditionId'))
	.pipe(
		z
			.object({
				sharedPreconditionId: z.number().int().positive().optional(),
				items: PreconditionItemsSchema.optional(),
				text: z.string().optional(),
			})
			.refine(
				(precondition) => Object.values(precondition).some((value) => value !== undefined),
				'precondition requires sharedPreconditionId, items or text'
			)
	)

const stepSchema = z
	.unknown()
	.superRefine(rejectSharedFromGet('sharedStepId'))
	.pipe(
		z.object({
			description: z.string().optional(),
			expected: z.string().optional(),
			sharedStepId: z.number().int().positive().optional(),
			// The API checks each item's shape; a step sent without data loses its test data.
			data: z.array(z.unknown()).max(20, 'data must have at most 20 items').optional(),
		})
	)

export const StepsArraySchema = z.array(stepSchema)

const tagTitleSchema = z
	.string()
	.min(1, 'tag must not be empty')
	.refine(maxChars(255), 'tag must be at most 255 characters')

const customFieldValueSchema = z.object({
	isDefault: z.boolean().optional(),
	value: z.string().optional(),
})

export const customFieldsSchema = z.record(z.string(), customFieldValueSchema)

export const parameterValueSchema = z.object({
	values: z.record(z.string(), z.string()),
})

export const parameterValueWithIdSchema = z.object({
	tcaseId: z.string().optional(),
	values: z.record(z.string(), z.string()),
})

const requirementRefSchema = z.object({
	text: z
		.string()
		.min(1, 'text must not be empty')
		.refine(maxChars(255), 'text must be at most 255 characters'),
	url: z.union([z.literal(''), httpUrlSchema]).optional(),
})

// As `files upload` returns them, with the file's name, MIME type and size added.
const fileSchema = z.object({
	id: z.string().min(1, 'id must not be empty'),
	fileName: z.string().min(1, 'fileName must not be empty'),
	mimeType: z.string().min(1, 'mimeType must not be empty'),
	size: z.number().int().nonnegative('size must be a non-negative integer'),
	url: z.string().optional(),
	stableUrl: z.string().optional(),
})

export const CreateTCaseRequestSchema = z
	.object({
		title: tcaseTitleSchema,
		type: z.enum(['standalone', 'template']),
		folderId: z.number().int().positive('folderId must be a positive integer'),
		priority: z.enum(['low', 'medium', 'high']),
		comment: z.string().optional(),
		tags: z.array(tagTitleSchema).optional(),
		isDraft: z.boolean().optional(),
		steps: z.array(stepSchema).optional(),
		precondition: preconditionSchema.optional(),
		pos: z.number().int().nonnegative().optional(),
		requirements: z.array(requirementRefSchema).optional(),
		links: z.array(linkSchema).nullable().optional(),
		files: z.array(fileSchema).nullable().optional(),
		customFields: customFieldsSchema.optional(),
		parameterValues: z.array(parameterValueSchema).optional(),
		filledTCaseTitleSuffixParams: z.array(z.string()).optional(),
	})
	.superRefine((data, ctx) => {
		if (data.type !== 'template' && data.parameterValues) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['parameterValues'],
				message: 'parameterValues is only allowed for "template" test cases',
			})
		}
		if (data.type !== 'template' && data.filledTCaseTitleSuffixParams) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['filledTCaseTitleSuffixParams'],
				message: 'filledTCaseTitleSuffixParams is only allowed for "template" test cases',
			})
		}
	})

export type CreateTCaseRequest = z.infer<typeof CreateTCaseRequestSchema>

export const UpdateTCaseRequestSchema = z.object({
	title: tcaseTitleSchema.optional(),
	priority: z.enum(['low', 'medium', 'high']).optional(),
	comment: z.string().optional(),
	tags: z.array(tagTitleSchema).optional(),
	isDraft: z.boolean().optional(),
	steps: z.array(stepSchema).optional(),
	precondition: preconditionSchema.optional(),
	requirements: z.array(requirementRefSchema).optional(),
	links: z.array(linkSchema).nullable().optional(),
	files: z.array(fileSchema).nullable().optional(),
	customFields: customFieldsSchema.optional(),
	parameterValues: z.array(parameterValueWithIdSchema).optional(),
	filledTCaseTitleSuffixParams: z.array(z.string()).optional(),
})

export type UpdateTCaseRequest = z.infer<typeof UpdateTCaseRequestSchema>

export interface TCaseRef {
	id: string
	seq: number
}

export interface TCasesResponse {
	tcases: TCaseRef[]
}

export interface TCaseResultLink {
	id: number
	resultId: number
	/** null if the integration was deleted */
	integrationId: string | null
	integration: { id: string; name: string; type: string; config: object } | null
	url: string
	text: string
	meta: { id: string } | null
}

export interface TCaseResult {
	id: number
	status: string
	comment: string
	tcaseId: string
	tcaseVersion: number
	authorId: number
	timeTaken: number | null
	isAutomated: boolean
	internal: boolean
	createdAt: string
	/** null unless requested with `include=author` */
	author: { id: number; name: string; email: string; avatar: string | null; role: string } | null
	/** null unless requested with `include=links`, and when the result has no links */
	links: TCaseResultLink[] | null
	/** Only with `include=run` */
	run?: { id: number; title: string }
}

// Test case references accept an ID, sequence number or legacy ID.
const tcaseRefsSchema = z
	.array(z.string().min(1, 'test case reference must not be empty'))
	.min(1, 'Must contain at least one test case')
	.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} test cases`)

export const DeleteTCasesRequestSchema = z.object({
	tcaseIds: tcaseRefsSchema,
})

export type DeleteTCasesRequest = z.infer<typeof DeleteTCasesRequestSchema>

export const CopyTCasesRequestSchema = z
	.object({
		tcaseIds: tcaseRefsSchema,
		targetFolderId: z.number().int().positive('targetFolderId must be a positive integer'),
		sourceProjectId: z.string().min(1, 'sourceProjectId must not be empty').optional(),
		move: z.boolean().optional(),
	})
	// The source defaults to the target project, which a move rejects
	.refine((req) => !req.move || req.sourceProjectId !== undefined, {
		message: 'move requires sourceProjectId, the project to move the test cases from',
		path: ['sourceProjectId'],
	})

export type CopyTCasesRequest = z.infer<typeof CopyTCasesRequestSchema>

export const MoveTCaseItemsSchema = z
	.array(
		z.object({
			id: z.string().min(1, 'id must not be empty'),
			pos: z.number().int('pos must be an integer'),
		})
	)
	.min(1, 'Must contain at least one item')
	.max(MAX_BULK_ITEMS, `Must contain at most ${MAX_BULK_ITEMS} items`)

export const MoveTCasesRequestSchema = z.object({
	newParentId: z.number().int().positive('newParentId must be a positive integer'),
	items: MoveTCaseItemsSchema,
})

export type MoveTCasesRequest = z.infer<typeof MoveTCasesRequestSchema>

export const UpdateTCasesPriorityRequestSchema = z.object({
	tcaseIds: tcaseRefsSchema,
	priority: priorityEnum,
})

export type UpdateTCasesPriorityRequest = z.infer<typeof UpdateTCasesPriorityRequestSchema>

// The API takes a request that changes nothing; the CLI refuses one, with --body too.
const hasChange = (req: { add?: unknown[]; remove?: unknown[] }) =>
	(req.add?.length ?? 0) + (req.remove?.length ?? 0) > 0

export const UpdateTCasesTagsRequestSchema = z
	.object({
		tcaseIds: tcaseRefsSchema,
		add: z.array(tagTitleSchema).optional(),
		remove: z.array(tagTitleSchema).optional(),
	})
	.refine(hasChange, { message: 'add or remove must list at least one tag', path: ['add'] })

export type UpdateTCasesTagsRequest = z.infer<typeof UpdateTCasesTagsRequestSchema>

export const RequirementRefsSchema = z.array(requirementRefSchema)

export const UpdateTCasesRequirementsRequestSchema = z
	.object({
		tcaseIds: tcaseRefsSchema,
		add: RequirementRefsSchema.optional(),
		remove: RequirementRefsSchema.optional(),
	})
	.refine(hasChange, {
		message: 'add or remove must list at least one requirement',
		path: ['add'],
	})

export type UpdateTCasesRequirementsRequest = z.infer<typeof UpdateTCasesRequirementsRequestSchema>

export const ListTCaseResultsRequestSchema = z.object({
	...paginationParams,
	include: z.array(z.string()).optional(),
	createdAfter: z.string().optional(),
	excludeStatus: z.array(resultStatusEnum).optional(),
	internal: z.boolean().optional(),
})

export type ListTCaseResultsRequest = z.infer<typeof ListTCaseResultsRequestSchema>

export const createTCaseApi = (fetcher: typeof fetch) => {
	fetcher = withJson(fetcher)
	return {
		getBySeq: async (projectCode: ResourceId, request: GetTCasesBySeqRequest) => {
			const validated = validateRequest(request, GetTCasesBySeqRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/seq/paginated`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<PaginatedResponse<TCase>>(r))
		},

		createBatch: async (projectCode: ResourceId, request: CreateTCasesRequest) => {
			const validated = validateRequest(request, CreateTCasesBatchRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/batch`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<CreateTCasesResponse>(r))
		},

		list: async (projectCode: ResourceId, params?: ListTCasesRequest) => {
			const validated = params ? validateRequest(params, ListTCasesRequestSchema) : {}
			return fetcher(
				appendSearchParams(
					`/api/public/v0/project/${projectCode}/tcase/paginated`,
					withCustomFieldParams(validated)
				)
			).then((r) => jsonResponse<PaginatedResponse<TCase>>(r))
		},

		get: (projectCode: ResourceId, id: ResourceId) =>
			fetcher(`/api/public/v0/project/${projectCode}/tcase/${encodeURIComponent(id)}`).then((r) =>
				jsonResponse<TCase>(r)
			),

		count: async (projectCode: ResourceId, params?: CountTCasesRequest) => {
			const validated = params ? validateRequest(params, CountTCasesRequestSchema) : {}
			return fetcher(
				appendSearchParams(
					`/api/public/v0/project/${projectCode}/tcase/count`,
					withCustomFieldParams(validated)
				)
			).then((r) => jsonResponse<{ count: number }>(r))
		},

		dailyStats: async (projectCode: ResourceId, params?: DailyStatsRequest) => {
			const validated = params ? validateRequest(params, DailyStatsRequestSchema) : {}
			return fetcher(
				appendSearchParams(`/api/public/v0/project/${projectCode}/tcase/daily-stats`, validated)
			).then((r) =>
				jsonResponse<{ data: { date: string; count: number; countDelta: number }[] }>(r)
			)
		},

		create: async (projectCode: ResourceId, req: CreateTCaseRequest) => {
			const validated = validateRequest(req, CreateTCaseRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<{ id: string; seq: number }>(r))
		},

		update: async (projectCode: ResourceId, id: ResourceId, req: UpdateTCaseRequest) => {
			const validated = validateRequest(req, UpdateTCaseRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/${encodeURIComponent(id)}`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<{ message: string }>(r))
		},

		delete: async (projectCode: ResourceId, req: DeleteTCasesRequest) => {
			const validated = validateRequest(req, DeleteTCasesRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/delete`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TrashEntry>(r))
		},

		copy: async (projectCode: ResourceId, req: CopyTCasesRequest) => {
			const validated = validateRequest(req, CopyTCasesRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/copy`, {
				method: 'POST',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TCasesResponse>(r))
		},

		move: async (projectCode: ResourceId, req: MoveTCasesRequest) => {
			const validated = validateRequest(req, MoveTCasesRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/location`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TCasesResponse>(r))
		},

		updatePriority: async (projectCode: ResourceId, req: UpdateTCasesPriorityRequest) => {
			const validated = validateRequest(req, UpdateTCasesPriorityRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/priority`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TCasesResponse>(r))
		},

		updateTags: async (projectCode: ResourceId, req: UpdateTCasesTagsRequest) => {
			const validated = validateRequest(req, UpdateTCasesTagsRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/tags`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TCasesResponse>(r))
		},

		updateRequirements: async (projectCode: ResourceId, req: UpdateTCasesRequirementsRequest) => {
			const validated = validateRequest(req, UpdateTCasesRequirementsRequestSchema)
			return fetcher(`/api/public/v0/project/${projectCode}/tcase/requirements`, {
				method: 'PATCH',
				body: JSON.stringify(validated),
			}).then((r) => jsonResponse<TCasesResponse>(r))
		},

		getVersion: (projectCode: ResourceId, id: ResourceId, version: number) =>
			fetcher(
				`/api/public/v0/project/${projectCode}/tcase/${encodeURIComponent(id)}/version/${version}`
			).then((r) => jsonResponse<TCase>(r)),

		rollback: (projectCode: ResourceId, id: ResourceId, version: number) =>
			fetcher(
				`/api/public/v0/project/${projectCode}/tcase/${encodeURIComponent(id)}/version/${version}/rollback`,
				{ method: 'POST' }
			).then((r) => jsonResponse<TCase>(r)),

		listResults: async (
			projectCode: ResourceId,
			id: ResourceId,
			params?: ListTCaseResultsRequest
		) => {
			const validated = params ? validateRequest(params, ListTCaseResultsRequestSchema) : {}
			return fetcher(
				appendSearchParams(
					`/api/public/v0/project/${projectCode}/tcase/${encodeURIComponent(id)}/result/paginated`,
					validated
				)
			).then((r) => jsonResponse<PaginatedResponse<TCaseResult>>(r))
		},
	}
}

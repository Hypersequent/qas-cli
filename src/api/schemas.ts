import { z, ZodError, ZodType } from 'zod'

export type ResourceId = string | number

export type ResultStatus =
	| 'open'
	| 'passed'
	| 'blocked'
	| 'failed'
	| 'skipped'
	| 'custom1'
	| 'custom2'
	| 'custom3'
	| 'custom4'

export interface PaginatedResponse<T> {
	data: T[]
	total: number
	offset: number
	limit: number
}

export interface MessageResponse {
	message: string
}

export class RequestValidationError extends Error {
	constructor(
		public readonly zodError: ZodError,
		public readonly rawValue: unknown
	) {
		super(zodError.message)
		this.name = 'RequestValidationError'
	}
}

export function validateRequest<T>(value: unknown, schema: ZodType<T>): T {
	try {
		return schema.parse(value)
	} catch (e) {
		if (e instanceof ZodError) {
			throw new RequestValidationError(e, value)
		}
		throw e
	}
}

/**
 * Checks a string's length as the API counts it, in characters, so an emoji counts once. Older
 * zod 4 releases count UTF-16 units in z.string().max().
 */
export const maxChars = (max: number) => (value: string) => [...value].length <= max

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/

export const dateOnlySchema = z
	.string()
	.regex(dateOnlyPattern, 'must be a UTC day as YYYY-MM-DD')
	.refine((value) => {
		// zod runs this after a failed regex too.
		if (!dateOnlyPattern.test(value)) return true
		// Date rolls 2026-02-30 over into March, so only a real day comes back unchanged.
		const date = new Date(`${value}T00:00:00Z`)
		return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
	}, 'must be a real day')

export const DailyStatsRequestSchema = z.object({
	startDate: dateOnlySchema.optional(),
	endDate: dateOnlySchema.optional(),
})

export type DailyStatsRequest = z.infer<typeof DailyStatsRequestSchema>

export const sortFieldParam = z.string().optional()
export const sortOrderParam = z.enum(['asc', 'desc']).optional()
export type SortOrder = z.infer<typeof sortOrderParam>
// The paginated endpoints skip at most 1,000,000 rows
export const MAX_OFFSET = 1_000_000
export const offsetParam = z
	.number()
	.int()
	.nonnegative()
	.max(MAX_OFFSET, `must be at most ${MAX_OFFSET}`)
	.optional()
// The paginated endpoints return at most 1,000 rows a page
export const MAX_PAGE_SIZE = 1000
// Bulk endpoints take at most 1,000 items a request
export const MAX_BULK_ITEMS = 1000
// Limit 0 is valid and returns only the total count (no rows)
export const limitParam = z
	.number()
	.int()
	.nonnegative()
	.max(MAX_PAGE_SIZE, `must be at most ${MAX_PAGE_SIZE}`)
	.optional()
export const paginationParams = {
	offset: offsetParam,
	limit: limitParam,
	sortField: sortFieldParam,
	sortOrder: sortOrderParam,
}
// The API takes http and https URLs only.
export const httpUrlSchema = z
	.url({ protocol: /^https?$/, error: 'must be an http or https URL' })
	.refine(maxChars(255), 'must be at most 255 characters')
export const linkSchema = z.object({
	text: z
		.string()
		.min(1, 'text must not be empty')
		.refine(maxChars(255), 'text must be at most 255 characters'),
	url: httpUrlSchema,
})
export const preconditionTextSchema = z.string().regex(/\S/, 'text must not be empty')
// The API checks each data item's shape; an item sent without data loses its test data.
// Items without content are rejected, as the API drops them: a misspelled key would lose the item.
export const PreconditionItemsSchema = z.array(
	z
		.object({
			text: z.string().optional(),
			data: z.array(z.unknown()).max(20, 'data must have at most 20 items').optional(),
		})
		.refine((item) => !!item.text?.trim() || !!item.data?.length, 'an item must have text or data')
)
export interface PreconditionItem {
	text: string
	data?: unknown[]
}
export const priorityEnum = z.enum(['low', 'medium', 'high'])
export const resultStatusEnum = z.enum([
	'passed',
	'failed',
	'blocked',
	'skipped',
	'open',
	'custom1',
	'custom2',
	'custom3',
	'custom4',
])
// How several values of one filter combine.
export const filterOpEnum = z.enum(['or', 'and', 'not'])
export const automationResultEnum = z.enum([
	'automated_passing',
	'automated_failing',
	'has_automated',
	'has_manual',
])
export const tcaseTypeEnum = z.enum(['standalone', 'template', 'filled'])
export const resourceIdSchema = z
	.string()
	.regex(/^[a-zA-Z0-9_-]+$/, 'must contain only alphanumeric characters, dashes, and underscores')

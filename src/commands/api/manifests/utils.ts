import { z } from 'zod'
import {
	dateOnlySchema,
	limitParam,
	offsetParam,
	sortFieldParam,
	sortOrderParam,
} from '../../../api/schemas'
import type { ApiPathParamSpec, ApiQueryOptionSpec } from '../types'

/**
 * Common help text shared across multiple manifest files.
 */
export const commonHelp = {
	'sort-field': 'Field to sort by.',
	'sort-order': 'Sort direction (asc or desc).',
	offset: 'Number of items to skip before returning results (defaults to 0).',
	limit:
		'Maximum number of items to return (0-1000, defaults to 100). Use 0 to return only the total count.',
} as const

/** The UTC day range of a daily stats command, both days included. */
export const dailyStatsOptions: ApiQueryOptionSpec[] = [
	{
		name: 'start-date',
		type: 'string',
		describe: 'First UTC day to return (YYYY-MM-DD).',
		schema: dateOnlySchema,
	},
	{
		name: 'end-date',
		type: 'string',
		describe: 'Last UTC day to return (YYYY-MM-DD).',
		schema: dateOnlySchema,
	},
]

export const customFieldFilterHelp =
	'Filter by a custom field with --cf-<system name> <value> (see custom-fields list); repeat it for several values.'

/**
 * Pagination and sorting options of a list command. `sortFields` are the fields its endpoint
 * sorts by.
 */
export const paginationOptions = (
	sortFields: readonly string[],
	sortFieldDescribe: string = commonHelp['sort-field']
): ApiQueryOptionSpec[] => [
	{ name: 'offset', type: 'number', describe: commonHelp.offset, schema: offsetParam },
	{ name: 'limit', type: 'number', describe: commonHelp.limit, schema: limitParam },
	{
		name: 'sort-field',
		type: 'string',
		describe: sortFieldDescribe,
		schema: sortFieldParam,
		helpChoices: sortFields,
	},
	{
		name: 'sort-order',
		type: 'string',
		describe: commonHelp['sort-order'],
		schema: sortOrderParam,
		choices: ['asc', 'desc'],
	},
]

/**
 * Reusable project-code path parameter with validation. The API also takes the project's ID,
 * whose underscore a code can't have.
 */
export const projectCodeParam: ApiPathParamSpec = {
	name: 'project-code',
	type: 'string',
	describe: 'Code or ID of the QA Sphere project.',
	schema: z
		.string()
		.regex(/^[a-zA-Z0-9_]+$/, 'must contain only latin letters, digits and underscores'),
}

/**
 * Positive-integer ID path parameter, e.g. a folder or tag ID.
 */
export const intIdParam = (name: string, describe: string): ApiPathParamSpec => ({
	name,
	type: 'number',
	describe,
	schema: z.number().int().positive('must be a positive integer'),
})

/**
 * Comma-separated lists are validated as text, then split by `splitList`/`splitIntList`
 * in `transformFields` or `transformQuery`.
 */
export const intListSchema = z
	.string()
	.regex(/^\s*[1-9]\d*\s*(,\s*[1-9]\d*\s*)*$/, 'must be comma-separated positive integers')

/** IDs of any format, such as HQIDs and sequence numbers. */
export const idListSchema = z
	.string()
	.regex(
		/^\s*[a-zA-Z0-9_-]+\s*(,\s*[a-zA-Z0-9_-]+\s*)*$/,
		'must be comma-separated IDs (letters, digits, dashes and underscores)'
	)

/** HQIDs: the 23-character IDs of most entities, such as trash entries. */
export const hqidListSchema = z
	.string()
	.regex(
		/^\s*[a-zA-Z0-9_-]{23}\s*(,\s*[a-zA-Z0-9_-]{23}\s*)*$/,
		'must be comma-separated IDs, each 23 letters, digits, dashes or underscores'
	)

/**
 * A test case reference in a path: its ID, sequence number or legacy ID. A legacy ID comes from
 * another tool, so it can hold any character, and the API layer encodes it. "/", "." and ".."
 * would still change the path.
 */
export const tcaseRefSchema = z
	.string()
	.refine((value) => value.trim() !== '', 'must not be empty')
	.refine(
		(value) => value !== '.' && value !== '..' && !value.includes('/'),
		'must not be ".", ".." or contain "/"; use the test case ID or sequence number instead'
	)

/**
 * Test case references: IDs, sequence numbers or legacy IDs. A legacy ID comes from another
 * tool, so any character is allowed in it.
 */
export const tcaseRefListSchema = z
	.string()
	.refine(
		(value) => value.split(',').every((item) => item.trim() !== ''),
		'must be comma-separated test case IDs, sequence numbers or legacy IDs, none of them empty'
	)

/** Requires --body, --body-file, or every one of the fields. */
export const requireFieldsOrBody =
	(...fields: string[]) =>
	(argv: Record<string, unknown>): true | string =>
		argv.body !== undefined ||
		argv['body-file'] !== undefined ||
		fields.every((f) => argv[f] !== undefined)
			? true
			: `Either --body, --body-file, or ${fields.map((f) => `--${f}`).join(' and ')} is required`

/** Requires --body, --body-file, or at least one of the fields, as update commands do. */
export const requireAnyFieldOrBody =
	(...fields: string[]) =>
	(argv: Record<string, unknown>): true | string =>
		argv.body !== undefined ||
		argv['body-file'] !== undefined ||
		fields.some((f) => argv[f] !== undefined)
			? true
			: `At least one field to update is required (--body, --body-file, ${fields.map((f) => `--${f}`).join(', ')})`

export const splitList = (value: unknown): unknown =>
	typeof value === 'string'
		? value
				.split(',')
				.map((item) => item.trim())
				.filter((item) => item !== '')
		: value

export const splitIntList = (value: unknown): unknown => {
	const items = splitList(value)
	return Array.isArray(items) ? items.map(Number) : items
}

/** Comma-separated values out of `allowed`, split as splitList splits them. */
export const choiceListSchema = (allowed: readonly string[]) =>
	z
		.string()
		.refine(
			(value) => (splitList(value) as string[]).every((item) => allowed.includes(item)),
			`must be comma-separated values of ${allowed.join(', ')}`
		)

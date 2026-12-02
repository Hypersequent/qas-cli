import type { ZodType } from 'zod'
import type { Api } from '../../api/index'

export type ApiValueType = 'string' | 'number' | 'boolean'

export interface ApiPathParamSpec {
	name: string
	describe: string
	type: ApiValueType
	schema?: ZodType
}

interface ApiOptionBase {
	name: string
	type: ApiValueType
	describe: string
	schema?: ZodType
	/** Allowed values, enforced by yargs: any other value is rejected before the request. */
	choices?: readonly string[]
	/**
	 * Allowed values, only listed in the help like `choices`. Not enforced, so the API decides
	 * what it accepts and newly supported values work without a CLI update.
	 */
	helpChoices?: readonly string[]
	yargsOption?: Record<string, unknown>
}

export interface ApiFieldSpec extends ApiOptionBase {
	/** If true, the string value is parsed as JSON before validation */
	jsonParse?: boolean
	/**
	 * The body property this flag sets, when `transformFields` gives it another name than the
	 * flag's own in camelCase. Lets an API validation error on that property name the flag.
	 */
	bodyKey?: string
}

export type ApiQueryOptionSpec = ApiOptionBase

export interface ExecuteParams {
	pathParams: Record<string, string | number>
	query: Record<string, unknown>
	body: unknown
}

export type ExecuteFn = (api: Api, params: ExecuteParams) => Promise<void>

interface ApiEndpointBase {
	id: string
	commandPath: string[]
	describe: string
	epilog?: string
	examples?: ReadonlyArray<{ readonly usage: string; readonly description: string }>
	pathParams: ApiPathParamSpec[]
	queryOptions?: ApiQueryOptionSpec[]
	transformQuery?: (query: Record<string, unknown>) => Record<string, unknown>
	/** Takes --cf-<system name> options, sent in the query as `customFields` by system name. */
	customFieldFilters?: boolean
	check?: (argv: Record<string, unknown>) => true | string
	execute: ExecuteFn
}

interface ApiEndpointNone extends ApiEndpointBase {
	bodyMode: 'none'
}

interface ApiEndpointJson extends ApiEndpointBase {
	bodyMode: 'json'
	fieldOptions?: ApiFieldSpec[]
	/** Transform field values into body properties. Defaults to kebabToCamelCase. */
	transformFields?: (fields: Record<string, unknown>) => Record<string, unknown>
}

interface ApiEndpointFile extends ApiEndpointBase {
	bodyMode: 'file'
	/** Maximum file size in bytes */
	maxSize?: number
}

export type ApiEndpointSpec = ApiEndpointNone | ApiEndpointJson | ApiEndpointFile

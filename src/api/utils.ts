import { MAX_PAGE_SIZE, type PaginatedResponse } from './schemas'

type FetchMiddleware = (fetcher: typeof fetch) => typeof fetch

// TODO: Each middleware adds a frame to the stack trace. V8 defaults to 10 frames (Error.stackTraceLimit).
// With too many middlewares, the call site gets truncated from the stack, making it hard to identify where the request originated.
// Currently at ~4 middlewares which fits within the limit.
export const withFetchMiddlewares = (
	fetcher: typeof fetch,
	...middlewares: FetchMiddleware[]
): typeof fetch => middlewares.reduce((f, mw) => mw(f), fetcher)

export const withBaseUrl =
	(baseUrl: string): FetchMiddleware =>
	(fetcher: typeof fetch): typeof fetch => {
		const normalized = baseUrl.replace(/\/+$/, '')
		return (input: URL | RequestInfo, init?: RequestInit | undefined) => {
			if (typeof input === 'string') {
				return fetcher(normalized + input, init)
			}
			return fetcher(input, init)
		}
	}

export const withJson: FetchMiddleware = (fetcher) => {
	const JSON_CONFIG: RequestInit = {
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
		},
	}

	return (input: URL | RequestInfo, init?: RequestInit | undefined) => {
		return fetcher(input, {
			...init,
			headers: {
				...JSON_CONFIG.headers,
				...init?.headers,
			},
		})
	}
}

export const withHeaders = (
	fetcher: typeof fetch,
	headers: Record<string, string>
): typeof fetch => {
	return (input: URL | RequestInfo, init?: RequestInit | undefined) => {
		return fetcher(input, {
			...init,
			headers: {
				...headers,
				...init?.headers,
			},
		})
	}
}

export const withUserAgent =
	(version: string): FetchMiddleware =>
	(fetcher) =>
		withHeaders(fetcher, { 'User-Agent': `qas-cli/${version}` })

export const withAuth =
	(token: string): FetchMiddleware =>
	(fetcher) =>
		withHeaders(fetcher, {
			Authorization: `Bearer ${token}`,
		})

export const withDevAuth: FetchMiddleware = (fetcher) => {
	const devAuth = process.env.QAS_DEV_AUTH
	if (!devAuth) return fetcher

	return (input: URL | RequestInfo, init?: RequestInit | undefined) => {
		const prev = (init?.headers as Record<string, string> | undefined) ?? {}
		const existing = prev['Cookie']
		const cookie = existing ? `${existing}; _devauth=${devAuth}` : `_devauth=${devAuth}`
		return fetcher(input, {
			...init,
			headers: {
				...prev,
				Cookie: cookie,
			},
		})
	}
}

export const jsonResponse = async <T>(response: Response): Promise<T> => {
	if (response.ok) {
		const text = await response.text()
		try {
			return JSON.parse(text) as T
		} catch {
			// Usually a QAS_URL with a path, which the web app answers with HTML
			throw new Error(
				`Expected JSON from ${response.url || 'the server'}, got ${response.headers.get('content-type') ?? 'something else'}. Check that QAS_URL is the address of your QA Sphere, without a path.`
			)
		}
	}
	// Proxies in front of the API can answer 502-504 without a JSON body
	const json: unknown = await response.json().catch(() => null)
	if (
		json !== null &&
		typeof json === 'object' &&
		'message' in json &&
		typeof json.message === 'string'
	) {
		throw new Error(json.message)
	}
	throw new Error(response.statusText)
}

const updateSearchParams = <T extends object>(searchParams: URLSearchParams, obj?: T) => {
	const isValidValue = (value: unknown) => {
		return value !== undefined && value !== null
	}

	if (!obj) return

	Object.entries(obj).forEach(([key, value]) => {
		if (isValidValue(value)) {
			if (Array.isArray(value)) {
				value.forEach((param) => {
					if (isValidValue(param)) {
						searchParams.append(key, String(param))
					}
				})
			} else if (value instanceof Date) {
				searchParams.set(key, value.toISOString())
			} else if (typeof value === 'object') {
				updateSearchParams(searchParams, value)
			} else {
				searchParams.set(key, String(value))
			}
		}
	})
}

interface HttpRetryOptions {
	maxRetries: number
	baseDelayMs: number
	backoffFactor: number
	jitterFraction: number
	retryableStatuses: Set<number>
}

export const DEFAULT_HTTP_RETRY_OPTIONS: HttpRetryOptions = {
	maxRetries: 5,
	baseDelayMs: 1000,
	backoffFactor: 2,
	jitterFraction: 0.25,
	retryableStatuses: new Set([429, 502, 503]),
}

// RFC 7231 §7.1.3 — `Retry-After` is either delta-seconds or an HTTP-date.
// Returns undefined when the header is absent or unparseable.
export const parseRetryAfterMs = (header: string | null): number | undefined => {
	if (header === null) return undefined
	const seconds = Number(header)
	if (!Number.isNaN(seconds)) return Math.max(0, seconds * 1000)
	const date = Date.parse(header)
	return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}

export const withHttpRetry = (
	fetcher: typeof fetch,
	options?: Partial<HttpRetryOptions>
): typeof fetch => {
	const opts = { ...DEFAULT_HTTP_RETRY_OPTIONS, ...options }

	return async (input: URL | RequestInfo, init?: RequestInit | undefined) => {
		let lastResponse: Response | undefined
		for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
			lastResponse = await fetcher(input, init)

			if (!opts.retryableStatuses.has(lastResponse.status)) {
				return lastResponse
			}

			if (attempt === opts.maxRetries) {
				break
			}

			const retryAfterMs = parseRetryAfterMs(lastResponse.headers.get('Retry-After'))
			const delayMs = retryAfterMs ?? opts.baseDelayMs * Math.pow(opts.backoffFactor, attempt)

			const jitter = delayMs * opts.jitterFraction * Math.random()
			await new Promise((resolve) => setTimeout(resolve, delayMs + jitter))
		}

		return lastResponse!
	}
}

// The API takes each custom field filter as a cf_<system name> parameter.
export const withCustomFieldParams = ({
	customFields,
	...params
}: {
	customFields?: Record<string, string[]>
}) => ({
	...params,
	...Object.fromEntries(
		Object.entries(customFields ?? {}).map(([name, values]) => [`cf_${name}`, values])
	),
})

export const appendSearchParams = <T extends object>(pathname: string, obj: T): string => {
	const searchParams = new URLSearchParams()
	updateSearchParams(searchParams, obj)

	if (searchParams.size > 0) {
		return `${pathname}?${searchParams.toString()}`
	}
	return pathname
}

type FetchPage<T> = (page: { offset: number; limit: number }) => Promise<PaginatedResponse<T>>

/**
 * Yields a paginated list page by page. The next offset is the number of rows read so far,
 * not a multiple of the requested limit, so a server that returns shorter pages loses nothing.
 */
export async function* iteratePages<T>(fetchPage: FetchPage<T>): AsyncGenerator<T[], void> {
	let offset = 0
	while (true) {
		const page = await fetchPage({ offset, limit: MAX_PAGE_SIZE })
		if (page.data.length === 0) {
			return
		}
		yield page.data
		offset += page.data.length
		if (offset >= page.total) {
			return
		}
	}
}

/** Reads every page of a paginated list into one array. */
export const fetchAllPages = async <T>(fetchPage: FetchPage<T>): Promise<T[]> => {
	const data: T[] = []
	for await (const page of iteratePages(fetchPage)) {
		data.push(...page)
	}
	return data
}

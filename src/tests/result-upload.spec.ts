import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	truncateSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, test, describe, afterEach, vi } from 'vitest'
import { run } from '../commands/main'
import { PaginatedResponse } from '../api/schemas'
import { CreateTCasesRequest, CreateTCasesResponse, TCase } from '../api/tcases'
import { Folder } from '../api/folders'
import { MAX_FILE_SIZE_BYTES } from '../api/file'
import { CreateResultsRequest } from '../api/results'
import { DEFAULT_FOLDER_TITLE } from '../utils/result-upload/ResultUploadCommandHandler'
import { setMaxResultsInRequest } from '../utils/result-upload/ResultUploader'
import { AttachmentTooLargeError, getAttachments } from '../utils/result-upload/utils'
import { runTestCases } from './fixtures/testcases'
import { countMockedApiCalls } from './utils'

const projectCode = 'TEST'
const runId = '1'
const qasHost = 'qas.eu1.qasphere.com'
const baseURL = `https://${qasHost}`
const runURL = `${baseURL}/project/${projectCode}/run/${runId}`

process.env['QAS_TOKEN'] = 'QAS_TOKEN'
process.env['QAS_URL'] = baseURL

let lastCreatedRunTitle = '' // Stores title in the request, for the last create run API call
let createRunTitleConflict = false // If true, the create run API returns a title conflict error
let createTCasesResponse: CreateTCasesResponse | null = null // Stores mock response for the create tcases API call
let createdTCaseTitles: string[] = [] // Titles sent in the create tcases API calls
// Mocks intentionally include only the fields the SUT touches, so the response
// types are loosened to Partial<> rather than the full API shape.
let overriddenGetPaginatedTCasesResponse: PaginatedResponse<Partial<TCase>> | null = null
let overriddenGetFoldersResponse: PaginatedResponse<Partial<Folder>> | null = null

const server = setupServer(
	http.get(`${baseURL}/api/public/v0/project/${projectCode}`, ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		return HttpResponse.json({ exists: true })
	}),
	http.get(`${baseURL}/api/public/v0/project/${projectCode}/folder/paginated`, ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		const searchParams = new URL(request.url).searchParams
		expect(searchParams.get('offset')).not.toBeNull()
		expect(searchParams.get('limit')).toEqual('1000')
		return HttpResponse.json(
			overriddenGetFoldersResponse || { data: [], total: 0, offset: 0, limit: 1000 }
		)
	}),
	http.get(`${baseURL}/api/public/v0/project/${projectCode}/tcase/paginated`, ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		const searchParams = new URL(request.url).searchParams
		expect(searchParams.get('offset')).not.toBeNull()
		expect(searchParams.get('limit')).toEqual('1000')
		return HttpResponse.json(
			overriddenGetPaginatedTCasesResponse || { data: [], total: 0, offset: 0, limit: 1000 }
		)
	}),
	http.post(
		`${baseURL}/api/public/v0/project/${projectCode}/tcase/seq/paginated`,
		async ({ request }) => {
			expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
			const body = (await request.json()) as { offset?: number; limit?: number }
			expect(body.offset).toBeTypeOf('number')
			expect(body.limit).toEqual(1000)
			return HttpResponse.json({
				data: runTestCases,
				total: runTestCases.length,
				offset: 0,
				limit: 1000,
			})
		}
	),
	http.post(`${baseURL}/api/public/v0/project/${projectCode}/tcase/batch`, async ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')

		if (!createTCasesResponse) {
			return HttpResponse.json(
				{
					message: 'No mock response set for create tcases API call',
				},
				{
					status: 500,
				}
			)
		}

		const body = (await request.json()) as CreateTCasesRequest
		createdTCaseTitles.push(...body.tcases.map((t) => t.title))
		if (body.tcases.length !== createTCasesResponse.tcases.length) {
			return HttpResponse.json(
				{
					message: `${body.tcases.length} test cases in request does not match ${createTCasesResponse.tcases.length} in the mock response`,
				},
				{
					status: 400,
				}
			)
		}
		return HttpResponse.json(createTCasesResponse)
	}),
	http.post(`${baseURL}/api/public/v0/project/${projectCode}/run`, async ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		const body = (await request.json()) as { title: string }
		lastCreatedRunTitle = body.title

		if (createRunTitleConflict) {
			return HttpResponse.json(
				{
					message: 'run title must be unique within the milestone, conflicting run ID: 1',
				},
				{
					status: 409,
				}
			)
		}

		return HttpResponse.json({
			id: parseInt(runId),
		})
	}),
	http.get(
		`${baseURL}/api/public/v0/project/${projectCode}/run/${runId}/tcase/paginated`,
		({ request }) => {
			expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
			const searchParams = new URL(request.url).searchParams
			expect(searchParams.get('offset')).toEqual('0')
			expect(searchParams.get('limit')).toEqual('1000')
			return HttpResponse.json({
				data: runTestCases,
				total: runTestCases.length,
				offset: 0,
				limit: 1000,
			})
		}
	),
	http.post(
		new RegExp(`${baseURL}/api/public/v0/project/${projectCode}/run/${runId}/result/batch`),
		({ request }) => {
			expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
			return HttpResponse.json({
				ids: [0],
			})
		}
	),
	http.post(`${baseURL}/api/public/v0/project/${projectCode}/run/${runId}/log`, ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		return HttpResponse.json({ id: 'log-1' })
	}),
	http.post(`${baseURL}/api/public/v0/file/batch`, async ({ request }) => {
		expect(request.headers.get('Authorization')).toEqual('Bearer QAS_TOKEN')
		expect(request.headers.get('Content-Type')).includes('multipart/form-data')

		const formData = await request.formData()
		const files = formData.getAll('files')
		return HttpResponse.json({
			files: files.map((_, i) => ({
				id: `TEST-${i}`,
				url: 'http://example.com',
			})),
		})
	})
)

beforeAll(() => {
	server.listen({ onUnhandledFrame: 'error' })
})
afterAll(() => {
	server.close()
})
afterEach(() => {
	server.resetHandlers()
	server.events.removeAllListeners()
	setMaxResultsInRequest(500)
})

const countFileUploadApiCalls = () =>
	countMockedApiCalls(server, (req) => new URL(req.url).pathname.endsWith('/file/batch'))
const countResultUploadApiCalls = () =>
	countMockedApiCalls(server, (req) => new URL(req.url).pathname.endsWith('/result/batch'))
const countCreateTCasesApiCalls = () =>
	countMockedApiCalls(server, (req) => new URL(req.url).pathname.endsWith('/tcase/batch'))
const countCreateRunApiCalls = () =>
	countMockedApiCalls(server, (req) =>
		new URL(req.url).pathname.endsWith(`/project/${projectCode}/run`)
	)
const countRunLogApiCalls = () =>
	countMockedApiCalls(server, (req) => new URL(req.url).pathname.endsWith(`/run/${runId}/log`))

const captureResultBatchRequests = () => {
	const requests: CreateResultsRequest[] = []
	server.events.on('request:start', async (e) => {
		if (!new URL(e.request.url).pathname.endsWith('/result/batch')) return
		requests.push((await e.request.clone().json()) as CreateResultsRequest)
	})
	return () => requests
}

const countIndividualFileUploads = () => {
	let count = 0
	server.events.on('request:start', async (e) => {
		if (!new URL(e.request.url).pathname.endsWith('/file/batch')) return
		const form = await e.request.clone().formData()
		count += form.getAll('files').length
	})
	return () => count
}

const getMappingFiles = () =>
	new Set(
		readdirSync('.').filter((f) => f.startsWith('qasphere-automapping-') && f.endsWith('.txt'))
	)

const readNewMappingLines = (existingMappingFiles?: Set<string>) => {
	const newFiles = [...getMappingFiles()].filter((f) => !existingMappingFiles?.has(f))
	expect(newFiles).toHaveLength(1)
	return readFileSync(newFiles[0], 'utf8').split('\n')
}

const cleanupGeneratedMappingFiles = (existingMappingFiles?: Set<string>) => {
	const currentFiles = getMappingFiles()
	currentFiles.forEach((f) => {
		if (!existingMappingFiles?.has(f)) {
			unlinkSync(f)
		}
	})
}

interface TestFileType {
	name: string
	command: 'junit-upload' | 'playwright-json-upload' | 'allure-upload'
	dataBasePath: string
	inputType: 'file' | 'directory'
	fileExtension?: string
}

const fixtureInputPath = (fileType: TestFileType, fixtureName: string) => {
	if (fileType.inputType === 'directory') {
		return `${fileType.dataBasePath}/${fixtureName}`
	}
	return `${fileType.dataBasePath}/${fixtureName}.${fileType.fileExtension}`
}

const fileTypes = [
	{
		name: 'JUnit XML',
		command: 'junit-upload',
		dataBasePath: './src/tests/fixtures/junit-xml',
		fileExtension: 'xml',
		inputType: 'file',
	},
	{
		name: 'Playwright JSON',
		command: 'playwright-json-upload',
		dataBasePath: './src/tests/fixtures/playwright-json',
		fileExtension: 'json',
		inputType: 'file',
	},
] as const satisfies readonly TestFileType[]

const fileTypesWithAllure: TestFileType[] = [
	...fileTypes,
	{
		name: 'Allure',
		command: 'allure-upload',
		dataBasePath: './src/tests/fixtures/allure',
		inputType: 'directory',
	},
]

describe('Hyphenless test case markers (pytest style)', () => {
	const junitBasePath = './src/tests/fixtures/junit-xml'

	describe('Uploading with --run-url', () => {
		test('Hyphenless markers in JUnit XML should be mapped to run test cases', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(`junit-upload -r ${runURL} ${junitBasePath}/hyphenless-matching-tcases.xml`)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})

	describe('Uploading with auto-detected project code', () => {
		test('Project code should be auto-detected from hyphenless markers', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(`junit-upload ${junitBasePath}/hyphenless-matching-tcases.xml`)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})

	describe('Uploading with --project-code', () => {
		test('Explicit project code with hyphenless markers should work', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(
				`junit-upload --project-code ${projectCode} ${junitBasePath}/hyphenless-matching-tcases.xml`
			)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})
})

describe('CamelCase test case markers (Go/Java style)', () => {
	const junitBasePath = './src/tests/fixtures/junit-xml'

	describe('Uploading with --run-url', () => {
		test('CamelCase markers in JUnit XML should be mapped to run test cases', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(`junit-upload -r ${runURL} ${junitBasePath}/camelcase-matching-tcases.xml`)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})

	describe('Uploading with auto-detected project code', () => {
		test('Project code should be auto-detected from CamelCase markers', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(`junit-upload ${junitBasePath}/camelcase-matching-tcases.xml`)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})

	describe('Uploading with --project-code', () => {
		test('Explicit project code with CamelCase markers should work', async () => {
			const numResultUploadCalls = countResultUploadApiCalls()
			await run(
				`junit-upload --project-code ${projectCode} ${junitBasePath}/camelcase-matching-tcases.xml`
			)
			expect(numResultUploadCalls()).toBe(1) // 5 results total
		})
	})
})

fileTypesWithAllure.forEach((fileType) => {
	describe(`Uploading ${fileType.name} files`, () => {
		describe('Argument parsing', () => {
			test('Passing correct Run URL pattern should result in success', async () => {
				const patterns = [
					`${fileType.command} --run-url ${runURL} ${fixtureInputPath(fileType, 'matching-tcases')}`,
					`${fileType.command} -r ${runURL}/ ${fixtureInputPath(fileType, 'matching-tcases')}`,
					`${fileType.command} -r ${runURL}/tcase/1 ${fixtureInputPath(fileType, 'matching-tcases')}`,
				]

				for (const pattern of patterns) {
					const numFileUploadCalls = countFileUploadApiCalls()
					const numResultUploadCalls = countResultUploadApiCalls()
					await run(pattern)
					expect(numFileUploadCalls()).toBe(0)
					expect(numResultUploadCalls()).toBe(1) // 5 results total
				}
			})

			test('Passing correct Run URL pattern without https, should result in success', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				setMaxResultsInRequest(1)
				await run(
					`${fileType.command} -r ${qasHost}/project/${projectCode}/run/${runId} ${fixtureInputPath(fileType, 'matching-tcases')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(5) // 5 results total
			})

			test('Passing incorrect Run URL pattern should result in failure', async () => {
				const patterns = [
					`${fileType.command} -r ${qasHost}/projects/${projectCode}/runs/${runId} ${fixtureInputPath(fileType, 'matching-tcases')}`,
					`${fileType.command} -r ${runURL}abc/tcase/1 ${fixtureInputPath(fileType, 'matching-tcases')}`,
				]

				for (const pattern of patterns) {
					const numFileUploadCalls = countFileUploadApiCalls()
					const numResultUploadCalls = countResultUploadApiCalls()
					let isError = false

					try {
						await run(pattern)
					} catch {
						isError = true
					}
					expect(isError).toBeTruthy()
					expect(numFileUploadCalls()).toBe(0)
					expect(numResultUploadCalls()).toBe(0)
				}
			})
		})

		describe('Uploading test results with run URL', () => {
			test('Test cases on reports with all matching test cases on QAS should be successful', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				setMaxResultsInRequest(2)
				await run(
					`${fileType.command} -r ${runURL} ${fixtureInputPath(fileType, 'matching-tcases')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(3) // 5 results total
			})

			test('Upload success message should report results and unique test cases', async () => {
				const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
				await run(
					`${fileType.command} -r ${runURL} ${fixtureInputPath(fileType, 'matching-tcases')}`
				)
				expect(logSpy).toHaveBeenCalledWith(
					expect.stringContaining('Uploaded 5 results to 5 test cases')
				)
				logSpy.mockRestore()
			})

			test('Test cases on reports with a missing test case on QAS should throw an error', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				await expect(
					run(`${fileType.command} -r ${runURL} ${fixtureInputPath(fileType, 'missing-tcases')}`)
				).rejects.toThrowError()
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(0)
			})

			test('Test cases on reports with a missing test case on QAS should be successful when forced', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				setMaxResultsInRequest(3)
				await run(
					`${fileType.command} -r ${runURL} --force ${fixtureInputPath(fileType, 'missing-tcases')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(2) // 4 results total
			})

			test('Test cases on reports with missing test cases should be successful with --ignore-unmatched', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				await run(
					`${fileType.command} -r ${runURL} --ignore-unmatched ${fixtureInputPath(fileType, 'missing-tcases')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(1) // 4 results total
			})

			test('Test cases from multiple reports should be processed successfully', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				setMaxResultsInRequest(2)
				await run(
					`${fileType.command} -r ${runURL} --force ${fixtureInputPath(fileType, 'missing-tcases')} ${fixtureInputPath(fileType, 'missing-tcases')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(4) // 8 results total
			})

			test('Test suite with empty tcases should not result in error and be skipped', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				await run(
					`${fileType.command} -r ${runURL} --force ${fixtureInputPath(fileType, 'empty-tsuite')}`
				)
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(1) // 1 result total
			})
		})

		describe('Uploading with attachments', () => {
			test('Attachments should be uploaded and deduplicated', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				const totalFilesUploaded = countIndividualFileUploads()
				setMaxResultsInRequest(3)
				await run(
					`${fileType.command} -r ${runURL} --attachments ${fixtureInputPath(fileType, 'matching-tcases')}`
				)
				// matching-tcases fixtures have 4 tests with the same attachment + 1 unique
				// Should upload 2 unique files, not 5
				expect(numFileUploadCalls()).toBe(1)
				expect(totalFilesUploaded()).toBe(2)
				expect(numResultUploadCalls()).toBe(2) // 5 results total
			})
			test('Missing attachments should throw an error', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				await expect(
					run(
						`${fileType.command} -r ${runURL} --attachments ${fixtureInputPath(fileType, 'missing-attachments')}`
					)
				).rejects.toThrow()
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(0)
			})
			test('Missing attachments should be successful when forced', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()
				const totalFilesUploaded = countIndividualFileUploads()
				setMaxResultsInRequest(1)
				await run(
					`${fileType.command} -r ${runURL} --attachments --force ${fixtureInputPath(fileType, 'missing-attachments')}`
				)
				// missing-attachments fixtures have 3 tests with the same attachment + 1 unique + 1 missing
				// Should upload 2 unique valid files, not 4
				expect(numFileUploadCalls()).toBe(1)
				expect(totalFilesUploaded()).toBe(2)
				expect(numResultUploadCalls()).toBe(5) // 5 results total
			})
		})

		describe('Run name template processing', () => {
			afterEach(() => {
				lastCreatedRunTitle = ''
				createRunTitleConflict = false
			})

			test('Should create new run with name template using environment variables', async () => {
				// Set up test environment variable
				const oldEnv = process.env.TEST_BUILD_NUMBER
				process.env.TEST_BUILD_NUMBER = '456'

				try {
					// This should create a new run since no --run-url is specified
					await run(
						`${fileType.command} --run-name "CI Build {env:TEST_BUILD_NUMBER}" ${fixtureInputPath(fileType, 'matching-tcases')}`
					)

					expect(lastCreatedRunTitle).toBe('CI Build 456')
				} finally {
					// Restore original environment
					if (oldEnv !== undefined) {
						process.env.TEST_BUILD_NUMBER = oldEnv
					} else {
						delete process.env.TEST_BUILD_NUMBER
					}
				}
			})

			test('Should create new run with name template using date placeholders', async () => {
				const now = new Date()
				const expectedYear = now.getFullYear().toString()
				const expectedMonth = String(now.getMonth() + 1).padStart(2, '0')
				const expectedDay = String(now.getDate()).padStart(2, '0')

				await run(
					`${fileType.command} --run-name "Test Run {YYYY}-{MM}-{DD}" ${fixtureInputPath(fileType, 'matching-tcases')}`
				)

				expect(lastCreatedRunTitle).toBe(`Test Run ${expectedYear}-${expectedMonth}-${expectedDay}`)
			})

			test('Should create new run with name template using mixed placeholders', async () => {
				const oldEnv = process.env.TEST_PROJECT
				process.env.TEST_PROJECT = 'MyProject'

				try {
					await run(
						`${fileType.command} --run-name "{env:TEST_PROJECT} - {YYYY}/{MM}" ${fixtureInputPath(fileType, 'matching-tcases')}`
					)

					const now = new Date()
					const expectedYear = now.getFullYear().toString()
					const expectedMonth = String(now.getMonth() + 1).padStart(2, '0')

					expect(lastCreatedRunTitle).toBe(`MyProject - ${expectedYear}/${expectedMonth}`)
				} finally {
					if (oldEnv !== undefined) {
						process.env.TEST_PROJECT = oldEnv
					} else {
						delete process.env.TEST_PROJECT
					}
				}
			})

			test('Should reuse existing run when run title is already used', async () => {
				const numFileUploadCalls = countFileUploadApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()

				createRunTitleConflict = true
				await run(
					`${fileType.command} --run-name "duplicate run title" ${fixtureInputPath(fileType, 'matching-tcases')}`
				)

				expect(lastCreatedRunTitle).toBe('duplicate run title')
				expect(numFileUploadCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(1) // 5 results total
			})

			test('Should use default name template when --run-name is not specified', async () => {
				await run(`${fileType.command} ${fixtureInputPath(fileType, 'matching-tcases')}`)

				// Should use default format: "Automated test run - {MMM} {DD}, {YYYY}, {hh}:{mm}:{ss} {AMPM}"
				expect(lastCreatedRunTitle).toContain('Automated test run - ')
				expect(lastCreatedRunTitle).toMatch(
					/Automated test run - \w{3} \d{2}, \d{4}, \d{1,2}:\d{2}:\d{2} (AM|PM)/
				)
			})
		})

		describe('Uploading test results with test case creation', () => {
			let existingMappingFiles: Set<string> | undefined = undefined

			beforeEach(() => {
				existingMappingFiles = getMappingFiles()
			})

			afterEach(() => {
				cleanupGeneratedMappingFiles(existingMappingFiles)
				existingMappingFiles = undefined
				createTCasesResponse = null
				createdTCaseTitles = []
				overriddenGetPaginatedTCasesResponse = null
				overriddenGetFoldersResponse = null
			})

			test('Should create new test cases for results without valid markers', async () => {
				const numCreateTCasesCalls = countCreateTCasesApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()

				setMaxResultsInRequest(1)
				createTCasesResponse = {
					tcases: [
						{ id: '6', seq: 6 },
						{ id: '7', seq: 7 },
					],
				}

				await run(
					`${fileType.command} --project-code ${projectCode} --create-tcases ${fixtureInputPath(fileType, 'without-markers')}`
				)
				expect(numCreateTCasesCalls()).toBe(1)
				expect(numResultUploadCalls()).toBe(3) // 3 results total
				expect(createdTCaseTitles).toHaveLength(2)
				expect(readNewMappingLines(existingMappingFiles)).toEqual([
					`TEST-006: ${createdTCaseTitles[0]}`,
					`TEST-007: ${createdTCaseTitles[1]}`,
				])
			})

			test('Should not create new test case if one with same title already exists', async () => {
				const numCreateTCasesCalls = countCreateTCasesApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()

				setMaxResultsInRequest(1)
				overriddenGetFoldersResponse = {
					data: [{ id: 1, title: DEFAULT_FOLDER_TITLE, parentId: 0, pos: 0 }],
					total: 1,
					offset: 0,
					limit: 50,
				}
				overriddenGetPaginatedTCasesResponse = {
					data: [
						{
							id: '6',
							seq: 6,
							title: 'The cart is still filled after refreshing the page',
							version: 1,
							folderId: 1,
						},
					],
					total: 1,
					offset: 0,
					limit: 50,
				}
				createTCasesResponse = {
					tcases: [{ id: '7', seq: 7 }],
				}

				await run(
					`${fileType.command} --project-code ${projectCode} --create-tcases ${fixtureInputPath(fileType, 'without-markers')}`
				)
				expect(numCreateTCasesCalls()).toBe(1)
				expect(numResultUploadCalls()).toBe(3) // 3 results total
				expect(createdTCaseTitles).toHaveLength(1)
				expect(readNewMappingLines(existingMappingFiles)).toEqual([
					`TEST-007: ${createdTCaseTitles[0]}`,
				])
			})

			test('Should not create new test cases if all results have valid markers', async () => {
				const numCreateTCasesCalls = countCreateTCasesApiCalls()
				const numResultUploadCalls = countResultUploadApiCalls()

				setMaxResultsInRequest(1)
				await run(
					`${fileType.command} --project-code ${projectCode} --create-tcases ${fixtureInputPath(fileType, 'matching-tcases')}`
				)
				expect(numCreateTCasesCalls()).toBe(0)
				expect(numResultUploadCalls()).toBe(5) // 5 results total
			})
		})
	})
})

describe('Test case creation that cannot complete', () => {
	let existingMappingFiles: Set<string> | undefined = undefined
	let reportDir = ''

	// A JUnit report with one passing test for each name
	const writeReport = (names: string[]) => {
		const attrs = `tests="${names.length}" failures="0" skipped="0" errors="0" time="1"`
		const testcases = names
			.map((name) => `<testcase name="${name}" classname="generated" time="1"></testcase>`)
			.join('\n')
		const file = join(reportDir, 'report.xml')
		writeFileSync(
			file,
			`<testsuites name="" ${attrs}><testsuite name="generated" ${attrs}>${testcases}</testsuite></testsuites>`
		)
		return file
	}

	const captureErrorOutput = () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
		return () => spy.mock.calls.map((c) => c.join(' ')).join('\n')
	}

	beforeEach(() => {
		existingMappingFiles = getMappingFiles()
		reportDir = mkdtempSync(join(tmpdir(), 'qas-upload-test-'))
	})

	afterEach(() => {
		cleanupGeneratedMappingFiles(existingMappingFiles)
		rmSync(reportDir, { recursive: true })
		createTCasesResponse = null
		createdTCaseTitles = []
		vi.restoreAllMocks()
	})

	test('Should write the mapping file of the batches created before a failed one', async () => {
		let numBatches = 0
		server.use(
			http.post(
				`${baseURL}/api/public/v0/project/${projectCode}/tcase/batch`,
				async ({ request }) => {
					if (++numBatches > 1) {
						return HttpResponse.json({ message: 'Could not create' }, { status: 400 })
					}
					const body = (await request.json()) as CreateTCasesRequest
					return HttpResponse.json({
						tcases: body.tcases.map((_, i) => ({ id: `new-${i}`, seq: 100 + i })),
					})
				}
			)
		)
		const numCreateRunCalls = countCreateRunApiCalls()
		// One more than a batch holds
		const names = Array.from({ length: 1001 }, (_, i) => `Generated case ${i + 1}`)

		await expect(
			run(`junit-upload --project-code ${projectCode} --create-tcases ${writeReport(names)}`)
		).rejects.toThrowError('Could not create')

		expect(numBatches).toBe(2)
		expect(numCreateRunCalls()).toBe(0)
		const mappingLines = readNewMappingLines(existingMappingFiles)
		expect(mappingLines).toHaveLength(1000)
		expect(mappingLines[0]).toBe('TEST-100: Generated case 1')
		expect(mappingLines[999]).toBe('TEST-1099: Generated case 1000')
	})

	test('Should not write a mapping file when the first batch fails', async () => {
		server.use(
			http.post(`${baseURL}/api/public/v0/project/${projectCode}/tcase/batch`, () =>
				HttpResponse.json({ message: 'Could not create' }, { status: 400 })
			)
		)
		const numCreateRunCalls = countCreateRunApiCalls()

		await expect(
			run(`junit-upload --project-code ${projectCode} --create-tcases ${writeReport(['New case'])}`)
		).rejects.toThrowError('Could not create')

		expect(numCreateRunCalls()).toBe(0)
		expect(getMappingFiles()).toEqual(existingMappingFiles)
	})

	const longName = `Long name ${'x'.repeat(600)}`

	test('Should name a result whose name is too long for a test case title', async () => {
		const numCreateTCasesCalls = countCreateTCasesApiCalls()
		const errorOutput = captureErrorOutput()

		await expect(
			run(
				`junit-upload --project-code ${projectCode} --create-tcases ${writeReport([longName, 'Short name'])}`
			)
		).rejects.toThrowError()

		expect(numCreateTCasesCalls()).toBe(0)
		expect(errorOutput()).toContain(
			`Cannot create a test case for "${longName.slice(0, 80)}…" in ${join(reportDir, 'report.xml')}: title must be at most 511 characters (the name has 610)`
		)
		expect(errorOutput()).toContain('use --force to skip it')
	})

	test('Should skip a result whose name is too long with --force', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		const errorOutput = captureErrorOutput()
		createTCasesResponse = { tcases: [{ id: '6', seq: 6 }] }

		await run(
			`junit-upload --project-code ${projectCode} --create-tcases --force ${writeReport([longName, 'Short name'])}`
		)

		expect(createdTCaseTitles).toEqual(['Short name'])
		expect(numResultUploadCalls()).toBe(1)
		expect(errorOutput()).toContain('title must be at most 511 characters')
		expect(errorOutput()).toContain('Skipping its result')
		// Reported once, not again as a result that matches no test case
		expect(errorOutput()).not.toContain('does not match any test cases')
	})
})

describe('Allure invalid result file handling', () => {
	test('Should fail when directory contains malformed files without --force', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		await expect(
			run(`allure-upload -r ${runURL} ./src/tests/fixtures/allure/invalid-results`)
		).rejects.toThrowError()
		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should skip invalid files and continue when --force is set', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`allure-upload -r ${runURL} --force ./src/tests/fixtures/allure/invalid-results`)
		expect(numResultUploadCalls()).toBe(1) // 1 valid result total
	})
})

describe('Multi-annotation Playwright upload', () => {
	test('Should deduplicate file uploads when fan-out entries share the same attachment', async () => {
		const totalFilesUploaded = countIndividualFileUploads()

		await run(
			`playwright-json-upload -r ${runURL} --attachments ./src/tests/fixtures/playwright-json/multi-annotation-with-attachments.json`
		)

		// The fixture has 1 test with 3 annotations (2x 10427 deduped, 1x 10428 = 2 fan-out results)
		// and 1 test with no annotations. All 3 results reference the same attachment file.
		// Only 1 unique file should be uploaded, not 3.
		expect(totalFilesUploaded()).toBe(1)
	})

	test('Upload message should distinguish results from unique test cases', async () => {
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

		await run(
			`playwright-json-upload -r ${runURL} ./src/tests/fixtures/playwright-json/multi-annotation-with-attachments.json`
		)

		// Fixture: 2 fan-out results (10427 deduped, 10428) + 1 regular (TEST-006)
		// = 3 results mapping to 3 unique test cases
		expect(logSpy).toHaveBeenCalledWith(
			expect.stringContaining('Uploaded 3 results to 3 test cases')
		)
		logSpy.mockRestore()
	})
})

describe('Marker-based result mapping', () => {
	test('Should map Playwright results using the spec marker, not markers from describe titles', async () => {
		const getRequests = captureResultBatchRequests()

		await run(
			`playwright-json-upload -r ${runURL} ./src/tests/fixtures/playwright-json/describe-marker-collision.json`
		)

		const uploadedTcaseIds = getRequests()
			.flatMap((request) => request.items)
			.map((item) => item.tcaseId)
		expect(uploadedTcaseIds).toEqual(['1CBd7QsjQ_qDrjofzXkMLqE'])
	})

	test('Should leave Playwright results unmatched when only describe titles contain markers', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()

		await expect(
			run(
				`playwright-json-upload -r ${runURL} ./src/tests/fixtures/playwright-json/describe-marker-unmatched.json`
			)
		).rejects.toThrowError()

		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should fail when multiple results map to the same run test case', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		await expect(
			run(
				`junit-upload -r ${runURL} ./src/tests/fixtures/junit-xml/matching-tcases.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml`
			)
		).rejects.toThrowError()
		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should fail duplicate target mappings before creating a new run', async () => {
		const numCreateRunCalls = countCreateRunApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()

		await expect(
			run(
				`junit-upload --project-code ${projectCode} ./src/tests/fixtures/junit-xml/matching-tcases.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml`
			)
		).rejects.toThrowError()

		expect(numCreateRunCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should fail duplicate target mappings before creating new test cases', async () => {
		const numCreateTCasesCalls = countCreateTCasesApiCalls()
		const numCreateRunCalls = countCreateRunApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		createTCasesResponse = {
			tcases: [
				{ id: '6', seq: 6 },
				{ id: '7', seq: 7 },
			],
		}

		try {
			await expect(
				run(
					`junit-upload --project-code ${projectCode} --create-tcases ./src/tests/fixtures/junit-xml/without-markers.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml`
				)
			).rejects.toThrowError()
		} finally {
			createTCasesResponse = null
		}

		expect(numCreateTCasesCalls()).toBe(0)
		expect(numCreateRunCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should allow duplicate target mappings with --force', async () => {
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
		const numResultUploadCalls = countResultUploadApiCalls()
		setMaxResultsInRequest(10)

		await run(
			`junit-upload -r ${runURL} --force ./src/tests/fixtures/junit-xml/matching-tcases.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml`
		)

		expect(numResultUploadCalls()).toBe(1)
		expect(logSpy).toHaveBeenCalledWith(
			expect.stringContaining('Uploaded 10 results to 5 test cases')
		)
		logSpy.mockRestore()
	})

	test('Should create a new run for forced duplicate mappings without failing after creation', async () => {
		const numCreateRunCalls = countCreateRunApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		setMaxResultsInRequest(10)

		await run(
			`junit-upload --project-code ${projectCode} --force ./src/tests/fixtures/junit-xml/matching-tcases.xml ./src/tests/fixtures/junit-xml/matching-tcases.xml`
		)

		expect(numCreateRunCalls()).toBe(1)
		expect(numResultUploadCalls()).toBe(1)
	})
})

describe('Run-level log upload', () => {
	const junitBasePath = './src/tests/fixtures/junit-xml'
	const allureBasePath = './src/tests/fixtures/allure'

	test('Should upload run-level log when suite-level errors exist (JUnit)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`junit-upload -r ${runURL} --force ${junitBasePath}/suite-level-errors.xml`)
		expect(numRunLogCalls()).toBe(1)
		expect(numResultUploadCalls()).toBe(1)
	})

	test('Should not upload run-level log when no suite-level errors exist (JUnit)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`junit-upload -r ${runURL} ${junitBasePath}/matching-tcases.xml`)
		expect(numRunLogCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(1)
	})

	test('Should upload run-level log when global errors exist (Playwright)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(
			`playwright-json-upload -r ${runURL} --force ./src/tests/fixtures/playwright-json/global-errors.json`
		)
		expect(numRunLogCalls()).toBe(1)
		expect(numResultUploadCalls()).toBe(1)
	})

	test('Should not upload run-level log when no global errors exist (Playwright)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(
			`playwright-json-upload -r ${runURL} ./src/tests/fixtures/playwright-json/matching-tcases.json`
		)
		expect(numRunLogCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(1)
	})

	test('Should upload run-level log when container failures exist (Allure)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`allure-upload -r ${runURL} --force ${allureBasePath}/container-failures`)
		expect(numRunLogCalls()).toBe(1)
		expect(numResultUploadCalls()).toBe(1)
	})

	test('Should not upload run-level log when no container failures exist (Allure)', async () => {
		const numRunLogCalls = countRunLogApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`allure-upload -r ${runURL} ${allureBasePath}/matching-tcases`)
		expect(numRunLogCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(1)
	})
})

describe('Trailing slash in QAS_URL (regression for --run-url equality)', () => {
	beforeEach(() => {
		process.env['QAS_URL'] = `${baseURL}/`
	})

	afterEach(() => {
		process.env['QAS_URL'] = baseURL
	})

	test('JUnit upload with --run-url succeeds when QAS_URL has trailing slash', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		await run(`junit-upload -r ${runURL} ./src/tests/fixtures/junit-xml/matching-tcases.xml`)
		expect(numResultUploadCalls()).toBe(1)
	})
})

describe('--run-url host mismatch', () => {
	test('rejects --run-url whose host differs from authenticated tenant', async () => {
		const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
			throw new Error('process.exit')
		}) as never)
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

		const otherHostRunUrl = `https://other-tenant.qasphere.com/project/${projectCode}/run/${runId}`

		try {
			await expect(
				run(`junit-upload -r ${otherHostRunUrl} ./src/tests/fixtures/junit-xml/matching-tcases.xml`)
			).rejects.toThrow('process.exit')

			expect(errSpy).toHaveBeenCalledWith(
				expect.stringContaining('does not match the authenticated tenant')
			)
			expect(errSpy).toHaveBeenCalledWith(
				expect.stringContaining('https://other-tenant.qasphere.com')
			)
			expect(errSpy).toHaveBeenCalledWith(expect.stringContaining(baseURL))
			expect(exit).toHaveBeenCalledWith(1)
		} finally {
			exit.mockRestore()
			errSpy.mockRestore()
		}
	})
})

describe('Attachments over the size limit', () => {
	let reportDir: string
	let reportPath: string

	// Sets the size in the file's metadata, without writing that much data
	const writeFileOfSize = (name: string, size: number) => {
		const filePath = join(reportDir, name)
		writeFileSync(filePath, '')
		truncateSync(filePath, size)
	}

	const captureErrorOutput = () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
		return () => spy.mock.calls.map((c) => c.join(' ')).join('\n')
	}

	beforeEach(() => {
		reportDir = mkdtempSync(join(tmpdir(), 'qas-upload-test-'))
		reportPath = join(reportDir, 'report.xml')
		writeFileSync(
			reportPath,
			`<testsuites name="" tests="2" failures="0" skipped="0" errors="0" time="2">
  <testsuite name="ui.cart.spec.ts" tests="2" failures="0" skipped="0" errors="0" time="2">
    <testcase name="Test cart TEST-002" classname="ui.cart.spec.ts" time="1">
      <system-out>
<![CDATA[
[[ATTACHMENT|./small.txt]]
]]>
</system-out>
    </testcase>
    <testcase name="Test checkout TEST-003" classname="ui.cart.spec.ts" time="1">
      <system-out>
<![CDATA[
[[ATTACHMENT|./large.bin]]
]]>
</system-out>
    </testcase>
  </testsuite>
</testsuites>`
		)
		writeFileSync(join(reportDir, 'small.txt'), 'log')
		writeFileOfSize('large.bin', MAX_FILE_SIZE_BYTES + 1)
	})

	afterEach(() => {
		rmSync(reportDir, { recursive: true })
		vi.restoreAllMocks()
	})

	test('Should fail before anything is uploaded', async () => {
		const numFileUploadCalls = countFileUploadApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()
		const getErrorOutput = captureErrorOutput()

		await expect(run(`junit-upload -r ${runURL} --attachments ${reportPath}`)).rejects.toThrow()

		const errorOutput = getErrorOutput()
		expect(errorOutput).toContain('Attachment too large: "./large.bin"')
		expect(errorOutput).toContain('exceeds the maximum allowed size of 50 MiB')
		expect(errorOutput).not.toContain('small.txt')
		expect(numFileUploadCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(0)
	})

	test('Should skip the file and upload the rest when forced', async () => {
		const numResultUploadCalls = countResultUploadApiCalls()
		const totalFilesUploaded = countIndividualFileUploads()
		const getErrorOutput = captureErrorOutput()

		await run(`junit-upload -r ${runURL} --attachments --force ${reportPath}`)

		const errorOutput = getErrorOutput()
		expect(errorOutput).toContain('Attachment too large: "./large.bin"')
		expect(errorOutput).toContain('exceeds the maximum allowed size of 50 MiB')
		expect(totalFilesUploaded()).toBe(1) // small.txt
		expect(numResultUploadCalls()).toBe(1) // 2 results total
	})

	test('Should not check the size when attachments are not uploaded', async () => {
		const numFileUploadCalls = countFileUploadApiCalls()
		const numResultUploadCalls = countResultUploadApiCalls()

		await run(`junit-upload -r ${runURL} ${reportPath}`)

		expect(numFileUploadCalls()).toBe(0)
		expect(numResultUploadCalls()).toBe(1) // 2 results total
	})

	test('Should read a file of exactly the limit and not one over it', async () => {
		writeFileOfSize('exact.bin', MAX_FILE_SIZE_BYTES)

		const [exact, large] = await getAttachments(['./exact.bin', './large.bin'], reportDir)

		expect(exact.error).toBeNull()
		expect(exact.buffer?.byteLength).toBe(MAX_FILE_SIZE_BYTES)
		expect(large.error).toBeInstanceOf(AttachmentTooLargeError)
		expect(large.buffer).toBeNull()
	})
})

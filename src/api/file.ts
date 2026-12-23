import { jsonResponse } from './utils'

// What the upload endpoints return for a file: every field of a test case's `files` item.
export interface RemoteFile {
	id: string
	fileName: string
	mimeType: string
	size: number
	stableUrl: string
	url: string
}

// The API takes files of at most 50 MiB
export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024

const MIB = 1024 * 1024

export const fileTooLargeMessage = (size: number, maxSize = MAX_FILE_SIZE_BYTES) =>
	`File size (${(size / MIB).toFixed(1)} MiB) exceeds the maximum allowed size of ${(maxSize / MIB).toFixed(0)} MiB`

export const createFileApi = (fetcher: typeof fetch) => {
	const upload = async (files: Array<{ blob: Blob; filename: string }>) => {
		const form = new FormData()
		for (const { blob, filename } of files) {
			form.append('files', blob, filename)
		}

		const res = await fetcher('/api/public/v0/file/batch', {
			method: 'POST',
			body: form,
		})

		const { files: uploaded } = await jsonResponse<{ files: RemoteFile[] }>(res)
		return uploaded
	}

	return {
		upload,
		uploadFile: async (file: Blob, filename: string) => {
			const [uploaded] = await upload([{ blob: file, filename }])
			return uploaded
		},
		uploadFiles: upload,
	}
}

import { readFile, stat } from 'fs/promises'
import path, { basename, resolve } from 'path'
import { MAX_FILE_SIZE_BYTES, fileTooLargeMessage } from '../../api/file'
import { Attachment } from './types'

export class AttachmentTooLargeError extends Error {
	constructor(filePath: string, size: number) {
		super(`Attachment too large: "${filePath}". ${fileTooLargeMessage(size)}`)
		this.name = 'AttachmentTooLargeError'
	}
}

const getFile = async (filePath: string, basePath?: string): Promise<Buffer> => {
	const fullPath = basePath ? path.join(basePath, filePath) : filePath
	// The size comes from the file's metadata, so a file over the limit is never read
	const { size } = await stat(fullPath)
	if (size > MAX_FILE_SIZE_BYTES) {
		throw new AttachmentTooLargeError(filePath, size)
	}
	try {
		return readFile(fullPath)
	} catch (e) {
		if (
			e &&
			typeof e === 'object' &&
			'code' in e &&
			typeof e.code === 'string' &&
			e.code === 'ENOENT'
		) {
			throw new Error(`Attachment not found: "${filePath}"`, { cause: e })
		}
		throw e
	}
}

export const getAttachments = async (
	filePaths: string[],
	basePath?: string
): Promise<Attachment[]> => {
	return Promise.allSettled(filePaths.map((p) => getFile(p, basePath))).then((results) => {
		return results.map((p, i) => ({
			filename: basename(filePaths[i]),
			filePath: resolve(basePath ?? '.', filePaths[i]),
			buffer: p.status === 'fulfilled' ? p.value : null,
			error: p.status === 'fulfilled' ? null : p.reason,
		}))
	})
}

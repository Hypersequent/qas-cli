import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		globalSetup: './src/tests/global-setup.ts',
		tags: [{ name: 'live', timeout: 60_000 }, { name: 'mocked' }],
	},
})

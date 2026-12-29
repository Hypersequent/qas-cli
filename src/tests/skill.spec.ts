import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { run } from '../commands/main'
import { refreshAgentSkill, shouldRefreshSkill } from '../commands/skill'
import { parseSkillVersion, readSkillVersion } from '../utils/skill'
import { CLI_VERSION, PACKAGE_ROOT } from '../utils/version'

const mockState = vi.hoisted(() => ({ testHomeDir: '', testTmpDir: '' }))

// A failing rename is otherwise hard to cause the same way on every OS
vi.mock('node:fs', async () => {
	const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
	return { ...actual, renameSync: vi.fn(actual.renameSync) }
})

vi.mock('node:os', async () => {
	const actual = await vi.importActual<typeof import('node:os')>('node:os')
	return {
		...actual,
		homedir: () => mockState.testHomeDir,
		tmpdir: () => mockState.testTmpDir || actual.tmpdir(),
	}
})

const home = (...parts: string[]) => join(mockState.testHomeDir, ...parts)
const sharedDir = () => home('.agents', 'skills', 'qas-cli')
const claudeDir = () => home('.claude', 'skills', 'qas-cli')
const continueDir = () => home('.continue', 'skills', 'qas-cli')

function writeSkill(dir: string, version: string) {
	mkdirSync(dir, { recursive: true })
	writeFileSync(
		join(dir, 'SKILL.md'),
		`---\nname: qas-cli\nmetadata:\n  version: '${version}'\n---\n`
	)
}

const isLinkToShared = (dir: string) =>
	lstatSync(dir).isSymbolicLink() && realpathSync(dir) === realpathSync(sharedDir())

/** Makes an agent's skills directory itself a link to ~/.agents/skills */
function linkSkillsDirToShared(...configDir: string[]): string {
	mkdirSync(home('.agents', 'skills'), { recursive: true })
	mkdirSync(home(...configDir), { recursive: true })
	symlinkSync(home('.agents', 'skills'), home(...configDir, 'skills'))
	return home(...configDir, 'skills', 'qas-cli')
}

let log: ReturnType<typeof vi.spyOn>
let err: ReturnType<typeof vi.spyOn>
const output = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.flat().join('\n')

let testDir: string

beforeEach(() => {
	mockState.testTmpDir = ''
	testDir = join(tmpdir(), `qas-cli-skill-${Date.now()}-${Math.random().toString(36).slice(2)}`)
	mockState.testHomeDir = join(testDir, 'home')
	mockState.testTmpDir = join(testDir, 'tmp')
	mkdirSync(mockState.testHomeDir, { recursive: true })
	mkdirSync(mockState.testTmpDir)
	vi.stubEnv('CLAUDE_CONFIG_DIR', '')
	vi.stubEnv('CODEX_HOME', '')
	vi.stubEnv('XDG_CONFIG_HOME', '')
	vi.stubEnv('VIBE_HOME', '')
	vi.stubEnv('QWEN_HOME', '')
	vi.stubEnv('APPDATA', '')
	vi.stubEnv('FLATPAK_XDG_CONFIG_HOME', '')
	log = vi.spyOn(console, 'log').mockImplementation(() => {})
	err = vi.spyOn(console, 'error').mockImplementation(() => {})
	vi.spyOn(process, 'exit').mockImplementation((() => {
		throw new Error('process.exit')
	}) as never)
})

afterEach(() => {
	rmSync(testDir, { recursive: true, force: true })
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
})

describe('agent skill', () => {
	test('bundled skill version matches the package version', () => {
		const skill = readFileSync(join(PACKAGE_ROOT!, 'skills', 'qas-cli', 'SKILL.md'), 'utf-8')
		const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT!, 'package.json'), 'utf-8'))
		expect(parseSkillVersion(skill)).toBe(pkg.version)
	})

	test('install writes the shared copy and links detected agents to it', async () => {
		mkdirSync(home('.claude'))
		mkdirSync(home('.codex'))
		mkdirSync(home('.gemini', 'antigravity-ide'), { recursive: true })
		writeSkill(continueDir(), '0.1.0')
		const trae = linkSkillsDirToShared('.trae')
		const windsurfLegacy = linkSkillsDirToShared('.codeium', 'windsurf')
		// Left by earlier installs, before these agents read ~/.agents/skills
		const oldSkillsDirs = [
			['.cursor'],
			['.gemini', 'antigravity-cli'],
			['.cline'],
			['.kilocode'],
			['.openhands'],
			['.config', 'crush'],
			['.vibe'],
			['.rovodev'],
			['.config', 'devin'],
			['.kiro'],
			['.roo'],
			['.config', 'goose'],
			['.junie'],
			['.qwen'],
			['.augment'],
		].map((configDir) => home(...configDir, 'skills'))
		for (const dir of oldSkillsDirs) {
			mkdirSync(dir, { recursive: true })
			symlinkSync(sharedDir(), join(dir, 'qas-cli'))
		}
		mkdirSync(home('.config', 'amp'), { recursive: true })
		const ampLegacy = home('.config', 'agents', 'skills', 'qas-cli')
		writeSkill(ampLegacy, '0.1.0')
		const geminiLegacy = home('.gemini', 'skills', 'qas-cli')
		mkdirSync(geminiLegacy, { recursive: true })
		writeFileSync(join(geminiLegacy, 'SKILL.md'), '---\nname: other\n---\n')
		// Copilot's old directory shared with Claude Code, which install creates before reaching Copilot
		mkdirSync(home('.copilot'))
		symlinkSync(home('.claude', 'skills'), home('.copilot', 'skills'))

		await run(['skill', 'install'])

		expect(readSkillVersion(sharedDir())).toBe(CLI_VERSION)
		// Also survives the cleanup of Copilot's old directory, which leads to it
		expect(isLinkToShared(claudeDir())).toBe(true)
		// An older copy is replaced by a link
		expect(isLinkToShared(continueDir())).toBe(true)
		expect(isLinkToShared(home('.gemini', 'config', 'skills', 'qas-cli'))).toBe(true)
		// These agents read ~/.agents/skills, so a link of their own would load the skill twice
		for (const dir of oldSkillsDirs) {
			expect(readdirSync(dir), dir).toEqual([])
		}
		// Amp would load the old copy before the shared one
		expect(existsSync(ampLegacy)).toBe(false)
		expect(readFileSync(join(geminiLegacy, 'SKILL.md'), 'utf-8')).toContain('name: other')
		// The shared copy survives, reached through the agents' own links
		expect(readSkillVersion(trae)).toBe(CLI_VERSION)
		expect(readSkillVersion(windsurfLegacy)).toBe(CLI_VERSION)
		expect(output(log)).toContain('Trae: ~/.trae/skills/qas-cli -> ~/.agents/skills/qas-cli')
		expect(output(log)).toContain('Windsurf: ~/.agents/skills/qas-cli\n')
		expect(output(log)).toContain('Claude Code')
		expect(output(log)).toContain(
			'Codex, Cursor, Gemini CLI, Antigravity CLI, GitHub Copilot, OpenCode, Windsurf, Amp, Cline, Zed, Warp, Droid, Kilo Code, OpenHands, Crush, Mistral Vibe, Rovo Dev, Devin for Terminal, Kiro CLI, Roo Code, Goose, Junie, Qwen Code, Augment and other agents that read ~/.agents/skills load it from there too.'
		)
	})

	test("install keeps the user's own files at an agent's path", async () => {
		// A folder of the user's own
		mkdirSync(claudeDir(), { recursive: true })
		writeFileSync(join(claudeDir(), 'notes.md'), 'mine')
		// A link of the user's to another skill using the name
		mkdirSync(home('other-skill'))
		writeFileSync(home('other-skill', 'SKILL.md'), '---\nname: other\n---\n')
		const antigravity = home('.gemini', 'config', 'skills', 'qas-cli')
		mkdirSync(home('.gemini', 'config', 'skills'), { recursive: true })
		symlinkSync(home('other-skill'), antigravity)
		// A file of the user's at the skill's path
		mkdirSync(home('.continue', 'skills'), { recursive: true })
		writeFileSync(continueDir(), 'mine')
		// An older copy with files of the user's next to it
		const trae = home('.trae', 'skills', 'qas-cli')
		writeSkill(trae, '0.1.0')
		writeFileSync(join(trae, 'notes.md'), 'mine')
		// The same in the old directory of an agent that now reads ~/.agents/skills
		const junieLegacy = home('.junie', 'skills', 'qas-cli')
		writeSkill(junieLegacy, '0.1.0')
		writeFileSync(join(junieLegacy, 'notes.md'), 'mine')

		await run(['skill', 'install'])

		expect(readSkillVersion(sharedDir())).toBe(CLI_VERSION)
		expect(readdirSync(claudeDir())).toEqual(['notes.md'])
		expect(readFileSync(join(claudeDir(), 'notes.md'), 'utf-8')).toBe('mine')
		expect(output(log)).toContain(
			'Claude Code: skipped, ~/.claude/skills/qas-cli holds files that are not part of the skill'
		)
		expect(realpathSync(antigravity)).toBe(realpathSync(home('other-skill')))
		expect(output(log)).toContain('Antigravity: skipped')
		expect(readFileSync(continueDir(), 'utf-8')).toBe('mine')
		expect(output(log)).toContain('Continue: skipped')
		// Updated in place rather than replaced by a link
		expect(lstatSync(trae).isSymbolicLink()).toBe(false)
		expect(readSkillVersion(trae)).toBe(CLI_VERSION)
		expect(readFileSync(join(trae, 'notes.md'), 'utf-8')).toBe('mine')
		expect(output(log)).toContain('Trae: ~/.trae/skills/qas-cli\n')
		expect(readdirSync(junieLegacy)).toEqual(['notes.md'])
	})

	test('install --agent targets agents that are not detected', async () => {
		await run(['skill', 'install', '--agent', 'trae'])

		expect(isLinkToShared(home('.trae', 'skills', 'qas-cli'))).toBe(true)
		expect(existsSync(home('.claude'))).toBe(false)

		// A bare --agent would otherwise install for every detected agent
		await expect(async () => run(['skill', 'install', '--agent'])).rejects.toThrow('process.exit')
		expect(output(err)).toContain('Not enough arguments following: agent')
	})

	test('install without a detected agent writes only the shared copy, which status lists', async () => {
		await run(['skill', 'install'])

		expect(readSkillVersion(sharedDir())).toBe(CLI_VERSION)
		expect(existsSync(home('.claude'))).toBe(false)
		expect(output(log)).toContain('No supported coding agents found.')
		expect(output(log)).toContain('https://qasphere.com/docs/cli/agent-skill/#other-agents')

		log.mockClear()
		await run(['skill', 'status'])

		const shared = output(log)
			.split('\n')
			.find((line) => line.includes('Shared copy'))
		expect(shared).toContain(`v${CLI_VERSION}`)
		expect(shared).toContain('~/.agents/skills/qas-cli')
		expect(output(log)).not.toContain('No supported coding agents found.')
	})

	test('status reports the installed version for each agent', async () => {
		mkdirSync(home('.claude'))
		await run(['skill', 'install'])
		writeSkill(continueDir(), '0.1.0')
		mkdirSync(home('.trae'))
		// Detected through another of its config directories
		mkdirSync(home('.kilocode'))
		mkdirSync(home('.rovo'))
		vi.stubEnv('QWEN_HOME', '~/qwen-home')
		mkdirSync(home('qwen-home'))
		log.mockClear()

		await run(['skill', 'status'])

		const lines = output(log).split('\n')
		expect(lines.find((line) => line.includes('Claude Code'))).toContain(`v${CLI_VERSION}`)
		expect(lines.find((line) => line.includes('Continue'))).toContain('v0.1.0 (outdated)')
		expect(lines.find((line) => line.includes('Trae'))).toContain('not installed')
		for (const name of ['Kilo Code', 'Rovo Dev', 'Qwen Code']) {
			expect(lines.find((line) => line.includes(name))).toMatch(
				new RegExp(`v${CLI_VERSION.replaceAll('.', '\\.')}\\s+~/\\.agents/skills/qas-cli`)
			)
		}
		expect(output(log)).not.toContain('Codex')
	})

	test('refresh updates older copies and leaves links elsewhere alone', () => {
		writeSkill(sharedDir(), '0.1.0')
		writeSkill(continueDir(), '0.1.0')
		const checkout = home('checkout', 'skills', 'qas-cli')
		writeSkill(checkout, '0.1.0')
		mkdirSync(home('.claude', 'skills'), { recursive: true })
		symlinkSync(checkout, claudeDir())
		const trae = linkSkillsDirToShared('.trae')
		// An old copy from an earlier `npx skills add -g`, which Droid may still load
		const droidLegacy = home('.factory', 'skills', 'qas-cli')
		writeSkill(droidLegacy, '0.1.0')

		refreshAgentSkill()

		expect(readSkillVersion(sharedDir())).toBe(CLI_VERSION)
		expect(readSkillVersion(continueDir())).toBe(CLI_VERSION)
		expect(readSkillVersion(droidLegacy)).toBe(CLI_VERSION)
		expect(readSkillVersion(trae)).toBe(CLI_VERSION)
		expect(readSkillVersion(checkout)).toBe('0.1.0')
		expect(output(err)).toContain(`Updated the QA Sphere agent skill to v${CLI_VERSION}`)

		err.mockClear()
		refreshAgentSkill()
		expect(err).not.toHaveBeenCalled()
	})

	test('refresh does not rewrite a copy matching a bundled skill that lags the package version', async () => {
		vi.resetModules()
		vi.doMock('../utils/version', async (importOriginal) => ({
			...(await importOriginal<typeof import('../utils/version')>()),
			CLI_VERSION: '99.0.0',
		}))
		try {
			const skill = await import('../commands/skill')
			writeSkill(sharedDir(), '0.1.0')

			skill.refreshAgentSkill()
			expect(output(err)).toContain('Updated the QA Sphere agent skill to v99.0.0')

			err.mockClear()
			skill.refreshAgentSkill()
			expect(err).not.toHaveBeenCalled()
		} finally {
			vi.doUnmock('../utils/version')
			vi.resetModules()
		}
	})

	test('refresh runs before every command but skill commands and tab completion', () => {
		expect(shouldRefreshSkill(['api', 'runs', 'list'])).toBe(true)
		expect(shouldRefreshSkill(['--verbose', 'junit-upload', 'results.xml'])).toBe(true)
		expect(shouldRefreshSkill(['skill', 'status'])).toBe(false)
		expect(shouldRefreshSkill(['--verbose', 'skill', 'uninstall'])).toBe(false)
		expect(shouldRefreshSkill(['--get-yargs-completions', 'qasphere', 'api'])).toBe(false)
	})

	test('refresh does nothing when the skill is not installed', () => {
		mkdirSync(home('.claude'))

		refreshAgentSkill()

		expect(existsSync(home('.agents'))).toBe(false)
		expect(existsSync(claudeDir())).toBe(false)
		expect(err).not.toHaveBeenCalled()
	})

	test('a failed refresh still updates other copies and warns at most once a day', () => {
		writeSkill(sharedDir(), '0.1.0')
		writeSkill(claudeDir(), '0.1.0')
		writeSkill(continueDir(), '0.1.0')
		// Fails the write for every user and OS, unlike a read-only directory
		mkdirSync(join(sharedDir(), `SKILL.md.${process.pid}.tmp`))
		// Fails the rename of Claude Code's copy, as Windows does while another process has SKILL.md open
		vi.mocked(renameSync).mockImplementationOnce(() => {
			throw new Error('EBUSY: resource busy or locked')
		})
		// A link planted at the marker path must not be followed
		const uid = process.getuid?.() ?? 0
		const markerPath = join(mockState.testTmpDir, `qasphere-skill-warning-${uid}-${CLI_VERSION}`)
		writeFileSync(home('victim'), 'keep')
		symlinkSync(home('victim'), markerPath)

		refreshAgentSkill()
		expect(readSkillVersion(continueDir())).toBe(CLI_VERSION)
		expect(readSkillVersion(claudeDir())).toBe('0.1.0')
		expect(readdirSync(claudeDir())).toEqual(['SKILL.md'])
		expect(output(err)).toContain(`Updated the QA Sphere agent skill to v${CLI_VERSION}`)
		expect(output(err)).toContain(
			'Could not update the QA Sphere agent skill: ~/.agents/skills/qas-cli:'
		)
		expect(output(err)).toContain('~/.claude/skills/qas-cli: EBUSY: resource busy or locked')
		expect(readFileSync(home('victim'), 'utf-8')).toBe('keep')
		expect(lstatSync(markerPath).isFile()).toBe(true)

		// The rename now works, while the shared copy still fails without a second warning
		err.mockClear()
		refreshAgentSkill()
		expect(readSkillVersion(claudeDir())).toBe(CLI_VERSION)
		expect(output(err)).not.toContain('Could not update')

		err.mockClear()
		refreshAgentSkill()
		expect(err).not.toHaveBeenCalled()

		const [marker] = readdirSync(mockState.testTmpDir)
		const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000)
		utimesSync(join(mockState.testTmpDir, marker), dayAgo, dayAgo)
		refreshAgentSkill()
		expect(output(err)).toContain('Could not update the QA Sphere agent skill')

		// An unusable temp directory still lets the command run, warning every time
		mockState.testTmpDir = home('victim')
		err.mockClear()
		expect(() => refreshAgentSkill()).not.toThrow()
		expect(output(err)).toContain('Could not update the QA Sphere agent skill')
	})

	test('uninstall removes the shared copy and every agent link or copy, and nothing else', async () => {
		mkdirSync(home('.claude'))
		mkdirSync(home('.codex'))
		linkSkillsDirToShared('.codeium', 'windsurf')
		mkdirSync(home('.gemini', 'antigravity-cli'), { recursive: true })
		await run(['skill', 'install'])
		expect(existsSync(home('.trae'))).toBe(false)
		// Antigravity CLI alone must not count as Antigravity, which would get a link here
		expect(existsSync(home('.gemini', 'config'))).toBe(false)
		await run(['skill', 'install', '--agent', 'trae'])
		writeSkill(continueDir(), '0.1.0')
		writeFileSync(join(continueDir(), 'SKILL.md.12345.tmp'), '')
		const roo = home('.roo', 'skills', 'qas-cli')
		mkdirSync(roo, { recursive: true })
		writeFileSync(join(roo, 'SKILL.md'), '---\nname: another-skill\n---\n')
		const junie = home('.junie', 'skills', 'qas-cli')
		writeSkill(junie, '0.1.0')
		mkdirSync(join(junie, 'docs'))
		// A link of the user's to another skill using the name
		mkdirSync(home('other-skill'))
		writeFileSync(home('other-skill', 'SKILL.md'), '---\nname: other\n---\n')
		mkdirSync(home('.augment', 'skills'), { recursive: true })
		symlinkSync(home('other-skill'), home('.augment', 'skills', 'qas-cli'))
		// Left by earlier `npx skills add -g` installs
		mkdirSync(home('.codex', 'skills'))
		symlinkSync(sharedDir(), home('.codex', 'skills', 'qas-cli'))
		const ampLegacy = home('.config', 'agents', 'skills', 'qas-cli')
		writeSkill(ampLegacy, '0.1.0')
		// CLI v0.11.0 installed to ~/.qwen even with QWEN_HOME set
		vi.stubEnv('QWEN_HOME', '~/qwen-home')
		writeSkill(home('.qwen', 'skills', 'qas-cli'), '0.1.0')
		writeSkill(home('qwen-home', 'skills', 'qas-cli'), '0.1.0')
		writeFileSync(join(sharedDir(), 'notes.md'), 'mine')

		await run(['skill', 'uninstall'])

		// The links to the shared copy go before its SKILL.md does
		expect(readdirSync(sharedDir())).toEqual(['notes.md'])
		expect(output(log)).toContain(
			'Removed the skill from ~/.agents/skills/qas-cli; kept the other files there'
		)
		expect(lstatSync(claudeDir(), { throwIfNoEntry: false })).toBeUndefined()
		expect(
			lstatSync(home('.codex', 'skills', 'qas-cli'), { throwIfNoEntry: false })
		).toBeUndefined()
		expect(existsSync(ampLegacy)).toBe(false)
		expect(existsSync(home('.qwen'))).toBe(false)
		expect(existsSync(home('qwen-home'))).toBe(false)
		expect(existsSync(continueDir())).toBe(false)
		// Install created these, and leaving them would keep Trae detected
		expect(existsSync(home('.trae'))).toBe(false)
		expect(existsSync(join(roo, 'SKILL.md'))).toBe(true)
		expect(realpathSync(home('.augment', 'skills', 'qas-cli'))).toBe(
			realpathSync(home('other-skill'))
		)
		expect(output(log)).not.toContain('~/.roo')
		expect(readdirSync(junie)).toEqual(['docs'])
		expect(output(log)).toContain(
			'Removed the skill from ~/.junie/skills/qas-cli; kept the other files there'
		)
		// The user's link and the directory it points to stay
		expect(lstatSync(home('.codeium', 'windsurf', 'skills')).isSymbolicLink()).toBe(true)
		expect(existsSync(home('.agents', 'skills'))).toBe(true)

		// Neither Roo Code's nor Junie's folder holds the skill any more
		log.mockClear()
		await run(['skill', 'uninstall'])
		expect(output(log)).toContain('not installed')
	})
})

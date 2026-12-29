import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { gt, lt, valid } from 'semver'
import { CLI_VERSION, PACKAGE_ROOT } from './version'

export const SKILL_NAME = 'qas-cli'
const SKILL_FILE = 'SKILL.md'

export interface Agent {
	id: string
	name: string
	/** Any of these existing means the agent is installed */
	configDirs: string[]
	/** User-level directory the agent loads skills from */
	skillsDir: string
	/** Where earlier versions of `npx skills add -g` installed for the agent */
	legacySkillsDirs?: string[]
}

export interface InstallResult {
	agent: Agent
	dir: string
	/** Set when `dir` is a symlink to the shared copy */
	linkedTo?: string
	/** Set when `dir` is not an install of the skill and was left alone */
	kept?: boolean
}

export interface Installation {
	/** The shared copy's version, newer than the CLI when installSkill kept it */
	version: string
	results: InstallResult[]
}

export interface UninstallResult {
	removed: string[]
	/** Directories the skill was removed from, kept for the user's other files in them */
	partial: string[]
}

export interface RefreshResult {
	updated: string[]
	failed: { dir: string; error: unknown }[]
}

export interface SkillStatus {
	agent: Agent
	dir: string
	detected: boolean
	version: string | null
}

const sharedSkillsDir = (): string => join(homedir(), '.agents', 'skills')

const xdgConfigHome = (): string =>
	process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config')

// Qwen Code resolves QWEN_HOME against the working directory and expands only a leading ~
function qwenConfigHome(): string {
	const dir = process.env.QWEN_HOME
	return dir ? resolve(dir.replace(/^~(?=$|[/\\])/, () => homedir())) : join(homedir(), '.qwen')
}

// Mirrors the global installs and detection of vercel-labs/skills (src/agents/definitions.ts), so
// installs made here and with `npx skills add -g` share one layout and replace each other cleanly.
// Agents that read ~/.agents/skills (upstream's readsCanonicalGlobally) get no directory of their
// own, because a link there would load the skill twice.
export function getAgents(): Agent[] {
	const home = homedir()
	const configHome = xdgConfigHome()
	const claudeHome = process.env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude')
	const codexHome = process.env.CODEX_HOME?.trim() || join(home, '.codex')
	const vibeHome = process.env.VIBE_HOME?.trim() || join(home, '.vibe')
	const qwenHome = qwenConfigHome()
	const appData = process.env.APPDATA?.trim()
	const flatpakConfigHome = process.env.FLATPAK_XDG_CONFIG_HOME?.trim()
	const shared = sharedSkillsDir()
	const agent = (
		id: string,
		name: string,
		configDir: string,
		skillsDir = join(configDir, 'skills')
	): Agent => ({ id, name, configDirs: [configDir], skillsDir })
	// Reads ~/.agents/skills, but may still load an old copy from the directory earlier installs used
	const sharedAgent = (
		id: string,
		name: string,
		configDir: string,
		legacySkillsDir = join(configDir, 'skills')
	): Agent => ({ ...agent(id, name, configDir, shared), legacySkillsDirs: [legacySkillsDir] })

	return [
		agent('claude-code', 'Claude Code', claudeHome),
		{ ...sharedAgent('codex', 'Codex', codexHome), configDirs: [codexHome, '/etc/codex'] },
		sharedAgent('cursor', 'Cursor', join(home, '.cursor')),
		sharedAgent('gemini-cli', 'Gemini CLI', join(home, '.gemini')),
		{
			...agent('antigravity', 'Antigravity', join(home, '.gemini', 'antigravity')),
			configDirs: [
				join(home, '.gemini', 'antigravity'),
				join(home, '.gemini', 'antigravity-ide'),
				join(home, '.gemini', 'config', 'skills'),
				join(home, '.gemini', 'config', 'config.json'),
			],
			skillsDir: join(home, '.gemini', 'config', 'skills'),
			legacySkillsDirs: [join(home, '.gemini', 'antigravity', 'skills')],
		},
		// Its other old directory, ~/.gemini/config/skills, is the one Antigravity uses
		sharedAgent('antigravity-cli', 'Antigravity CLI', join(home, '.gemini', 'antigravity-cli')),
		sharedAgent('github-copilot', 'GitHub Copilot', join(home, '.copilot')),
		sharedAgent('opencode', 'OpenCode', join(configHome, 'opencode')),
		sharedAgent('windsurf', 'Windsurf', join(home, '.codeium', 'windsurf')),
		sharedAgent('amp', 'Amp', join(configHome, 'amp'), join(configHome, 'agents', 'skills')),
		sharedAgent('cline', 'Cline', join(home, '.cline')),
		{
			...agent('zed', 'Zed', join(configHome, 'zed'), shared),
			// Zed's config directory on Windows and under Flatpak
			configDirs: [
				join(configHome, 'zed'),
				...(appData ? [join(appData, 'Zed')] : []),
				...(flatpakConfigHome ? [join(flatpakConfigHome, 'zed')] : []),
			],
		},
		agent('warp', 'Warp', join(home, '.warp'), shared),
		sharedAgent('droid', 'Droid', join(home, '.factory')),
		{
			...sharedAgent('kilo', 'Kilo Code', join(home, '.kilo')),
			// ~/.kilocode is Kilo Code's legacy config directory
			configDirs: [join(home, '.kilo'), join(home, '.kilocode')],
			legacySkillsDirs: [join(home, '.kilo', 'skills'), join(home, '.kilocode', 'skills')],
		},
		agent('continue', 'Continue', join(home, '.continue')),
		sharedAgent('openhands', 'OpenHands', join(home, '.openhands')),
		// Crush ignores XDG_CONFIG_HOME
		sharedAgent('crush', 'Crush', join(home, '.config', 'crush')),
		sharedAgent('mistral-vibe', 'Mistral Vibe', vibeHome),
		{
			...sharedAgent('rovodev', 'Rovo Dev', join(home, '.rovodev')),
			// ~/.rovo is the Rovo CLI's, ~/.rovodev the older `acli rovodev`'s
			configDirs: [join(home, '.rovo'), join(home, '.rovodev')],
		},
		sharedAgent('devin', 'Devin for Terminal', join(configHome, 'devin')),
		sharedAgent('kiro-cli', 'Kiro CLI', join(home, '.kiro')),
		sharedAgent('roo', 'Roo Code', join(home, '.roo')),
		sharedAgent('goose', 'Goose', join(configHome, 'goose')),
		sharedAgent('junie', 'Junie', join(home, '.junie')),
		{
			...sharedAgent('qwen-code', 'Qwen Code', qwenHome),
			// CLI v0.11.0 installed to ~/.qwen even with QWEN_HOME set
			legacySkillsDirs: [join(qwenHome, 'skills'), join(home, '.qwen', 'skills')],
		},
		sharedAgent('augment', 'Augment', join(home, '.augment')),
		agent('trae', 'Trae', join(home, '.trae')),
	]
}

const isDetected = (agent: Agent): boolean => agent.configDirs.some((dir) => existsSync(dir))

export function detectAgents(): Agent[] {
	return getAgents().filter(isDetected)
}

/** The one real copy; agents that read other directories get a symlink to it. */
export function sharedSkillDir(): string {
	return join(sharedSkillsDir(), SKILL_NAME)
}

export function skillDirFor(agent: Agent): string {
	return join(agent.skillsDir, SKILL_NAME)
}

const legacySkillDirsFor = (agent: Agent): string[] =>
	(agent.legacySkillsDirs ?? []).map((dir) => join(dir, SKILL_NAME))

function frontmatterField(content: string, field: string): string | null {
	const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]
	const pattern = new RegExp(`^\\s*${field}:\\s*['"]?([^'"\\s]+)['"]?\\s*$`, 'm')
	return frontmatter?.match(pattern)?.[1] ?? null
}

export function parseSkillVersion(content: string): string | null {
	return frontmatterField(content, 'version')
}

/** The SKILL.md in `dir`, unless it belongs to another skill using the same folder name */
function readOwnSkill(dir: string): string | null {
	try {
		const content = readFileSync(join(dir, SKILL_FILE), 'utf-8')
		return frontmatterField(content, 'name') === SKILL_NAME ? content : null
	} catch {
		return null
	}
}

export function readSkillVersion(dir: string): string | null {
	const content = readOwnSkill(dir)
	return content === null ? null : parseSkillVersion(content)
}

export function isOutdated(version: string): boolean {
	return valid(version) && valid(CLI_VERSION) ? lt(version, CLI_VERSION) : version !== CLI_VERSION
}

const isNewer = (version: string): boolean =>
	!!valid(version) && !!valid(CLI_VERSION) && gt(version, CLI_VERSION)

export function getSkillStatus(agents = getAgents()): SkillStatus[] {
	return agents.map((agent) => {
		const dir = skillDirFor(agent)
		return { agent, dir, detected: isDetected(agent), version: readSkillVersion(dir) }
	})
}

function readBundledSkill(): string {
	if (!PACKAGE_ROOT) {
		throw new Error('could not locate the qas-cli package directory')
	}
	return readFileSync(join(PACKAGE_ROOT, 'skills', SKILL_NAME, SKILL_FILE), 'utf-8')
}

function isSymlink(path: string): boolean {
	try {
		return lstatSync(path).isSymbolicLink()
	} catch {
		return false
	}
}

function isRealDir(path: string): boolean {
	try {
		return lstatSync(path).isDirectory()
	} catch {
		return false
	}
}

/** Unlike isRealDir, also true for a link to a directory */
function isDir(path: string): boolean {
	try {
		return statSync(path).isDirectory()
	} catch {
		return false
	}
}

function pointsTo(path: string, target: string): boolean {
	try {
		return realpathSync(path) === realpathSync(target)
	} catch {
		return false
	}
}

function writeSkill(dir: string, content: string): void {
	mkdirSync(dir, { recursive: true })
	const file = join(dir, SKILL_FILE)
	// Agents run several qasphere commands at once; the rename keeps readers off a half-written file.
	// The temp file sits next to SKILL.md because a rename cannot cross filesystems.
	const tmp = `${file}.${process.pid}.tmp`
	try {
		writeFileSync(tmp, content)
		renameSync(tmp, file)
	} catch (e) {
		// Windows refuses the rename while another process has SKILL.md open
		try {
			rmSync(tmp, { force: true })
		} catch {
			// removeSkill clears it on the next install or uninstall
		}
		throw e
	}
}

/** Temp files a failed write left behind */
const isTempFile = (name: string): boolean => /^SKILL\.md\.\d+\.tmp$/.test(name)

/** Files this CLI writes into a skill directory */
const isSkillFile = (name: string): boolean => name === SKILL_FILE || isTempFile(name)

const hasOtherFiles = (dir: string): boolean => readdirSync(dir).some((name) => !isSkillFile(name))

/**
 * Something at the skill's path, or a link to it, that is not an install of the skill: a file, or a
 * folder with another skill's SKILL.md or with files of the user's and no SKILL.md. Install and
 * uninstall leave it alone.
 */
export function isForeign(path: string): boolean {
	// Also false for a broken link, which is safe to replace
	if (!existsSync(path)) return false
	if (!isDir(path)) return true
	if (readOwnSkill(path) !== null) return false
	try {
		return readdirSync(path).some((name) => !isTempFile(name))
	} catch {
		return true
	}
}

/** The shared copy itself, reached through a skills directory that links to ~/.agents/skills */
const isSharedCopy = (dir: string, shared: string): boolean =>
	!isSymlink(dir) && pointsTo(dir, shared)

type RemoveOutcome = 'removed' | 'partial' | 'foreign'

/**
 * Unlinks a link, or deletes the skill's files from a copy and then the copy if nothing else is
 * left in it. Returns 'partial' when the user's other files keep the folder, and 'foreign' when the
 * folder is not an install of the skill and stays untouched.
 */
function removeSkill(dir: string): RemoveOutcome {
	const stat = lstatSync(dir, { throwIfNoEntry: false })
	if (!stat) return 'removed'
	if (isForeign(dir)) return 'foreign'
	// A link to the skill, such as a source checkout, or a broken one
	if (stat.isSymbolicLink()) {
		rmSync(dir)
		return 'removed'
	}

	for (const name of readdirSync(dir).filter(isSkillFile)) {
		rmSync(join(dir, name), { force: true })
	}
	try {
		rmdirSync(dir)
		return 'removed'
	} catch (e) {
		const { code } = e as NodeJS.ErrnoException
		if (code === 'ENOTEMPTY' || code === 'EEXIST') return 'partial'
		throw e
	}
}

/**
 * Removes the directories above an agent's skill that are left empty, such as the ~/.gemini that
 * `skill install --agent gemini-cli` created, which would otherwise keep the agent detected.
 */
function removeEmptyParents(dir: string): void {
	const home = homedir()
	for (let parent = dirname(dir); ; parent = dirname(parent)) {
		const rel = relative(home, parent)
		const outsideHome = !rel || rel.startsWith('..') || isAbsolute(rel)
		if (outsideHome || parent === xdgConfigHome() || isSymlink(parent)) return
		try {
			rmdirSync(parent)
		} catch {
			return
		}
	}
}

type LinkOutcome = 'linked' | 'copied' | 'kept'

/** Points `dir` at the shared copy, or copies the skill there when symlinks are unavailable. */
function linkSkill(dir: string, shared: string, content: string): LinkOutcome {
	// Also covers an agent skills directory that is itself a link to ~/.agents/skills, which some users
	// set up to share skills between agents. `dir` is then the shared copy, and removing it would
	// delete that copy.
	if (pointsTo(dir, shared)) return 'linked'
	if (isForeign(dir)) return 'kept'
	// The user's other files stop the folder from becoming a link, so the skill is updated in place
	if (isRealDir(dir) && hasOtherFiles(dir)) {
		writeSkill(dir, content)
		return 'copied'
	}

	removeSkill(dir)
	mkdirSync(dirname(dir), { recursive: true })
	try {
		// Junctions need an absolute target. The relative one starts from the resolved parent so a
		// symlinked ~/.claude still reaches the shared copy. It ends at the shared copy rather than
		// where that resolves to, so the agent follows when a linked shared copy becomes a real one.
		const sharedPath = join(realpathSync(dirname(shared)), basename(shared))
		const target =
			process.platform === 'win32' ? shared : relative(realpathSync(dirname(dir)), sharedPath)
		symlinkSync(target, dir, 'junction')
		return 'linked'
	} catch {
		writeSkill(dir, content)
		return 'copied'
	}
}

/**
 * An install from an earlier `npx skills add -g` makes the agent load the skill twice, or an old copy
 * first, as Amp prefers ~/.config/agents/skills to ~/.agents/skills.
 */
function removeLegacyCopies(agent: Agent): void {
	for (const dir of legacySkillDirsFor(agent)) {
		let parent: string
		try {
			parent = realpathSync(dirname(dir))
		} catch {
			continue
		}
		// An old directory linked to one an agent uses now, such as ~/.cursor/skills to ~/.claude/skills,
		// holds that agent's install. Resolved per call, as installing for earlier agents creates them.
		if (getAgents().some((other) => pointsTo(other.skillsDir, parent))) continue
		try {
			removeSkill(dir)
		} catch {
			// Not worth failing the install over; uninstall tries again
		}
	}
}

/**
 * Writes the shared copy and links each agent to it. With `keepNewer`, a shared copy newer than this
 * CLI stays: agents run whichever qasphere is on PATH, usually the newest one, so linking one more
 * agent from an older CLI (`npx qas-cli@<old> auth login`) must not roll every agent back. An
 * explicit `skill install` installs this CLI's version, as the user asked.
 */
export function installSkill(agents: Agent[], { keepNewer = false } = {}): Installation {
	const shared = sharedSkillDir()
	// Read through a link too, which `npx skills add` from a local checkout creates
	const installed = readOwnSkill(shared)
	const installedVersion = installed === null ? null : parseSkillVersion(installed)

	let content: string
	if (keepNewer && installed !== null && installedVersion && isNewer(installedVersion)) {
		content = installed
	} else {
		if (isForeign(shared)) {
			throw new Error(`${shared} holds files that are not part of the skill`)
		}
		// Writing through a link to a checkout would change its source
		if (isSymlink(shared)) rmSync(shared)
		content = readBundledSkill()
		writeSkill(shared, content)
	}

	const results = agents.map((agent): InstallResult => {
		removeLegacyCopies(agent)
		const dir = skillDirFor(agent)
		if (dir === shared) return { agent, dir }
		const outcome = linkSkill(dir, shared, content)
		if (outcome === 'kept') return { agent, dir, kept: true }
		return outcome === 'linked' ? { agent, dir, linkedTo: shared } : { agent, dir }
	})
	return { version: parseSkillVersion(content) ?? CLI_VERSION, results }
}

/** Removes the shared copy and every agent's link or copy, keeping the user's own files. */
export function uninstallSkill(): UninstallResult {
	const shared = sharedSkillDir()
	const result: UninstallResult = { removed: [], partial: [] }
	const agentDirs = getAgents().flatMap((agent) => [
		skillDirFor(agent),
		...legacySkillDirsFor(agent),
	])
	// The shared copy goes last: once the user's files keep its folder without our SKILL.md, the links
	// to it would look like someone else's skill
	const dirs = new Set([...agentDirs.filter((dir) => dir !== shared), shared])
	for (const dir of dirs) {
		if (!lstatSync(dir, { throwIfNoEntry: false })) continue
		if (dir !== shared && isSharedCopy(dir, shared)) continue
		const outcome = removeSkill(dir)
		if (outcome === 'partial') result.partial.push(dir)
		if (outcome !== 'removed') continue

		result.removed.push(dir)
		// ~/.agents/skills stays: an empty one makes no agent detected, and an agent's skills directory
		// may link to it
		if (dir !== shared) removeEmptyParents(dir)
	}
	return result
}

/** Updates installed copies older than the CLI, continuing past copies that cannot be written. */
export function refreshSkill(): RefreshResult {
	const result: RefreshResult = { updated: [], failed: [] }
	if (!PACKAGE_ROOT) return result

	const dirs = new Set([
		sharedSkillDir(),
		...getAgents().flatMap((agent) => [skillDirFor(agent), ...legacySkillDirsFor(agent)]),
	])
	let content: string | undefined
	for (const dir of dirs) {
		// A symlink either points at a copy refreshed here or at a source checkout we must not write into
		if (!isRealDir(dir)) continue
		const version = readSkillVersion(dir)
		if (!version || !isOutdated(version)) continue
		try {
			content ??= readBundledSkill()
			// Should the bundled version ever lag package.json, the copy would look outdated after every
			// write and be rewritten on every run
			if (readOwnSkill(dir) === content) continue
			writeSkill(dir, content)
			result.updated.push(dir)
		} catch (error) {
			result.failed.push({ dir, error })
		}
	}
	return result
}

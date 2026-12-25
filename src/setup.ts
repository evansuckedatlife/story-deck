import { DataAdapter, TFile, moment, normalizePath } from 'obsidian';
import importText from '../vault-kit/IMPORT.md';
import skillText from '../vault-kit/skill/SKILL.md';
import guideText from '../vault-kit/skill/references/guide.md';
import { OWN_FOLDER } from './index';
import { t } from './i18n';
import type StoryDeckPlugin from './main';
import { REPORT_MARK } from './model/checks';
import { hasSentences, lostLines, vaultWords } from './model/lost';
import { describeVault, guessFormat, readWith } from './model/survey';
import { noteName } from './model/text';
import { makeFolders } from './notes';

export const IMPORT_PATH = `${OWN_FOLDER}/Story Import.md`;
export const FORMAT_PATH = `${OWN_FOLDER}/Story Format.md`;
const GUIDE_PATH = `${OWN_FOLDER}/Story Guide.md`;
const AGENTS_PATH = 'AGENTS.md';
/** Codex and Antigravity both look for skills here, in the folder they are working in. */
const SKILL_FOLDER = '.agents/skills/story-deck';
/** Obsidian doesn't show folders that start with a dot, so the copies stay out of search and the graph. */
const BACKUPS = '.story-deck-backup';

/** What to paste into ChatGPT. */
export function importMessage(): string {
	return t('Read "{path}" in my Obsidian vault and do what it says. Keep all of my writing. Ask me about anything it tells you not to decide.', { path: IMPORT_PATH });
}

/** Adds what ChatGPT needs to import the vault. Safe to run again: it never replaces the format note or a backup. */
export async function prepareImport(plugin: StoryDeckPlugin): Promise<void> {
	// Nothing else happens unless there is a copy to go back to.
	if (!(await latestBackup(plugin))) await backUp(plugin);
	let notes = await plugin.index.survey();
	if (!plugin.index.world.format.path) {
		const guess = guessFormat(notes);
		await write(plugin, FORMAT_PATH, guess, false);
		notes = readWith(guess, notes);
	}
	await write(plugin, GUIDE_PATH, `${REPORT_MARK}\n${guideText}`, true);
	await write(plugin, IMPORT_PATH, `${REPORT_MARK}\n${importText}\n${describeVault(notes)}`, true);
	await pointToGuide(plugin);
	const { adapter } = plugin.app.vault;
	await folderMaker(adapter)(SKILL_FOLDER);
	await adapter.write(`${SKILL_FOLDER}/SKILL.md`, skillText);
}

/** Replaces only a note the plugin wrote. */
async function write(plugin: StoryDeckPlugin, path: string, text: string, replace: boolean): Promise<void> {
	const { vault } = plugin.app;
	const file = vault.getAbstractFileByPath(path);
	if (!file) {
		await makeFolders(plugin, path);
		await vault.create(path, text);
	} else if (file instanceof TFile && replace && (await vault.read(file)).startsWith(REPORT_MARK)) {
		await vault.modify(file, text);
	}
}

/** ChatGPT looks for AGENTS.md by itself. If there already is one, this only adds to the end. */
async function pointToGuide({ app: { vault } }: StoryDeckPlugin): Promise<void> {
	const text = `## Story Deck\n\nBefore you add or change notes about characters, events, books, planes, plotlines or twists, read \`${GUIDE_PATH}\` and follow it.\n`;
	const file = vault.getAbstractFileByPath(AGENTS_PATH);
	if (!file) await vault.create(AGENTS_PATH, text);
	else if (file instanceof TFile && !(await vault.read(file)).includes(GUIDE_PATH)) await vault.process(file, (old) => `${old.trimEnd()}\n\n${text}`);
}

/** Makes a folder and the ones it is in. For folders Obsidian doesn't show, which it has no notes for. */
function folderMaker(adapter: DataAdapter): (path: string) => Promise<void> {
	const made = new Set<string>();
	return async (path) => {
		const parts = path.split('/');
		for (let i = 1; i <= parts.length; i++) {
			const part = parts.slice(0, i).join('/');
			if (!made.has(part) && !(await adapter.exists(part))) await adapter.mkdir(part);
			made.add(part);
		}
	};
}

/* ---------- The backup ---------- */

export interface Backup {
	folder: string;
	/** Such as "2026-12-25 09:30". */
	made: string;
}

export async function latestBackup({ app: { vault: { adapter } } }: StoryDeckPlugin): Promise<Backup | null> {
	if (!(await adapter.exists(BACKUPS))) return null;
	const folder = (await adapter.list(BACKUPS)).folders.sort().pop();
	if (!folder) return null;
	return { folder, made: moment(folder.split('/').pop(), 'YYYY-MM-DD HHmmss').format('YYYY-MM-DD HH:mm') };
}

/** Copies every note as it is now. The folder gets its final name only once all of them are in it. */
export async function backUp({ app: { vault } }: StoryDeckPlugin): Promise<void> {
	const { adapter } = vault;
	const makeFolder = folderMaker(adapter);
	const unfinished = `${BACKUPS}-unfinished`;
	if (await adapter.exists(unfinished)) await adapter.rmdir(unfinished, true);
	await makeFolder(unfinished);
	for (const file of vault.getMarkdownFiles()) {
		const copy = `${unfinished}/${file.path}`;
		await makeFolder(copy.split('/').slice(0, -1).join('/'));
		await adapter.write(copy, await vault.read(file));
	}
	await makeFolder(BACKUPS);
	await adapter.rename(unfinished, `${BACKUPS}/${moment().format('YYYY-MM-DD HHmmss')}`);
}

export interface Lost {
	path: string;
	/** Null when the whole note is gone. */
	lines: string[] | null;
	original: string;
}

/** Writing that is in the backup and nowhere in the vault now. */
export async function findLost({ app: { vault } }: StoryDeckPlugin, { folder }: Backup): Promise<Lost[]> {
	const { adapter } = vault;
	const copies: string[] = [];
	const collect = async (path: string): Promise<void> => {
		const { files, folders } = await adapter.list(path);
		copies.push(...files);
		for (const inner of folders) await collect(inner);
	};
	await collect(folder);
	const now = vaultWords(await Promise.all(vault.getMarkdownFiles().map(async (file) => ({ path: file.path, content: await vault.read(file) }))));
	const names = new Set(vault.getMarkdownFiles().map(({ path }) => noteName(path)));
	const lost: Lost[] = [];
	for (const copy of copies.sort()) {
		const path = copy.slice(folder.length + 1);
		if (path.startsWith(`${OWN_FOLDER}/`)) continue;
		const original = await adapter.read(copy);
		const lines = lostLines(path, original, now);
		const gone = now.of(path) === undefined;
		// A note that was moved, renamed or merged still has its writing somewhere. A very short one can only be found by its name.
		const unsure = gone && original.trim() && !hasSentences(original) && !names.has(noteName(path));
		if (lines.length > 0 || unsure) lost.push({ path, lines: gone ? null : lines, original });
	}
	return lost;
}

/** Puts a missing note back, or adds the missing lines at the end of a note that has lost some. */
export async function putBack(plugin: StoryDeckPlugin, { path, lines, original }: Lost): Promise<void> {
	const { vault } = plugin.app;
	const file = vault.getAbstractFileByPath(normalizePath(path));
	if (file instanceof TFile) {
		const missing = lines ?? original.split(/\r?\n/);
		await vault.process(file, (now) => `${now.trimEnd()}\n\n## Put back from the backup\n\n${missing.join('\n\n')}\n`);
	} else {
		await makeFolders(plugin, path);
		await vault.create(path, original);
	}
}

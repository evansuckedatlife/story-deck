import { App, CachedMetadata, Component, Events, TAbstractFile, TFile, debounce, getAllTags } from 'obsidian';
import { inLanguage } from './i18n';
import { REPORT_MARK, reportText, runChecks } from './model/checks';
import { Format, PLAIN_FORMAT, isFormatNote, kindOf, readFormat } from './model/format';
import { buildWorld, isStoryNote } from './model/parse';
import { SurveyNote } from './model/survey';
import { foldersOf } from './model/text';
import { Finding, KINDS, RawNote, Rules, World } from './model/types';

/** The plugin's own notes are kept here. Only the format note in it is read. */
export const OWN_FOLDER = 'Story Deck';
export const REPORT_PATH = `${OWN_FOLDER}/Story Checks.md`;

/** Reads story notes, keeps them current as files change, and writes the checks report. */
export class VaultIndex extends Component {
	world: World = buildWorld([], () => null);
	findings: Finding[] = [];
	readonly events = new Events();
	private readonly raw = new Map<string, RawNote>();
	/** Decides which notes are read, so it has to be known before they are. */
	private format: Format = PLAIN_FORMAT;
	private readonly rebuildSoon = debounce(() => this.rebuild(), 200, true);
	private readonly reportSoon = debounce(() => void this.writeReport(), 2000, true);

	constructor(private readonly app: App, readonly rules: () => Rules) {
		super();
	}

	onload(): void {
		const { vault, metadataCache } = this.app;
		this.registerEvent(metadataCache.on('changed', (file, data, cache) => {
			if (this.take(file, data, cache)) this.noteChanged();
		}));
		this.registerEvent(vault.on('delete', (file) => {
			if (this.raw.delete(file.path)) this.noteChanged();
		}));
		this.registerEvent(vault.on('rename', (file, oldPath) => void this.moved(file, oldPath)));
		void this.readAll();
	}

	onunload(): void {
		this.rebuildSoon.cancel();
		this.reportSoon.cancel();
	}

	/** Rebuilds from what has been read, for example after a settings change. */
	rebuild(): void {
		this.world = this.build();
		this.findings = runChecks(this.world, this.rules());
		this.events.trigger('changed');
		this.reportSoon();
	}

	private build(): World {
		return buildWorld(this.raw.values(), (text, from) => this.app.metadataCache.getFirstLinkpathDest(text, from)?.path ?? null);
	}

	/** The vault's own notes, without the plugin's. */
	files(): TFile[] {
		return this.app.vault.getMarkdownFiles().filter(({ path }) => !path.startsWith(`${OWN_FOLDER}/`) && path !== 'AGENTS.md');
	}

	/** Every one of those, with what it is read as. Opens them all, so only for the import. */
	survey(): Promise<SurveyNote[]> {
		return Promise.all(this.files().map(async (file) => {
			const note = { ...this.about(file, this.app.metadataCache.getFileCache(file) ?? {}), content: await this.app.vault.cachedRead(file) };
			return { ...note, kind: kindOf(this.format, note) };
		}));
	}

	/** How many of those are story notes, by kind, and how many in each top folder aren't. */
	counts(): { kinds: Map<string, number>; unread: Map<string, number>; read: number } {
		const [kinds, unread] = [new Map<string, number>(), new Map<string, number>()];
		const add = (map: Map<string, number>, key: string): void => void map.set(key, (map.get(key) ?? 0) + 1);
		for (const { path } of this.files()) {
			const note = this.raw.get(path);
			const kind = note && kindOf(this.format, note);
			if (kind) add(kinds, kind);
			else add(unread, foldersOf(path)[0] ?? 'top of the vault');
		}
		const inOrder = new Map(KINDS.flatMap((kind): [string, number][] => (kinds.has(kind) ? [[kind, kinds.get(kind) as number]] : [])));
		return { kinds: inOrder, unread, read: [...kinds.values()].reduce((a, b) => a + b, 0) };
	}

	private async readAll(): Promise<void> {
		const { vault, metadataCache } = this.app;
		const all = vault.getMarkdownFiles();
		await Promise.all(all.filter((file) => isFormatNote(metadataCache.getFileCache(file)?.frontmatter)).map((file) => this.read(file)));
		this.format = readFormat(this.raw.values()).format;
		await Promise.all(all.map((file) => this.read(file)));
		this.rebuild();
	}

	/** Reads the whole vault again when the format now picks different notes. */
	private noteChanged(): void {
		const { format } = readFormat(this.raw.values());
		const same = JSON.stringify(format.rules) === JSON.stringify(this.format.rules);
		this.format = format;
		if (same) this.rebuildSoon();
		else void this.readAll();
	}

	private async read(file: TFile): Promise<void> {
		const cache = this.app.metadataCache.getFileCache(file);
		// Not indexed by Obsidian yet: its "changed" event will bring it in.
		if (!cache) return;
		// Properties are enough to tell most notes apart without opening them.
		const known = cache.frontmatter && !isStoryNote(this.format, { ...this.about(file, cache), content: '' });
		if (known) this.raw.delete(file.path);
		else this.take(file, await this.app.vault.cachedRead(file), cache);
	}

	private async moved(file: TAbstractFile, oldPath: string): Promise<void> {
		this.raw.delete(oldPath);
		if (file instanceof TFile && file.extension === 'md') await this.read(file);
		this.noteChanged();
	}

	private about(file: TFile, cache: CachedMetadata): Omit<RawNote, 'content'> {
		return { path: file.path, frontmatter: cache.frontmatter, tags: getAllTags(cache) ?? [] };
	}

	/** Stores a note if it is a story note. Returns whether anything here may have changed. */
	private take(file: TFile, content: string, cache: CachedMetadata): boolean {
		const note = { ...this.about(file, cache), content };
		if (!isStoryNote(this.format, note)) return this.raw.delete(file.path);
		this.raw.set(file.path, note);
		return true;
	}

	/**
	 * Writes only when the text differs, and never over a note the plugin didn't make.
	 * Always in English, so ChatGPT finds the same words and two synced computers agree.
	 */
	private async writeReport(): Promise<void> {
		const { vault } = this.app;
		const { kinds, unread } = this.counts();
		const list = (map: Map<string, number>): string => [...map].map(([name, n]) => `${name} ${n}`).join(', ') || 'none';
		const findings = inLanguage('en', () => runChecks(this.build(), this.rules()));
		const text = reportText(findings, [`Notes read: ${list(kinds)}.`, `Notes not read, by folder: ${list(unread)}.`]);
		const file = vault.getAbstractFileByPath(REPORT_PATH);
		if (file instanceof TFile) {
			const current = await vault.read(file);
			if (current !== text && current.startsWith(REPORT_MARK)) await vault.modify(file, text);
		} else if (!file && this.raw.size > 0) {
			if (!vault.getAbstractFileByPath(OWN_FOLDER)) await vault.createFolder(OWN_FOLDER);
			await vault.create(REPORT_PATH, text);
		}
	}
}

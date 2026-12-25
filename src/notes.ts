import { TFile, TFolder, normalizePath } from 'obsidian';
import { t } from './i18n';
import type StoryDeckPlugin from './main';
import { addItemBeside, addListItem, replaceItem, setCardOnLine, takeItem } from './model/edit';
import { headingNames, propertyNames } from './model/format';
import { Formula, formulaLine } from './model/formulas';
import { happenedBy } from './model/state';
import { Character, HINT_HEADING, Hint, HintKind, Kind, Ref, StoryEvent, Thread, compareDates, parseDate } from './model/types';

/** An error whose message is written for the person using the plugin. */
export class UserError extends Error {}

/** What to tell the person. Anything unexpected also goes to the console. */
export function saveError(error: unknown): string {
	if (error instanceof UserError) return error.message;
	console.error('Story Deck', error);
	return t('This could not be saved.');
}

/** Formulas and the format are one note each, so they don't need a folder. */
const FOLDERS: Record<Kind, string> = {
	plane: 'Planes', book: 'Books', character: 'Characters', event: 'Events', thread: 'Plotlines', twist: 'Twists', formulas: '', format: '',
};
const FORMULAS_NOTE = 'Story Formulas';

function fileAt(plugin: StoryDeckPlugin, path: string): TFile {
	const file = plugin.app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) throw new UserError(t('{path} no longer exists.', { path }));
	return file;
}

/** `[[Name]]`, or a longer path when two notes share the name. */
export function linkTo(plugin: StoryDeckPlugin, path: string): string {
	return `[[${plugin.app.metadataCache.fileToLinktext(fileAt(plugin, path), '')}]]`;
}

/** The same link, quoted for the properties block. */
export function propertyLink(plugin: StoryDeckPlugin, path: string | null): string {
	return path ? JSON.stringify(linkTo(plugin, path)) : '';
}

/** Where new notes go: the folder this vault already has for them, unless it could be more than one. */
function folderFor(plugin: StoryDeckPlugin, kind: Kind): string {
	const usual = [plugin.settings.folder, FOLDERS[kind]].filter(Boolean).join('/');
	if (plugin.settings.folder) return usual;
	const wanted = plugin.index.world.format.rules.filter((rule) => rule.kind === kind && rule.by === 'folder').map(({ name }) => `/${name}`.toLowerCase());
	const depth = (path: string): number => path.split('/').length;
	const folders = plugin.app.vault.getAllLoadedFiles().filter((file) => file instanceof TFolder).map(({ path }) => path)
		.filter((path) => wanted.some((name) => `/${path}`.toLowerCase().endsWith(name))).sort((a, b) => depth(a) - depth(b));
	const [first, second] = folders;
	return first && (!second || depth(first) < depth(second)) ? first : usual;
}

export async function makeFolders(plugin: StoryDeckPlugin, path: string): Promise<void> {
	const { vault } = plugin.app;
	let made = '';
	for (const part of path.split('/').slice(0, -1)) {
		made = made ? `${made}/${part}` : part;
		if (!vault.getAbstractFileByPath(made)) await vault.createFolder(made);
	}
}

export async function createNote(
	plugin: StoryDeckPlugin, kind: Kind, rawName: string, props: [string, string][], body = '',
): Promise<TFile> {
	const { vault } = plugin.app;
	const name = rawName.trim();
	if (!name) throw new UserError(t('Give it a name first.'));
	if (/[\\/:*?"<>|#^[\]]/.test(name) || name.startsWith('.')) {
		throw new UserError(t('Names can\'t start with a dot or contain \\ / : * ? " < > | # ^ [ ]'));
	}
	const existing = vault.getMarkdownFiles().find((f) => f.basename.toLowerCase() === name.toLowerCase());
	if (existing) throw new UserError(t('There is already a note called {name} ({path}).', { name: existing.basename, path: existing.path }));

	const path = normalizePath([folderFor(plugin, kind), `${name}.md`].filter(Boolean).join('/'));
	await makeFolders(plugin, path);
	const { format } = plugin.index.world;
	const named = props.map(([key, value]) => [propertyNames(format, key)[0] as string, value]);
	const lines = [['story', kind], ...named].map(([key, value]) => (value ? `${key}: ${value}` : `${key}:`));
	const text = `---\n${lines.join('\n')}\n---\n${body}`;
	const file = await vault.create(path, text);
	plugin.history.wrote(path, null, text);
	return file;
}

async function edit(plugin: StoryDeckPlugin, path: string, change: (content: string) => string | null): Promise<void> {
	let refused = false;
	await plugin.app.vault.process(fileAt(plugin, path), (content) => {
		const next = change(content);
		refused = next === null;
		plugin.history.wrote(path, content, next ?? content);
		return next ?? content;
	});
	if (refused) throw new UserError(t('That note changed while this was open, so nothing was saved. Try again.'));
}

export function addToSection(plugin: StoryDeckPlugin, path: string, heading: string, item: string): Promise<void> {
	return edit(plugin, path, (content) => addListItem(content, headingNames(plugin.index.world.format, heading), item));
}

/** Gives a character this card in a book, replacing their current card there. */
export function assignCard(plugin: StoryDeckPlugin, character: Character, bookPath: string, card: string): Promise<void> {
	const current = character.books.find((b) => b.book.path === bookPath);
	const line = current?.line;
	if (!current || line === undefined) return addToSection(plugin, character.path, 'Books', `${linkTo(plugin, bookPath)}: ${card}`);
	return edit(plugin, character.path, (content) => setCardOnLine(content, line, current.book.text, card));
}

/** Adds a change where it belongs in the character's own order. */
export function addChange(plugin: StoryDeckPlugin, character: Character, event: StoryEvent, item: string): Promise<void> {
	const { events } = plugin.index.world;
	const when = character.changes.map((change) => {
		const other = change.event.path ? events.get(change.event.path) : undefined;
		return other ? happenedBy(other, event) : null;
	});
	const lastBefore = when.lastIndexOf(true);
	const firstAfter = when.indexOf(false);
	const where = lastBefore >= 0 ? 'after' : 'before';
	const anchor = character.changes[lastBefore >= 0 ? lastBefore : firstAfter];
	if (!anchor) return addToSection(plugin, character.path, 'Changes', item);
	return edit(plugin, character.path, (content) => addItemBeside(content, anchor.line, anchor.event.text, item, where));
}

/** `change` uses the plugin's names, and each is written under the name this note or vault uses. */
async function editProperties(plugin: StoryDeckPlugin, path: string, change: (props: Properties) => void): Promise<void> {
	const { format } = plugin.index.world;
	const { vault, fileManager } = plugin.app;
	const file = fileAt(plugin, path);
	const before = await vault.read(file);
	await fileManager.processFrontMatter(file, (written: Record<string, unknown>) => {
		const nameOf = (key: string): string => {
			const names = propertyNames(format, key);
			const there = names.flatMap((name) => Object.keys(written).find((k) => k.toLowerCase() === name.toLowerCase()) ?? []);
			return there[0] ?? names[0] as string;
		};
		change({ get: (key) => written[nameOf(key)], set: (key, value) => void (written[nameOf(key)] = value) });
	});
	plugin.history.wrote(path, before, await vault.read(file));
}

interface Properties {
	get(key: string): unknown;
	set(key: string, value: unknown): void;
}

/** Moves an event to a chapter, and from one plotline to another. Null means no chapter or no plotline. */
export async function moveEvent(
	plugin: StoryDeckPlugin, event: StoryEvent, to: { bookPath: string; chapter: number | null; from: string | null; to: string | null },
): Promise<void> {
	const book = linkTo(plugin, to.bookPath);
	const added = to.to !== to.from && to.to ? linkTo(plugin, to.to) : null;
	const pointsAt = (value: unknown, path: string): boolean => {
		const name = /\[\[([^\]|#]+)/.exec(String(value))?.[1]?.trim();
		return Boolean(name && plugin.app.metadataCache.getFirstLinkpathDest(name, event.path)?.path === path);
	};
	await editProperties(plugin, event.path, (props) => {
		props.set('book', book);
		props.set('chapter', to.chapter);
		if (to.from === to.to) return;
		// Plotlines that are only named in the text are written out, because the property is read instead of the text from now on.
		const written = props.get('threads') === undefined ? event.threads.map(({ path, text }) => (path ? linkTo(plugin, path) : `[[${text}]]`)) : props.get('threads');
		let threads: unknown[] = Array.isArray(written) ? written : written ? [written] : [];
		threads = threads.filter((value) => !to.from || !pointsAt(value, to.from));
		if (added && !threads.some((value) => pointsAt(value, to.to as string))) threads.push(added);
		props.set('threads', threads);
	});
	// The plotline's own note may still name this event as where it opens or resolves.
	const old = to.from && to.from !== to.to ? plugin.index.world.threads.get(to.from) : undefined;
	const ends = (['opens', 'resolves'] as const).filter((key) => old?.[key]?.path === event.path);
	if (old && ends.length > 0) await editProperties(plugin, old.path, (props) => ends.forEach((key) => props.set(key, null)));
}

/** What the event form asks for. The links are paths. */
export interface EventValues {
	plane: string | null;
	when: string;
	place: string;
	book: string | null;
	chapter: number | null;
	characters: string[];
	threads: string[];
}

/** Writes only what is different, so what comes from a folder or a note's name isn't written out. */
export function saveEvent(plugin: StoryDeckPlugin, event: StoryEvent, now: EventValues): Promise<void> {
	const link = (path: string | null): string | null => (path ? linkTo(plugin, path) : null);
	const same = (a: string[], b: Ref[]): boolean => {
		const known = b.flatMap((ref) => ref.path ?? []);
		return a.length === known.length && known.every((path) => a.includes(path));
	};
	/** Keeps names that have no note yet, which the form can't show. */
	const list = (paths: string[], old: Ref[]): (string | null)[] => [...paths.map(link), ...old.filter((ref) => !ref.path).map((ref) => `[[${ref.text}]]`)];
	const date = now.when ? parseDate(now.when) : null;
	const sameDate = date && event.when ? date.length === event.when.length && compareDates(date, event.when) === 0 : !date && !event.when;
	return editProperties(plugin, event.path, (props) => {
		if (now.plane !== (event.plane?.path ?? null)) props.set('plane', link(now.plane));
		if (!sameDate) props.set('when', now.when || null);
		if (now.place !== (event.place?.text ?? '')) props.set('place', now.place || null);
		if (now.book !== (event.book?.path ?? null)) props.set('book', link(now.book));
		if (now.chapter !== event.chapter) props.set('chapter', now.chapter);
		if (!same(now.characters, event.characters)) props.set('characters', list(now.characters, event.characters));
		if (!same(now.threads, event.threads)) props.set('threads', list(now.threads, event.threads));
	});
}

export function useCards(plugin: StoryDeckPlugin, bookPath: string): Promise<void> {
	return editProperties(plugin, bookPath, (props) => props.set('cards', true));
}

/** Where readers meet a hint: at an event, or in a book and chapter. All null when it has no place yet. */
export interface Placement {
	event: string | null;
	book: string | null;
	chapter: number | null;
}

export function hintLine(plugin: StoryDeckPlugin, text: string, meaning: string, { event, book, chapter }: Placement): string {
	const words = [text, meaning && `(${meaning})`].filter(Boolean).join(' ');
	const inBook = book ? `${linkTo(plugin, book)}${chapter === null ? '' : `, chapter ${chapter}`}` : '';
	return [event ? linkTo(plugin, event) : inBook, words].filter(Boolean).join(': ');
}

/** Writes a hint in a twist's note, in place of `old` if there is one. */
export function saveHint(plugin: StoryDeckPlugin, twistPath: string, kind: HintKind, item: string, old?: Hint): Promise<void> {
	return edit(plugin, twistPath, (content) => {
		if (old?.kind === kind) return replaceItem(content, old.line, old.raw, item);
		const taken = old ? takeItem(content, old.line, old.raw) : { rest: content, nested: [] };
		return taken && addListItem(taken.rest, headingNames(plugin.index.world.format, HINT_HEADING[kind]), item, taken.nested);
	});
}

export function removeHint(plugin: StoryDeckPlugin, twistPath: string, hint: Hint): Promise<void> {
	return edit(plugin, twistPath, (content) => takeItem(content, hint.line, hint.raw)?.rest ?? null);
}

/** Writes a formula in place of `old`, or at the end of the formulas note, which is made if there isn't one. */
export async function saveFormula(plugin: StoryDeckPlugin, name: string, text: string, old?: Formula): Promise<void> {
	const item = formulaLine(name, text);
	const { formulasPath } = plugin.index.world;
	if (old) await edit(plugin, old.path, (content) => replaceItem(content, old.line, old.raw, item));
	else if (formulasPath) await addToSection(plugin, formulasPath, 'Formulas', item);
	else await createNote(plugin, 'formulas', FORMULAS_NOTE, [], `## Formulas\n- ${item}\n`);
}

export function setThreadEvent(plugin: StoryDeckPlugin, thread: Thread, key: 'opens' | 'resolves', event: StoryEvent): Promise<void> {
	const link = linkTo(plugin, event.path);
	return editProperties(plugin, thread.path, (props) => props.set(key, link));
}

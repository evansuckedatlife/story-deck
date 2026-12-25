/** Describes a vault in one note, so ChatGPT doesn't have to open every file, and guesses its format. */

import { kindOf, readFormat } from './format';
import { DEFAULT_STATS, Kind, RawNote } from './types';
import { bodyLines, chapterInName, foldersOf, headingOn, labels, noteName, tidyHeading } from './text';

/** A note, and what it is read as now. */
export type SurveyNote = RawNote & { kind: Kind | null };

const KIND_WORDS: Partial<Record<Kind, string[]>> = {
	character: ['character', 'characters', 'people', 'person', 'cast', 'npc', 'npcs', '角色', '人物', '人物设定', '角色设定'],
	event: ['event', 'events', 'scene', 'scenes', 'chapter', 'chapters', '事件', '场景', '章节'],
	book: ['book', 'books', 'novel', 'novels', '书籍', '小说'],
	plane: ['plane', 'planes', 'universe', 'universes', 'worlds', 'realm', 'realms', '位面', '宇宙', '世界'],
	thread: ['plotline', 'plotlines', 'thread', 'threads', 'plot thread', 'plot threads', 'subplot', 'subplots', 'arc', 'arcs', 'story arcs', '情节线', '故事线', '剧情线'],
	twist: ['twist', 'twists', 'plot twist', 'plot twists', 'foreshadowing', '伏笔', '反转'],
};

/** Other names for each property, for the kind of note they are likely in. */
const PROPERTY_WORDS: Partial<Record<Kind, Record<string, string[]>>> = {
	character: {
		str: ['strength', '力量'], dex: ['dexterity', '敏捷'], int: ['intelligence', 'intellect', '智力', '智慧'], cha: ['charisma', '魅力'],
			beauty: ['美貌', '颜值', '外貌'], aura: ['气场', '灵气', '光环'],
		home: ['home plane', 'plane', 'universe', 'world', 'realm', 'homeworld', '位面', '宇宙', '世界'],
		born: ['birth', 'birthdate', 'birth date', 'date of birth', 'birthday', 'birth year', 'dob', '出生', '出生日期', '生日', '生于'],
		died: ['death', 'death date', 'date of death', 'death year', '死亡', '死亡日期', '卒于'],
		aliases: ['alias', 'aka', 'also known as', 'nickname', 'nicknames', 'other names', '别名', '绰号', '外号'],
		card: ['playing card', '扑克牌', '卡牌', '牌'], books: ['appears in', 'appearances', 'novels'],
	},
	event: {
		plane: ['universe', 'world', 'realm', '位面', '宇宙', '世界'], when: ['date', 'year', '日期', '时间', '年份'],
		place: ['location', 'setting', 'where', '地点', '地方'], book: ['novel', '书', '小说'],
		chapter: ['chapter number', 'ch', '章节', '章'], characters: ['cast', 'people', 'characters present', '人物', '角色', '出场人物'],
		threads: ['plotlines', 'plotline', 'plot threads', 'plot thread', 'subplots', 'arcs', 'thread', '情节线', '故事线', '剧情线'],
	},
	book: { order: ['book number', 'series order', 'reading order', 'volume'], planes: ['plane', 'universe', 'universes', 'worlds'] },
};

const HEADING_WORDS: Partial<Record<Kind, Record<string, string[]>>> = {
	character: {
		Books: ['appears in', 'appearances', '书籍', '出场书籍'], Relationships: ['relationship', 'relations', 'connections', '关系', '人物关系'],
		Changes: ['changes over time', 'stat changes', '变化', '属性变化'],
	},
	twist: {
		'Readers think': ['what readers think', 'what the reader thinks', 'reader assumption', '读者以为'], Truth: ['the truth', 'what really happened', '真相'],
		Reveal: ['the reveal', '揭示', '揭晓'], Clues: ['hints', 'clues planted', '线索', '伏笔'],
		'False leads': ['red herrings', 'misdirection', 'false clues', '误导', '假线索'],
		Guesses: ['reader guesses', 'what readers suspect', '读者猜测'],
	},
};

/** Notes that sit among the others without being one of them. */
const NOT_A_NOTE = /\btemplates?$|模板|^(?:list of|index\b|table of contents|outline$|overview$)|目录|列表|索引|大纲/i;

/** Properties that link to another kind of note. */
const LINKS_TO: Partial<Record<Kind, [string, Kind][]>> = {
	character: [['home', 'plane'], ['books', 'book']], event: [['plane', 'plane'], ['book', 'book']], book: [['planes', 'plane']],
};

interface Counted {
	/** As first written. */
	name: string;
	notes: number;
}

function countIn(lists: Iterable<string>[]): Map<string, Counted> {
	const found = new Map<string, Counted>();
	for (const list of lists) {
		for (const [key, name] of new Map([...list].map((n): [string, string] => [n.toLowerCase(), n]))) {
			const entry = found.get(key) ?? { name, notes: 0 };
			entry.notes++;
			found.set(key, entry);
		}
	}
	return found;
}

const propertiesOf = (note: RawNote): string[] => Object.keys(note.frontmatter ?? {}).filter((key) => key !== 'position');
const headingsOf = (note: RawNote): string[] => note.content.split(/\r?\n/).filter((line) => headingOn(line)).map((line) => line.replace(/^#+\s*|\s*#*\s*$/g, ''));
const labelsOf = (note: RawNote): string[] => [...labels(bodyLines(note.content)).keys()];
const folderOf = (note: RawNote): string => foldersOf(note.path).join('/');

function byFolder(notes: SurveyNote[]): Map<string, SurveyNote[]> {
	const found = new Map<string, SurveyNote[]>();
	for (const note of notes) found.set(folderOf(note), [...(found.get(folderOf(note)) ?? []), note]);
	return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** A kind the word clearly names, ignoring numbers and emoji in front, like "01 Characters". */
function kindNamed(word: string): Kind | undefined {
	const tidy = tidyHeading(word).replace(/^\d+\W*/, '');
	return (Object.keys(KIND_WORDS) as Kind[]).find((kind) => KIND_WORDS[kind]?.includes(tidy));
}

/** The first format note for a vault, with only what its names make clear. */
export function guessFormat(notes: SurveyNote[]): string {
	const rules = new Map<string, string>();
	const guessed = new Map<SurveyNote, Kind>();
	const folders = byFolder(notes);
	for (const [folder, inside] of folders) {
		folder.split('/').forEach((name, i, parts) => {
			const kind = kindNamed(name);
			if (!kind) return;
			// A folder of books usually holds everything about them, so only a flat one is a list of books.
			const nested = [...folders.keys()].some((other) => other.startsWith(`${parts.slice(0, i + 1).join('/')}/`));
			if ((kind === 'book' || kind === 'plane') && nested) return;
			rules.set(`folder ${name.toLowerCase()}`, `${kind}: folder \`${name}\``);
			inside.forEach((note) => guessed.set(note, kind));
		});
		// "Chapter 4 - The Siege" is something that happens, whatever the folder is called.
		const name = folder.split('/').pop() as string;
		const chapters = inside.filter((note) => chapterInName(noteName(note.path)) !== null);
		if (folder && !kindNamed(name) && chapters.length > 1 && chapters.length * 2 >= inside.length) {
			rules.set(`folder ${name.toLowerCase()}`, `event: folder \`${name}\``);
			inside.forEach((note) => guessed.set(note, 'event'));
		}
	}
	for (const { name, notes: count } of countIn(notes.map((n) => n.tags ?? [])).values()) {
		const kind = kindNamed(name.replace(/^#/, ''));
		if (!kind || count < 2) continue;
		rules.set(`tag ${name.toLowerCase()}`, `${kind}: tag \`${name}\``);
		for (const note of notes) if (note.tags?.includes(name)) guessed.set(note, kind);
	}
	for (const note of notes) {
		for (const key of ['type', 'kind', 'category']) {
			const name = Object.keys(note.frontmatter ?? {}).find((k) => k.toLowerCase() === key);
			const value = name ? String([note.frontmatter?.[name]].flat()[0] ?? '').replace(/[[\]]/g, '') : '';
			const kind = kindNamed(value);
			if (!name || !kind) continue;
			rules.set(`${key} ${value.toLowerCase()}`, `${kind}: property \`${name} = ${value}\``);
			guessed.set(note, kind);
		}
	}

	const skips = new Map<string, string>();
	for (const note of guessed.keys()) {
		const folder = foldersOf(note.path).find((name) => NOT_A_NOTE.test(name));
		const name = noteName(note.path);
		if (folder) skips.set(`folder ${folder.toLowerCase()}`, `skip: folder \`${folder}\``);
		else if (NOT_A_NOTE.test(name)) skips.set(`note ${name.toLowerCase()}`, `skip: note \`${name}\``);
		else continue;
		guessed.delete(note);
	}

	/** Other names used by notes of a kind. The plugin's own stays first when it is the usual one. */
	const match = (words: typeof PROPERTY_WORDS, namesOf: (note: RawNote) => string[]): Map<string, string[]> => {
		const found = new Map<string, string[]>();
		for (const kind of Object.keys(words) as Kind[]) {
			const used = new Map([...countIn([...guessed].filter(([, k]) => k === kind).map(([note]) => namesOf(note)))].map(([key, c]) => [tidyHeading(key), c]));
			for (const [key, others] of Object.entries(words[kind] ?? {})) {
				const own = used.get(key.toLowerCase());
				// Two names in the same note mean two different things.
				const names = others.flatMap((other) => used.get(other) ?? [])
					.filter(({ name }) => !own || ![...guessed].some(([note, k]) => k === kind && [own.name, name].every((n) => namesOf(note).includes(n))));
				if (names.length === 0) continue;
				const first = own && names.every(({ notes: n }) => n <= own.notes) ? [key] : [];
				found.set(key, [...new Set([...(found.get(key) ?? []), ...first, ...names.map(({ name }) => name)])]);
			}
		}
		return found;
	};
	const properties = match(PROPERTY_WORDS, (note) => [...propertiesOf(note), ...labelsOf(note)]);
	const headings = match(HEADING_WORDS, headingsOf);

	// A note that characters name as their universe is a plane.
	const unknown = new Map(notes.filter((note) => !guessed.has(note)).map((note): [string, SurveyNote] => [noteName(note.path).toLowerCase(), note]));
	for (const [note, kind] of [...guessed]) {
		for (const [key, target] of LINKS_TO[kind] ?? []) {
			const names = [...(properties.get(key) ?? []), key].map((name) => name.toLowerCase());
			const values = Object.entries(note.frontmatter ?? {}).filter(([name]) => names.includes(name.toLowerCase())).flatMap(([, value]) => [value].flat(3));
			for (const text of values.map(String)) {
				const name = (/\[\[([^\]|#]+)/.exec(text)?.[1] ?? text).trim();
				const found = unknown.get(name.toLowerCase());
				if (found) rules.set(`note ${name.toLowerCase()}`, `${target}: note \`${noteName(found.path)}\``);
			}
		}
	}
	const line = ([key, names]: [string, string[]]): string => `- ${key}: ${names.map((n) => `\`${n}\``).join(', ')}`;
	return [
		'---', 'story: format', '---',
		'This note tells Story Deck what this vault calls things. Changes here work straight away. `Story Guide` explains each part.', '',
		'## Notes', ...[...rules.values(), ...skips.values()].map((rule) => `- ${rule}`), '',
		'## Properties', ...[...properties].filter(([key]) => !DEFAULT_STATS.includes(key)).map(line), '',
		'## Headings', ...[...headings].map(line), '',
		'## Stats', ...DEFAULT_STATS.map((stat) => (properties.has(stat) ? line([stat, properties.get(stat) as string[]]) : `- ${stat}`)), '',
	].join('\n');
}

/** The same notes, as they are read once a format note with this text is in the vault. */
export function readWith(text: string, notes: SurveyNote[]): SurveyNote[] {
	const { format } = readFormat([{ path: 'Story Format.md', frontmatter: { story: 'format' }, content: text }]);
	return notes.map((note) => ({ ...note, kind: kindOf(format, note) }));
}

const MOST_FOLDERS = 80;
const MOST_NAMES = 25;

/** What is in each folder: how many notes, and the names they use. */
export function describeVault(notes: SurveyNote[]): string {
	const list = (title: string, lists: string[][], total: number): string[] => {
		// Something in one note out of many is noise, but in a small folder it may be all there is.
		const counted = [...countIn(lists).values()].filter((c) => c.notes > 1 || total < 5).sort((a, b) => b.notes - a.notes);
		if (counted.length === 0) return [];
		const more = counted.length > MOST_NAMES ? `, and ${counted.length - MOST_NAMES} more` : '';
		return [`- ${title}: ${counted.slice(0, MOST_NAMES).map(({ name, notes: n }) => `\`${name}\` (${n})`).join(', ')}${more}`];
	};
	const folders = [...byFolder(notes)];
	const text = folders.slice(0, MOST_FOLDERS).flatMap(([folder, inside]) => {
		const kinds = [...countIn(inside.map(({ kind }) => [kind ?? 'not read'])).values()].map(({ name, notes: n }) => `${name} ${n}`).join(', ');
		return [
			`### ${folder ? `\`${folder}\`` : 'Top of the vault'}`, '', `- Notes: ${inside.length} (${kinds})`,
			...list('Properties', inside.map(propertiesOf), inside.length),
			...list('Headings', inside.map(headingsOf), inside.length),
			...list('Labels in the text', inside.map(labelsOf), inside.length),
			...list('Tags', inside.map((n) => n.tags ?? []), inside.length),
			`- Examples: ${inside.slice(0, 3).map(({ path }) => `\`${path}\``).join(', ')}`, '',
		];
	});
	if (folders.length > MOST_FOLDERS) text.push(`${folders.length - MOST_FOLDERS} more folders aren't listed.`, '');
	return text.join('\n');
}

import { Format, isUnder, itemsUnder, kindOf, propertyNames, proseUnder, readFormat, ruleFor, unusedRules } from './format';
import { readFormula, tidyName } from './formulas';
import { listed, t } from '../i18n';
import { ListLine, bodyLines, chapterInName, foldersOf, labels, listItems, noteName, propertiesText, tidyHeading, wholeNumber } from './text';
import {
	Appearance, Change, Character, Finding, HINT_HEADING, HINT_KINDS, Hint, HintKind, KINDS, RawNote, Ref, Relationship,
	Severity, Stats, StoryDate, StoryEvent, World, parseCard, parseDate, showCard,
} from './types';

/** Finds the note a link points at. Obsidian supplies this in the app. */
export type Resolve = (linkText: string, fromPath: string) => string | null;

const LINK = '\\[\\[([^\\]|#]+)(?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\]';
const LINK_ANYWHERE = new RegExp(LINK);
// Chinese punctuation works as well as English: "，" for "," and so on.
const CHAPTER = '(?:ch(?:apter|\\.)?\\s*(\\d+)|第\\s*([\\d零〇一二两三四五六七八九十百]+)\\s*[章回])';
const BOOK_LINE = new RegExp(`^${LINK}\\s*(?:[:：]\\s*(.*))?$`);
const RELATIONSHIP_LINE = new RegExp(`^(.+?)\\s*[:：]?\\s*${LINK}\\s*(?:[(（]([^)）]*)[)）])?\\s*(?:[:：]\\s*.*)?$`);
const CHANGE_LINE = new RegExp(`^${LINK}\\s*[:：]\\s*([^(（]*?)\\s*(?:[(（](.*)[)）])?$`);
const HINT_PLACE = new RegExp(`^${LINK}(?:\\s*[,，]?\\s*${CHAPTER})?\\s*(?:[:：]\\s*(.*))?$`, 'i');
const HINT_WITH_CHAPTER = new RegExp(`^${LINK}\\s*[,，]\\s*(?:chapter|ch\\.|ch\\s|第)`, 'i');

export function buildWorld(notes: Iterable<RawNote>, resolve: Resolve): World {
	const sorted = [...notes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	const { format, findings } = readFormat(sorted);
	const world: World = {
		format, planes: new Map(), books: new Map(), characters: new Map(), events: new Map(), threads: new Map(),
		twists: new Map(), formulas: new Map(), formulasPath: null, readFindings: findings,
	};
	// What can only be worked out once every note has been read.
	const later: (() => void)[] = [];
	for (const note of sorted) readNote(note, resolve, world, later);
	later.forEach((run) => run());

	for (const { raw, line } of unusedRules(format, sorted)) {
		world.readFindings.push({ severity: 'gap', path: format.path as string, line, message: t('"{text}" doesn\'t match any note.', { text: raw }) });
	}
	return world;
}

/** Whether a note belongs in the world, or at least says it does. */
export function isStoryNote(format: Format, note: RawNote): boolean {
	const { frontmatter } = note;
	return kindOf(format, note) !== null || (frontmatter ? 'story' in frontmatter : /^story\s*:/m.test(propertiesText(note.content) ?? ''));
}

/** The closest folder that has the same name as one of these notes. */
function folderNamed<T extends { name: string }>(path: string, notes: Map<string, T>): T | undefined {
	for (const folder of foldersOf(path).reverse()) {
		const match = [...notes.values()].find(({ name }) => name.toLowerCase() === folder.toLowerCase());
		if (match) return match;
	}
	return undefined;
}

interface Field {
	/** As written in the note. */
	name: string;
	value: unknown;
}

const isBlank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Finds properties by any name this vault uses, in any case. Looks one level down too, for "stats:" with a list inside it. */
function fieldReader(format: Format, frontmatter: Record<string, unknown>): (key: string) => Field | undefined {
	const fields = new Map<string, Field>();
	const add = (from: object): void => {
		for (const [name, value] of Object.entries(from)) if (!fields.has(name.toLowerCase())) fields.set(name.toLowerCase(), { name, value });
	};
	add(frontmatter);
	for (const value of Object.values(frontmatter)) if (value && typeof value === 'object' && !Array.isArray(value)) add(value);
	return (key) => {
		const found = propertyNames(format, key).flatMap((name) => fields.get(name.toLowerCase()) ?? []);
		return found.find(({ value }) => !isBlank(value)) ?? found[0];
	};
}

/** The first sentences of a note, up to about 240 characters, without headings, lists or labels. Speech like 他说： isn't a label. */
function beginning(content: string): string {
	const text = bodyLines(content).map((line) => line.text.trim())
		.filter((line) => line && !/^(?:[-*+]\s|[|>%!<]|\d+\.\s|[*_`]*[^\s:：]{0,23}[^\s:：说道问答喊叫想写][:：])/.test(line)).join(' ')
		.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/[*_`~]+/g, '');
	return text.length > 240 ? `${text.slice(0, 240).replace(/\s+\S{0,20}$/, '')}…` : text;
}

/** "70", "70/100" and "70 (strong)" are all 70. */
function leadingNumber(text: string): number | null {
	const m = /^(-?\d+(?:\.\d+)?)\s*(?:$|[/(,;|（，；、])/.exec(text.trim());
	return m ? Number(m[1]) : null;
}

function readNote(note: RawNote, resolve: Resolve, world: World, later: (() => void)[]): void {
	const { path } = note;
	const { format } = world;
	const report = (message: string, line?: number, severity: Severity = 'problem'): void => {
		const finding: Finding = { severity, path, message };
		if (line !== undefined) finding.line = line;
		world.readFindings.push(finding);
	};

	const kind = kindOf(format, note);
	if (!note.frontmatter) {
		const written = propertiesText(note.content);
		if (written !== null && isStoryNote(format, note)) {
			report(t('The properties at the top of this note can\'t be read. Check the YAML for a missing quote or bracket.'));
			return;
		}
	}
	const fm = note.frontmatter ?? {};
	if (!kind) {
		if ('story' in fm && !ruleFor(format, note)) report(t('"story: {kind}" isn\'t a note kind. Use {kinds}.', { kind: String(fm.story ?? ''), kinds: KINDS.join(', ') }));
		return;
	}

	const base = { path, name: noteName(path) };
	const refTo = (text: string): Ref => ({ text: text.trim(), path: resolve(text.trim(), path) });
	const field = fieldReader(format, fm);
	const filled = (key: string): Field | null => {
		const found = field(key);
		return found && !isBlank(found.value) ? found : null;
	};

	// What isn't a property may be written in the text. A character's lists are read separately.
	const lists = kind === 'character' ? ['Books', 'Relationships', 'Changes'] : [];
	const written = labels(kind === 'character' || kind === 'event' ? bodyLines(note.content).filter((line) => !lists.some((heading) => isUnder(format, line, heading))) : []);
	const inText = <T>(key: string, read: (text: string) => T | null): T | null => {
		if (field(key)) return null;
		for (const name of propertyNames(format, key)) {
			const text = written.get(name.toLowerCase());
			const value = text === undefined ? null : read(text);
			if (value !== null) return value;
		}
		return null;
	};

	/** Links, or plain names that match a note. Null when any part is neither. */
	const refsFrom = (value: unknown): Ref[] | null => {
		if (typeof value !== 'string') return null;
		const linked = [...value.matchAll(new RegExp(LINK, 'g'))].map((m) => refTo(m[1] as string));
		if (linked.length > 0) return linked;
		const whole = refTo(value);
		const named = whole.path ? [whole] : value.split(/[,，、]/).map(refTo);
		return named.every((ref) => ref.path) ? named : null;
	};
	const link = (key: string): Ref | null => {
		const found = filled(key);
		if (!found) return null;
		const first = Array.isArray(found.value) ? found.value[0] : found.value;
		// A plain name with no note yet is reported by the checks, by name.
		const ref = refsFrom(first)?.[0] ?? (typeof first === 'string' && !/[[\]]/.test(first) ? refTo(first) : undefined);
		if (!ref) report(t('"{name}" should be one link in quotes, like {name}: "[[Name]]".', { name: found.name }));
		return ref ?? null;
	};
	const links = (key: string): Ref[] => {
		const found = filled(key);
		return [found?.value ?? []].flat().filter((value) => !isBlank(value)).flatMap((value) => {
			const refs = refsFrom(value);
			if (!refs) report(t('"{name}" should be a list of links in quotes, like {name}: ["[[Name]]"].', { name: found?.name ?? key }));
			return refs ?? [];
		});
	};
	const date = (key: string): StoryDate | null => {
		const found = filled(key);
		const parsed = found && parseDate(found.value);
		if (found && !parsed) report(t('"{text}" isn\'t a date. Use a year or year-month-day, like "1187" or "1187-10-02".', { text: `${found.name}: ${String(found.value)}` }));
		return parsed;
	};
	const number = (key: string): number | null => {
		const found = filled(key);
		if (!found) return null;
		const n = typeof found.value === 'number' ? found.value : leadingNumber(String(found.value));
		if (n === null) report(t('"{text}" isn\'t a number.', { text: `${found.name}: ${String(found.value)}` }));
		return n;
	};
	const yes = (key: string): boolean => {
		const found = filled(key);
		const value = String(found?.value ?? '').trim().toLowerCase();
		if (!['', 'true', 'false', 'yes', 'no', '是', '否'].includes(value)) report(t('"{text}" should be true or false.', { text: `${found?.name}: ${String(found?.value)}` }));
		return ['true', 'yes', '是'].includes(value);
	};
	const inFolderOf = <T extends { name: string; path: string }>(notes: Map<string, T>): Ref | null => {
		const found = folderNamed(path, notes);
		return found ? { text: found.name, path: found.path } : null;
	};

	switch (kind) {
		case 'format':
			return;
		case 'plane':
			world.planes.set(path, { ...base, kind });
			return;
		case 'book':
			world.books.set(path, { ...base, kind, planes: links('planes'), order: number('order'), cards: yes('cards') });
			return;
		case 'twist': {
			const body = listItems(note.content);
			const hints = HINT_KINDS.flatMap((hintKind) => itemsUnder(format, body, HINT_HEADING[hintKind])
				.flatMap((item) => readHint(hintKind, item, refTo, report) ?? []));
			world.twists.set(path, {
				...base, kind, hints,
				believed: proseUnder(format, note.content, 'Readers think'), truth: proseUnder(format, note.content, 'Truth'),
			});
			return;
		}
		case 'formulas':
			world.formulasPath ??= path;
			for (const { text, line } of itemsUnder(format, listItems(note.content), 'Formulas')) {
				const formula = readFormula(text, path, line);
				const same = formula && world.formulas.get(tidyName(formula.name));
				if (!formula) report(t('Can\'t read "{text}" under Formulas. Write it like "war = 0.5 str + 0.5 dex".', { text }), line);
				else if (same) report(t('There is already a formula called "{name}", so this one isn\'t used.', { name: same.name }), line);
				else world.formulas.set(tidyName(formula.name), formula);
			}
			return;
		case 'thread':
			world.threads.set(path, { ...base, kind, opens: link('opens'), resolves: link('resolves') });
			return;
		case 'event': {
			// A place doesn't need its own note, so plain text is fine here.
			const where = filled('place')?.value;
			const placeFrom = (value: unknown): Ref => refsFrom(value)?.[0] ?? { text: String(value).trim(), path: null };
			const oneIn = (key: string): Ref | null => inText(key, (text) => refsFrom(text)?.[0] ?? null);
			const event: StoryEvent = {
				...base, kind,
				place: where === undefined ? inText('place', placeFrom) : placeFrom(where),
				plane: link('plane') ?? oneIn('plane'), when: date('when') ?? inText('when', parseDate),
				book: link('book') ?? oneIn('book'), chapter: number('chapter') ?? inText('chapter', leadingNumber),
				characters: field('characters') ? links('characters') : inText('characters', refsFrom) ?? [],
				threads: field('threads') ? links('threads') : inText('threads', refsFrom) ?? [], about: beginning(note.content),
			};
			world.events.set(path, event);
			// The name and folder say the rest, like "The Salt Crown/Chapter 4 - The Siege". An empty property means it was left out on purpose.
			if (!field('chapter')) event.chapter ??= chapterInName(base.name);
			later.push(() => {
				if (!field('book')) event.book ??= inFolderOf(world.books);
				const planes = event.book?.path ? world.books.get(event.book.path)?.planes : undefined;
				if (!field('plane')) event.plane ??= inFolderOf(world.planes) ?? (planes?.length === 1 ? planes[0] as Ref : null);
			});
			return;
		}
		case 'character': {
			const stats: Stats = {};
			for (const stat of format.stats) {
				const value = number(stat) ?? inText(stat, leadingNumber);
				if (value !== null) stats[stat] = value;
			}
			const aliases = [filled('aliases')?.value ?? []].flat().flatMap((value) => (typeof value === 'string' ? value.split(/[,，、]/) : [value]))
				.filter((a) => !isBlank(a)).map((a) => String(a).trim());
			const body = listItems(note.content);
			const character: Character = {
				...base, kind, aliases, stats,
				home: link('home') ?? inText('home', (text) => refsFrom(text)?.[0] ?? null),
				born: date('born') ?? inText('born', parseDate), died: date('died') ?? inText('died', parseDate),
				books: [], relationships: [], changes: [],
			};
			for (const item of itemsUnder(format, body, 'Books')) {
				const parsed = readBook(item, refTo, report);
				if (parsed) character.books.push(parsed);
			}
			const unreadable: ListLine[] = [];
			for (const item of itemsUnder(format, body, 'Relationships')) {
				const parsed = readRelationship(item, refTo);
				if (parsed) character.relationships.push(parsed);
				else unreadable.push(item);
			}
			for (const item of itemsUnder(format, body, 'Changes')) {
				const parsed = readChange(item, format, refTo, report);
				if (parsed) character.changes.push(parsed);
			}
			for (const book of [...links('books'), ...links('book')]) {
				if (!character.books.some((b) => b.book.path === book.path)) character.books.push({ book, card: null, line: undefined });
			}
			const cardField = filled('card');
			const card = cardField ? parseCard(String(cardField.value)) : inText('card', parseCard);
			if (cardField && !card) report(notACard(`${cardField.name}: ${String(cardField.value)}`));
			world.characters.set(path, character);
			// The author's own sentence can stay once either note has a line that says the same.
			const writtenWith = (other: string): boolean => character.relationships.some((r) => r.other.path === other)
				|| (world.characters.get(other)?.relationships.some((r) => r.other.path === path) ?? false);
			later.push(() => {
				for (const { text, line } of unreadable) {
					const people = [...text.matchAll(new RegExp(LINK, 'g'))].map((m) => refTo(m[1] as string).path).filter((p) => p !== null);
					if (people.some(writtenWith)) continue;
					report(t('Can\'t read "{text}" under Relationships. Write it like "rival of [[Name]] (from [[Event]], until [[Event]])".', { text }), line, people.length > 0 ? 'problem' : 'gap');
				}
			});
			later.push(() => {
				if (!field('home') && !character.home) character.home = inFolderOf(world.planes);
				const folder = character.books.length === 0 && !field('books') && !field('book') ? inFolderOf(world.books) : null;
				if (folder) character.books.push({ book: folder, card: null, line: undefined });
				if (card) placeCard(world, character, card, report);
			});
			return;
		}
	}
}

export function notACard(text: string): string {
	return t('"{text}" isn\'t a card. Use codes like AS, 10H, QD, KC, Joker1 or Joker2.', { text });
}

type Report = (message: string, line?: number, severity?: Severity) => void;
type RefTo = (text: string) => Ref;

/** Puts a card written without a book in the one book that uses cards. */
function placeCard(world: World, character: Character, card: string, report: Report): void {
	const [book, second] = [...world.books.values()].filter(({ cards }) => cards);
	const there = character.books.find((b) => b.book.path === book?.path);
	const home = character.home?.path;
	// Someone from another plane or another book probably has their card in a book that isn't marked yet.
	const elsewhere = book && !there && (character.books.length > 0 || (home && book.planes.length > 0 && !book.planes.some((plane) => plane.path === home)));
	if (!book || second || elsewhere) {
		report(second ? t('Can\'t tell which book {card} is for. Put it under Books, like "[[Book]]: 9S".', { card: showCard(card) })
			: t('Can\'t tell which book {card} is for. Mark the book that uses cards with "cards: true".', { card: showCard(card) }), undefined, 'gap');
		return;
	}
	if (!there) character.books.push({ book: { text: book.name, path: book.path }, card, line: undefined });
	else if (!there.card) there.card = card;
	else if (there.card !== card) report(t('This note says {card}, but {other} under Books. Books is used.', { card: showCard(card), other: showCard(there.card) }), there.line, 'gap');
}

/** "[[Event]]: text (meaning)", "[[Book]], chapter 4: text (meaning)", or just the text when it has no place yet. */
function readHint(kind: HintKind, { text: raw, line }: ListLine, refTo: RefTo, report: Report): Hint | null {
	const m = HINT_PLACE.exec(raw);
	if (!m && HINT_WITH_CHAPTER.test(raw)) {
		report(t('Can\'t read "{text}" under {heading}. Write it like "[[Book]], chapter 4: what readers see (what it really means)".', { text: raw, heading: HINT_HEADING[kind] }), line);
		return null;
	}
	const chapter = wholeNumber(m?.[2] ?? m?.[3] ?? '');
	return { kind, at: m ? refTo(m[1] as string) : null, chapter, ...splitMeaning(m ? m[4] ?? '' : raw), line, raw };
}

/** Splits off a last part in brackets, which may have brackets of its own. */
function splitMeaning(whole: string): { text: string; meaning: string } {
	const text = whole.trim();
	if (/[)）]$/.test(text)) {
		for (let i = text.length - 1, depth = 0; i >= 0; i--) {
			if (/[)）]/.test(text[i] as string)) depth++;
			else if (/[(（]/.test(text[i] as string) && --depth === 0) return { text: text.slice(0, i).trim(), meaning: text.slice(i + 1, -1).trim() };
		}
	}
	return { text, meaning: '' };
}

function readBook({ text, line }: ListLine, refTo: RefTo, report: Report): Appearance | null {
	const m = BOOK_LINE.exec(text);
	if (!m) {
		report(t('Can\'t read "{text}" under Books. Write it like "[[Book]]: 9S".', { text }), line);
		return null;
	}
	const cardText = m[2]?.trim() ?? '';
	const card = cardText ? parseCard(cardText) : null;
	if (cardText && !card) report(notACard(cardText), line);
	return { book: refTo(m[1] as string), card, line };
}

function readRelationship({ text, line }: ListLine, refTo: RefTo): Relationship | null {
	const m = RELATIONSHIP_LINE.exec(text);
	if (!m || LINK_ANYWHERE.test(m[1] as string)) return null;
	let from: Ref | null = null;
	let until: Ref | null = null;
	for (const part of (m[3] ?? '').split(/[,，](?![^[]*\]\])/)) {
		if (!part.trim()) continue;
		const p = new RegExp(`^(from|自|从|until|直到|至|到)\\s*${LINK}$`, 'i').exec(part.trim());
		if (!p) return null;
		if (/^(?:from|自|从)$/i.test(p[1] as string)) from = refTo(p[2] as string);
		else until = refTo(p[2] as string);
	}
	return { label: (m[1] as string).trim().toLowerCase(), other: refTo(m[2] as string), from, until, line };
}

function readChange({ text, line }: ListLine, format: Format, refTo: RefTo, report: Report): Change | null {
	const m = CHANGE_LINE.exec(text);
	if (!m) {
		report(t('Can\'t read "{text}" under Changes. Write it like "[[Event]]: str 10, card KS (what happened)".', { text }), line);
		return null;
	}
	const stats: Stats = {};
	let card: string | null = null;
	for (const part of (m[2] as string).split(/[,，、]/).map((p) => p.trim()).filter(Boolean)) {
		const cardPart = /^(?:card\s+|牌\s*)(.+)$/i.exec(part);
		if (cardPart) {
			card = parseCard(cardPart[1] as string);
			if (!card) report(notACard(cardPart[1] as string), line);
			continue;
		}
		const statPart = /^(.+?)\s*([+-]?)(\d+(?:\.\d+)?)$/.exec(part);
		const word = statPart?.[1]?.toLowerCase();
		const stat = format.stats.find((s) => propertyNames(format, s).some((name) => name.toLowerCase() === word));
		if (!statPart || !stat) {
			report(t('Can\'t read "{text}" in this change. Use {stats} or card, then the new value.', { text: part, stats: listed(format.stats) }), line);
		} else if (statPart[2]) {
			report(t('"{text}" is a difference. Write the new value instead, like "{stat} 10".', { text: part, stat }), line);
		} else {
			stats[stat] = Number(statPart[3]);
		}
	}
	return { event: refTo(m[1] as string), stats, card, note: (m[3] ?? '').trim(), line };
}

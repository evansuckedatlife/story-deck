/**
 * What this vault calls things. A note marked "story: format" can say which
 * notes are characters, what the properties and headings are called, and which
 * stats there are, so notes can be read as they already are.
 */

import { t } from '../i18n';
import { BodyLine, bodyLines, foldersOf, noteName, sections, tidyHeading } from './text';
import { DEFAULT_STATS, Finding, KINDS, Kind, RawNote } from './types';

/** Every property the plugin reads, apart from the stats. */
export const PROPERTIES = [
	'aliases', 'home', 'born', 'died', 'books', 'card',
	'plane', 'when', 'place', 'book', 'chapter', 'characters', 'threads',
	'opens', 'resolves', 'planes', 'order', 'cards',
] as const;

/** Every heading the plugin reads, as it writes them. */
export const HEADINGS = [
	'Books', 'Relationships', 'Changes', 'Readers think', 'Truth', 'Reveal', 'Clues', 'False leads', 'Guesses', 'Formulas',
] as const;

/** From the most exact to the least. */
const WAYS = ['note', 'property', 'tag', 'folder'] as const;

export interface KindRule {
	kind: Kind | 'skip';
	by: (typeof WAYS)[number];
	name: string;
	/** For a property: the value it must have. */
	value: string;
	line: number;
	raw: string;
}

export interface Format {
	path: string | null;
	rules: KindRule[];
	/** The plugin's name in lower case, to what this vault calls it, as written. */
	properties: Map<string, string[]>;
	headings: Map<string, string[]>;
	stats: string[];
}

export const PLAIN_FORMAT: Format = { path: null, rules: [], properties: new Map(), headings: new Map(), stats: [...DEFAULT_STATS] };

export function isFormatNote(frontmatter: Record<string, unknown> | undefined): boolean {
	return String(frontmatter?.story ?? '').trim().toLowerCase() === 'format';
}

const bare = (text: string): string => text.replace(/[`"“”]/g, '').trim();
const names = (text: string): string[] => text.split(/[,，、]/).map(bare).filter(Boolean);

export function readFormat(notes: Iterable<RawNote>): { format: Format; findings: Finding[] } {
	const found = [...notes].filter((note) => isFormatNote(note.frontmatter)).sort((a, b) => (a.path < b.path ? -1 : 1));
	const [note, ...others] = found;
	if (!note) return { format: PLAIN_FORMAT, findings: [] };

	const { path } = note;
	const findings: Finding[] = others.map((other) => ({
		severity: 'problem', path: other.path, message: t('{path} already sets the format, so this note isn\'t used.', { path }),
	}));
	const report = (message: string, line: number): void => void findings.push({ severity: 'problem', path, line, message });
	const format: Format = { path, rules: [], properties: new Map(), headings: new Map(), stats: [] };
	const body = sections(note.content);

	for (const { text, line } of body.get('notes') ?? []) {
		const m = /^\W*(\w+)\W*?[:：]\s*(note|property|tag|folder)s?\b\s*[:：]?\s*(.+)$/i.exec(text);
		const kind = m?.[1]?.toLowerCase() as Kind | 'skip' | undefined;
		const by = m?.[2]?.toLowerCase() as KindRule['by'] | undefined;
		const [name = '', value = ''] = by === 'property' ? bare(m?.[3] ?? '').split(/\s*[=:：]\s*/, 2) : [bare(m?.[3] ?? '')];
		if (!kind || !by || !name || (kind !== 'skip' && !KINDS.includes(kind)) || (by === 'property' && !value)) {
			report(t('Can\'t read "{text}" under Notes. Write it like "character: folder Characters", "character: tag #character" or "character: property type = character".', { text }), line);
			continue;
		}
		const tidy = { note: noteName(name.replace(/^\[\[|\]\]$/g, '')), property: name, tag: name.replace(/^#/, ''), folder: name.replace(/^\/+|\/+$/g, '') }[by];
		format.rules.push({ kind, by, name: tidy, value, line, raw: text });
	}

	const pair = (text: string): [string, string[]] => {
		const at = text.search(/[:：]/);
		return at < 0 ? [tidyHeading(bare(text)), []] : [tidyHeading(bare(text.slice(0, at))), names(text.slice(at + 1))];
	};
	const add = (map: Map<string, string[]>, key: string, given: string[]): void => void map.set(key, [...(map.get(key) ?? []), ...given]);
	for (const { text, line } of body.get('stats') ?? []) {
		const [stat, given] = pair(text);
		if (!/^[\p{L}_][\p{L}\p{N}_]*(?: [\p{L}_][\p{L}\p{N}_]*)*$/u.test(stat)) report(t('"{name}" can\'t be a stat\'s name. Use letters, and start each word with one.', { name: stat || text }), line);
		else if (!format.stats.includes(stat)) {
			format.stats.push(stat);
			add(format.properties, stat, given);
		}
	}
	if (format.stats.length === 0) format.stats = [...DEFAULT_STATS];

	const known: string[] = [...PROPERTIES, ...format.stats];
	for (const { text, line } of body.get('properties') ?? []) {
		const [key, given] = pair(text);
		if (known.includes(key)) add(format.properties, key, given);
		else report(t('"{name}" isn\'t a property Story Deck uses. Use {names}.', { name: key, names: known.join(', ') }), line);
	}
	for (const { text, line } of body.get('headings') ?? []) {
		const [key, given] = pair(text);
		if (HEADINGS.some((heading) => heading.toLowerCase() === key)) add(format.headings, key, given);
		else report(t('"{name}" isn\'t a heading Story Deck uses. Use {names}.', { name: key, names: HEADINGS.join(', ') }), line);
	}
	return { format, findings };
}

/** How well a rule fits a note. Null when it doesn't, and a higher number is a closer fit. */
function fit(rule: KindRule, note: Pick<RawNote, 'path' | 'frontmatter' | 'tags'>): number | null {
	const name = rule.name.toLowerCase();
	switch (rule.by) {
		case 'note': return noteName(note.path).toLowerCase() === name ? 4000 : null;
		case 'property': {
			const key = Object.keys(note.frontmatter ?? {}).find((k) => k.toLowerCase() === name);
			const value = key === undefined ? [] : [note.frontmatter?.[key]].flat();
			return value.some((v) => String(v).replace(/[[\]]/g, '').trim().toLowerCase() === rule.value.toLowerCase()) ? 3000 : null;
		}
		case 'tag': return (note.tags ?? []).some((tag) => `${tag.replace(/^#/, '').toLowerCase()}/`.startsWith(`${name}/`)) ? 2000 : null;
		case 'folder': {
			const folders = foldersOf(note.path).map((f) => f.toLowerCase());
			const wanted = name.split('/');
			// The folder can be anywhere in the vault. A longer path fits best, then the deepest folder.
			for (let i = folders.length - wanted.length; i >= 0; i--) {
				if (wanted.every((f, n) => folders[i + n] === f)) return wanted.length * 100 + i;
			}
			return null;
		}
	}
}

/** Rules that no note fits, which usually means a misspelt name. */
export function unusedRules(format: Format, notes: RawNote[]): KindRule[] {
	return format.rules.filter((rule) => rule.kind !== 'skip' && !notes.some((note) => fit(rule, note) !== null));
}

/** The rule that decides what a note is. */
export function ruleFor(format: Format, note: Pick<RawNote, 'path' | 'frontmatter' | 'tags'>): KindRule | null {
	const best = (...ways: KindRule['by'][]): KindRule | null => {
		let found: { rule: KindRule; score: number } | null = null;
		for (const rule of format.rules) {
			const score = ways.includes(rule.by) ? fit(rule, note) : null;
			if (score !== null && (!found || score > found.score || (score === found.score && rule.kind === 'skip'))) found = { rule, score };
		}
		return found?.rule ?? null;
	};
	const byNote = best('note');
	if (byNote) return byNote;
	const [property, tag, folder] = [best('property'), best('tag'), best('folder')];
	// Templates often have the same tags as real notes, so leaving something out comes first.
	return [property, tag, folder].find((rule) => rule?.kind === 'skip') ?? property ?? tag ?? folder;
}

/** What a note is. Its own "story:" property comes first. Null when it isn't a story note. */
export function kindOf(format: Format, note: Pick<RawNote, 'path' | 'frontmatter' | 'tags'>): Kind | null {
	const own = String(note.frontmatter?.story ?? '').trim().toLowerCase() as Kind;
	if (KINDS.includes(own)) return own;
	const kind = ruleFor(format, note)?.kind;
	return kind && kind !== 'skip' ? kind : null;
}

/** Everything a property may be called here, starting with the name new notes get. */
export function propertyNames(format: Format, key: string): string[] {
	return [...(format.properties.get(key) ?? []), key];
}

export function headingNames(format: Format, heading: string): string[] {
	return [...(format.headings.get(heading.toLowerCase()) ?? []), heading];
}

/**
 * Whether a line is under one of the plugin's headings, whatever this vault
 * calls it. Other headings can come between, like "Chapter 4" inside "Clues".
 */
export function isUnder(format: Format, { inside }: BodyLine, heading: string): boolean {
	for (let i = inside.length - 1; i >= 0; i--) {
		const used = HEADINGS.filter((known) => headingNames(format, known).some((name) => tidyHeading(name) === inside[i]));
		if (used.length > 0) return used.some((known) => known === heading);
	}
	return false;
}

export function itemsUnder(format: Format, items: BodyLine[], heading: string): BodyLine[] {
	return items.filter((item) => isUnder(format, item, heading));
}

/** Everything written under a heading, list or not, as one line of text. */
export function proseUnder(format: Format, content: string, heading: string): string {
	return bodyLines(content).filter((line) => isUnder(format, line, heading))
		.map(({ text }) => text.replace(/^\s*(?:[-*+>]\s+)?/, '').trim()).filter(Boolean).join(' ');
}

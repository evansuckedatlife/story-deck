/** Reading a note's text. */

export interface ListLine {
	text: string;
	line: number;
}

/** Every line below the properties, outside code blocks, with the heading it is under. */
export interface BodyLine extends ListLine {
	/** The headings it is inside, tidied, with the nearest one last. */
	inside: string[];
}

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;

/** The start of a list item, with its checkbox if it has one. */
export const BULLET = '\\s*[-*+]\\s+(?:\\[.\\]\\s+)?';
const ITEM = new RegExp(`^${BULLET}(.*\\S)\\s*$`);

/** A heading's words in lower case, without bold, emoji or a colon. Null when the line isn't a heading. */
export function headingOn(line: string): string | null {
	const m = HEADING.exec(line);
	return m ? tidyHeading(m[1] as string) : null;
}

export function tidyHeading(text: string): string {
	return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').replace(/\s+/g, ' ').toLowerCase();
}

/** Every line below the properties and outside code blocks. A heading comes with its tidied name. */
export function outline(content: string): (ListLine & { heading: string | null })[] {
	const found: (ListLine & { heading: string | null })[] = [];
	const lines = content.split(/\r?\n/);
	let fence = false;
	let i = 0;
	if (lines[0]?.trim() === '---') {
		const end = lines.findIndex((l, n) => n > 0 && l.trim() === '---');
		if (end > 0) i = end + 1;
	}
	for (; i < lines.length; i++) {
		const text = lines[i] as string;
		const edge = /^\s*(```|~~~)/.test(text);
		if (edge) fence = !fence;
		if (fence || edge) continue;
		found.push({ text, line: i, heading: headingOn(text) });
	}
	return found;
}

export function bodyLines(content: string): BodyLine[] {
	const found: BodyLine[] = [];
	let open: { level: number; name: string }[] = [];
	for (const { text, line, heading } of outline(content)) {
		if (heading === null) {
			found.push({ text, line, inside: open.map(({ name }) => name) });
			continue;
		}
		const level = text.search(/[^#]/);
		open = [...open.filter((outer) => outer.level < level), { level, name: heading }];
	}
	return found;
}

/** How far a line is indented. A tab counts as four spaces. */
export function indentOf(line: string): number {
	return (/^\s*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length;
}

/** Every list item. What is nested under an item is the author's own note about it, so it is left out. */
export function listItems(content: string): BodyLine[] {
	const found: BodyLine[] = [];
	let margin = Infinity;
	let last = '';
	for (const { text, line, inside } of bodyLines(content)) {
		const key = inside.join('\n');
		if (key !== last) margin = Infinity;
		last = key;
		const item = ITEM.exec(text);
		if (!item) {
			// A paragraph at the margin ends the list, so the next one can start at any depth.
			if (text.trim() && indentOf(text) === 0) margin = Infinity;
			continue;
		}
		if (indentOf(text) > margin) continue;
		margin = indentOf(text);
		found.push({ text: item[1] as string, line, inside });
	}
	return found;
}

/** List items by the nearest heading, tidied. */
export function sections(content: string): Map<string, ListLine[]> {
	const found = new Map<string, ListLine[]>();
	for (const { text, line, inside } of listItems(content)) {
		const under = inside[inside.length - 1];
		if (under) found.set(under, [...(found.get(under) ?? []), { text, line }]);
	}
	return found;
}

/** The properties block as text, or null when the note has none. */
export function propertiesText(content: string): string | null {
	const block = /^---\r?\n([\s\S]*?)(?:\r?\n---|$)/.exec(content)?.[1];
	return block !== undefined && /^[^\s#:][^:\n]*:/m.test(block) ? block : null;
}

export function noteName(path: string): string {
	return (path.split('/').pop() as string).replace(/\.md$/i, '');
}

/** The folders a note is in, from the top. */
export function foldersOf(path: string): string[] {
	return path.split('/').slice(0, -1);
}

const DIGITS = '零一二三四五六七八九';

/** "12", "十二", "二十" and "一百零三" as numbers. Null for anything else. */
export function wholeNumber(text: string): number | null {
	if (/^\d+$/.test(text)) return Number(text);
	const m = /^(?:([一二三四五六七八九])百零?)?(?:([一二三四五六七八九])?(十))?([一二三四五六七八九])?$/.exec(text.replace(/〇/g, '零').replace(/两/g, '二'));
	if (!m || !text) return null;
	const digit = (part: string | undefined): number => (part ? DIGITS.indexOf(part) : 0);
	return digit(m[1]) * 100 + (m[3] ? (digit(m[2]) || 1) * 10 : 0) + digit(m[4]);
}

/** The chapter a note's name begins with, like "Chapter 4 - The Siege" or "第四章 围城". */
export function chapterInName(name: string): number | null {
	const m = /^(?:chapter|ch\.?)\s*(\d+)\b/i.exec(name) ?? /^第\s*([\d零〇一二两三四五六七八九十百]+)\s*[章回]/.exec(name);
	return m ? wholeNumber(m[1] as string) : null;
}

/** "The Siege" for "Chapter 4 - The Siege". For places that already show the chapter. */
export function withoutChapter(name: string): string {
	if (chapterInName(name) === null) return name;
	return name.replace(/^(?:chapter|ch\.?)\s*\d+|^第\s*[\d零〇一二两三四五六七八九十百]+\s*[章回]/i, '').replace(/^[\s\-–—:：.,，、_]+/, '') || name;
}

const NAME = '[\\p{L}][\\p{L}\\p{N} _.\'’&-]{0,40}?';
const MARKS = '[\\s*_`>+-]*';
const LABELLED = new RegExp(`^${MARKS}(${NAME})[\\s*_\`]*(?:::?|：|=)[\\s*_\`]*(.*?)[\\s*_\`]*$`, 'u');
const WORD_AND_NUMBER = new RegExp(`^${MARKS}(?:([\\p{L}]+)[\\s*_\`]+|([\\p{L}]*\\p{Script=Han}))(\\d+(?:\\.\\d+)?)[\\s*_\`]*$`, 'u');

/**
 * Values written in the text, keyed by lower-case label: "**STR:** 70",
 * "Born: 1160", "str 70 | dex 45", or a table. The first one written is kept.
 */
export function labels(lines: { text: string }[]): Map<string, string> {
	const found = new Map<string, string>();
	const add = (label: string | undefined, value: string | undefined): void => {
		const key = label?.replace(/[*_`]/g, '').trim().toLowerCase();
		const tidy = value?.trim();
		if (key && tidy && !found.has(key)) found.set(key, tidy);
	};
	const cells = (text: string | undefined): string[] => {
		if (!text || !/^\s*\|.*\|\s*$/.test(text)) return [];
		// A link with its own text has an escaped bar inside a table.
		return text.trim().slice(1, -1).replace(/\\\|/g, '\n').split('|').map((cell) => cell.replace(/\n/g, '|').replace(/^[\s*_`]+|[\s*_`]+$/g, ''));
	};
	const isRule = (text: string | undefined): boolean => /^\s*\|[\s:|-]+\|\s*$/.test(text ?? '');
	lines.forEach(({ text }, i) => {
		const row = cells(text);
		if (row.length > 0) {
			if (isRule(text)) return;
			// Names across the top and values below, or a name and its value on each row.
			if (isRule(lines[i + 1]?.text)) cells(lines[i + 2]?.text).forEach((value, n) => add(row[n], value));
			else add(row[0], row[1]);
			return;
		}
		const whole = LABELLED.exec(text);
		if (whole) add(whole[1], whole[2]);
		// Commas, semicolons and full stops, but not the point in "70.5".
		const parts = text.split(/[|,;•·，；、。]|[.!?](?=\s|$)/);
		for (const part of parts) {
			const pair = parts.length > 1 ? LABELLED.exec(part) : null;
			if (pair) {
				add(pair[1], pair[2]);
				continue;
			}
			// "str 70", or "力量70" without a space.
			const m = WORD_AND_NUMBER.exec(part);
			if (m) add(m[1] ?? m[2], m[3]);
		}
	});
	return found;
}

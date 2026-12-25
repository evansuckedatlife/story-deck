/** Edits to a note's text. Everything outside the edited line is returned byte for byte. */

import { BULLET, indentOf, listItems, outline, tidyHeading } from './text';
import { parseCard } from './types';

function eolOf(content: string): string {
	return content.includes('\r\n') ? '\r\n' : '\n';
}

/** The line after a list item and everything nested under it. */
function endOf(lines: string[], line: number): number {
	const margin = indentOf(lines[line] as string);
	let end = line + 1;
	while (end < lines.length && (lines[end] as string).trim() && indentOf(lines[end] as string) > margin) end++;
	return end;
}

/**
 * Adds a list item at the end of the section with any of these headings, with
 * `nested` lines under it. If there isn't one, it is created with the first
 * heading.
 */
export function addListItem(content: string, headings: string[], item: string, nested: string[] = []): string {
	const eol = eolOf(content);
	const added = [`- ${item}`, ...nested];
	const lines = content.split('\n');
	const wanted = headings.map(tidyHeading);
	const titles = outline(content).filter(({ heading }) => heading !== null);
	const start = titles.find(({ heading }) => wanted.includes(heading as string))?.line;

	if (start === undefined) {
		const gap = content === '' || content.endsWith('\n') ? '' : eol;
		return `${content}${gap}## ${headings[0]}${eol}${added.join(eol)}${eol}`;
	}

	const end = titles.find(({ line }) => line > start)?.line ?? lines.length;
	// Go after the last list item, or straight under the heading when there is none.
	const last = listItems(content).filter(({ line }) => line > start && line < end).pop();
	const at = last ? endOf(lines, last.line) : start + 1;
	if (at === lines.length) return `${content}${eol}${added.join(eol)}${eol}`;
	lines.splice(at, 0, ...added.map((text) => text + (eol === '\r\n' ? '\r' : '')));
	return lines.join('\n');
}

const BOOK_ITEM = new RegExp(`^(${BULLET}\\[\\[([^\\]|#]+)[^\\]]*\\]\\])\\s*(?::\\s*(.*?))?\\s*$`);

/**
 * Sets the card on an existing "Books" line. Returns null when that line no
 * longer reads as expected, so a stale screen can't overwrite a newer edit.
 */
export function setCardOnLine(content: string, line: number, bookLink: string, card: string): string | null {
	const lines = content.split('\n');
	const current = lines[line];
	if (current === undefined) return null;
	const cr = current.endsWith('\r') ? '\r' : '';
	const m = BOOK_ITEM.exec(current);
	if (!m || (m[2] as string).trim() !== bookLink) return null;
	if (m[3] && !parseCard(m[3])) return null;
	lines[line] = `${m[1]}: ${card}${cr}`;
	return lines.join('\n');
}

const ITEM = new RegExp(`^(${BULLET})(.*\\S)(\\s*)$`);

/** Replaces the list item on `line`. Returns null when the line no longer says what it did. */
export function replaceItem(content: string, line: number, expected: string, item: string): string | null {
	const lines = content.split('\n');
	const m = ITEM.exec(lines[line] ?? '');
	if (!m || m[2] !== expected) return null;
	lines[line] = `${m[1]}${item}${m[3]}`;
	return lines.join('\n');
}

/** Takes out the list item on `line`, with what is nested under it. Returns null when the line no longer says what it did. */
export function takeItem(content: string, line: number, expected: string): { rest: string; nested: string[] } | null {
	const lines = content.split('\n');
	if (ITEM.exec(lines[line] ?? '')?.[2] !== expected) return null;
	const [, ...nested] = lines.splice(line, endOf(lines, line) - line);
	return { rest: lines.join('\n'), nested: nested.map((text) => text.trimEnd()) };
}

/**
 * Adds a list item next to the item on `line`, which must still link to
 * `anchorLink`. Returns null when it doesn't.
 */
export function addItemBeside(
	content: string, line: number, anchorLink: string, item: string, where: 'before' | 'after',
): string | null {
	const lines = content.split('\n');
	const anchor = lines[line];
	if (anchor === undefined || !/^\s*[-*+]\s/.test(anchor) || !anchor.includes(`[[${anchorLink}`)) return null;
	const cr = eolOf(content) === '\r\n' ? '\r' : '';
	const at = where === 'before' ? line : endOf(lines, line);
	if (at === lines.length) {
		lines[at - 1] += cr;
		lines.push(`- ${item}`);
	} else {
		lines.splice(at, 0, `- ${item}${cr}`);
	}
	return lines.join('\n');
}

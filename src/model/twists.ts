/** Foreshadowing: where readers meet each clue, false lead and reveal, in the order they read. */

import { t } from '../i18n';
import { PlotColumn, chapterColumns } from './story';
import { Book, Hint, Twist, World } from './types';

/** A chapter of a book. Without a chapter, it is somewhere in the book. */
export type ReadingPlace = PlotColumn;

/** Where readers meet a hint. Null when it has no place yet, or its event isn't in a book. */
export function readingPlace(world: World, hint: Hint): ReadingPlace | null {
	const path = hint.at?.path;
	const event = path ? world.events.get(path) : undefined;
	const book = world.books.get((event ? event.book?.path : path) ?? '');
	return book ? { book, chapter: event ? event.chapter : hint.chapter } : null;
}

/** Which one readers reach first. Null when the notes don't say: no chapter, or books without an order. */
export function compareReading(a: ReadingPlace, b: ReadingPlace): number | null {
	if (a.book.path === b.book.path) return a.chapter === null || b.chapter === null ? null : Math.sign(a.chapter - b.chapter);
	const [x, y] = [a.book.order, b.book.order];
	return x === null || y === null || x === y ? null : Math.sign(x - y);
}

export function chapterName(chapter: number | null): string {
	return chapter === null ? t('No chapter') : t('Chapter {chapter}', { chapter });
}

export function showPlace({ book, chapter }: ReadingPlace): string {
	return chapter === null ? book.name : t('chapter {chapter} of {book}', { chapter, book: book.name });
}

export function revealOf(twist: Twist): Hint | undefined {
	return twist.hints.find((hint) => hint.kind === 'reveal');
}

/** Text with links shown as the words they stand for. */
export function plainText(text: string): string {
	return text.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, name: string, alias?: string) => alias || name);
}

export interface ReaderView {
	knows: boolean;
	clues: number;
	falseLeads: number;
	/** The latest guess. Empty until the first one. */
	guess: string;
}

/** What readers have been shown by the end of a chapter. */
export function readerSees(world: World, twist: Twist, upTo: ReadingPlace): ReaderView {
	const seen = twist.hints.flatMap((hint) => {
		const place = readingPlace(world, hint);
		const order = place ? compareReading(place, upTo) : null;
		return place && order !== null && order <= 0 ? [{ hint, place }] : [];
	});
	const of = (kind: Hint['kind']) => seen.filter(({ hint }) => hint.kind === kind);
	const last = of('guess').sort((a, b) => compareReading(a.place, b.place) ?? 0).pop();
	return { knows: of('reveal').length > 0, clues: of('clue').length, falseLeads: of('false lead').length, guess: last?.hint.text ?? '' };
}

export interface TwistRow {
	twist: Twist;
	/** Hints that have no place in a book yet. */
	loose: Hint[];
	cells: Hint[][];
	/** How many of its hints are in books that aren't shown. */
	elsewhere: number;
}

/**
 * Twists against chapters, like the plot grid. One book leaves out twists that
 * begin and end in other books, but keeps one that passes over it in silence.
 */
export function twistGrid(world: World, books: Book[]): { columns: PlotColumn[]; rows: TwistRow[] } {
	const placed = new Map([...world.twists.values()].map((twist) =>
		[twist, twist.hints.map((hint) => ({ hint, place: readingPlace(world, hint) }))] as const));
	const everywhere = [...placed.values()].flat();
	const columns = chapterColumns(books, (book) => [
		...everywhere.flatMap(({ place }) => (place?.book === book ? [place.chapter] : [])),
		...(books.length === 1 ? [...world.events.values()].flatMap((e) => (e.book?.path === book.path && e.chapter !== null ? [e.chapter] : [])) : []),
	]);

	const only = books.length === 1 ? books[0] : undefined;
	const passes = (places: ReadingPlace[]): boolean => {
		if (!only || places.length === 0 || places.some((place) => place.book === only)) return true;
		const sides = places.map((place) => compareReading(place, { book: only, chapter: null }));
		return sides.includes(-1) && sides.includes(1);
	};
	const rows = [...placed].flatMap(([twist, hints]): TwistRow[] => {
		if (!passes(hints.flatMap(({ place }) => place ?? []))) return [];
		const cells = columns.map(({ book, chapter }) =>
			hints.filter(({ place }) => place?.book === book && place.chapter === chapter).map(({ hint }) => hint));
		const loose = hints.filter(({ place }) => !place).map(({ hint }) => hint);
		return [{ twist, loose, cells, elsewhere: hints.length - loose.length - cells.flat().length }];
	});
	const first = (row: TwistRow): number => {
		const i = row.cells.findIndex((cell) => cell.length > 0);
		return i < 0 ? columns.length : i;
	};
	rows.sort((a, b) => first(a) - first(b) || (a.twist.name < b.twist.name ? -1 : 1));
	return { columns, rows };
}

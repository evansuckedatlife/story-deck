/** What the views draw: story order, relationships, the connections map and the plot grid. */

import { Moment, booksOf, happenedBy, isDeadAt, stateAt } from './state';
import {
	Book, Character, Plane, Ref, Relationship, Rules, StoryDate, StoryEvent, Suit, Thread, World, ranks, suitOf,
} from './types';

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function showDate(date: StoryDate): string {
	return date.map((part, i) => (i === 0 ? String(part) : String(part).padStart(2, '0'))).join('-');
}

/** Dated events first and in date order, then undated ones by book and chapter. */
export function compareEvents(world: World, a: StoryEvent, b: StoryEvent): number {
	const key = (e: StoryEvent): number[] => [
		e.when ? 0 : 1, e.when?.[0] ?? 0, e.when?.[1] ?? 0, e.when?.[2] ?? 0,
		(e.book?.path ? world.books.get(e.book.path)?.order : null) ?? Infinity, e.chapter ?? Infinity,
	];
	const ka = key(a);
	const kb = key(b);
	for (let i = 0; i < ka.length; i++) {
		if (ka[i] !== kb[i]) return (ka[i] as number) < (kb[i] as number) ? -1 : 1;
	}
	return byName(a, b);
}

/** Events in story order, one lane per plane. Events without a plane come last. */
export function lanes(world: World, events: Iterable<StoryEvent> = world.events.values()): { plane: Plane | null; events: StoryEvent[] }[] {
	const groups = new Map<Plane | null, StoryEvent[]>([...world.planes.values()].sort(byName).map((p) => [p, []]));
	for (const event of events) {
		const plane = (event.plane?.path ? world.planes.get(event.plane.path) : undefined) ?? null;
		groups.set(plane, [...(groups.get(plane) ?? []), event]);
	}
	return [...groups].filter(([, list]) => list.length > 0)
		.map(([plane, list]) => ({ plane, events: list.sort((a, b) => compareEvents(world, a, b)) }));
}

export function sortedBooks(world: World): Book[] {
	return [...world.books.values()].sort((a, b) => {
		const [x, y] = [a.order ?? Infinity, b.order ?? Infinity];
		return x === y ? byName(a, b) : x - y;
	});
}

/* ---------- Relationships ---------- */

export type RelationshipTime = 'now' | 'past' | 'later' | 'unknown';

export function relationshipTime(world: World, rel: Relationship, moment: Moment): RelationshipTime {
	if (moment === 'start') return rel.from ? 'later' : 'now';
	if (moment === 'end') return rel.until ? 'past' : 'now';
	const happened = (ref: Ref | null): boolean | null => {
		const event = ref?.path ? world.events.get(ref.path) : undefined;
		return event ? happenedBy(event, moment) : null;
	};
	if (rel.until && happened(rel.until)) return 'past';
	if (rel.from && happened(rel.from) === false) return 'later';
	return (rel.from && happened(rel.from) === null) || (rel.until && happened(rel.until) === null) ? 'unknown' : 'now';
}

export interface RelationshipView {
	/** Reads as "label other", or "other label this character" when `reversed`. */
	label: string;
	reversed: boolean;
	other: Character;
	time: RelationshipTime;
	from: Ref | null;
	until: Ref | null;
}

const inverseOf = (rules: Rules, label: string): string[] =>
	rules.inverses.flatMap(([a, b]) => (a === label ? [b] : b === label ? [a] : []));

/** A character's relationships, wherever they are written. One written on both sides is listed once. */
export function relationshipsOf(world: World, rules: Rules, character: Character, moment: Moment): RelationshipView[] {
	const views: RelationshipView[] = [];
	for (const rel of character.relationships) {
		const other = rel.other.path ? world.characters.get(rel.other.path) : undefined;
		if (other) {
			views.push({ label: rel.label, reversed: false, other, time: relationshipTime(world, rel, moment), from: rel.from, until: rel.until });
		}
	}
	for (const other of world.characters.values()) {
		if (other === character) continue;
		for (const rel of other.relationships) {
			if (rel.other.path !== character.path) continue;
			const inverses = inverseOf(rules, rel.label);
			const time = relationshipTime(world, rel, moment);
			if (views.some((v) => v.other === other && v.time === time && inverses.includes(v.label))) continue;
			const label = inverses.includes(rel.label) ? rel.label : inverses[0];
			views.push({ label: label ?? rel.label, reversed: label === undefined, other, time, from: rel.from, until: rel.until });
		}
	}
	const order: Record<RelationshipTime, number> = { now: 0, unknown: 1, later: 2, past: 3 };
	return views.sort((a, b) => order[a.time] - order[b.time] || byName(a.other, b.other));
}

/* ---------- Connections map ---------- */

/** Every plane a character belongs to or appears in. */
export function planesOf(world: World): Map<string, Set<string>> {
	const planes = new Map<string, Set<string>>();
	for (const c of world.characters.values()) {
		const set = new Set<string>();
		if (c.home?.path) set.add(c.home.path);
		for (const change of c.changes) {
			const plane = change.event.path ? world.events.get(change.event.path)?.plane?.path : undefined;
			if (plane) set.add(plane);
		}
		planes.set(c.path, set);
	}
	for (const event of world.events.values()) {
		if (!event.plane?.path) continue;
		for (const ref of event.characters) if (ref.path) planes.get(ref.path)?.add(event.plane.path);
	}
	return planes;
}

export interface GraphNode {
	character: Character;
	card: string | null;
	suit: Suit | null;
	/** 0 for the least important rank or no card, 1 for the most important. */
	weight: number;
	home: Plane | null;
	crossesPlanes: boolean;
	severalBooks: boolean;
	dead: boolean;
}

export interface GraphEdge {
	source: string;
	target: string;
	label: string;
	oneWay: boolean;
	/** False when the notes don't say whether this holds at the moment. */
	certain: boolean;
}

export interface GraphFilter {
	book: string | null;
	plane: string | null;
	moment: Moment;
}

export function buildGraph(world: World, rules: Rules, aceHigh: boolean, filter: GraphFilter): { nodes: GraphNode[]; edges: GraphEdge[] } {
	const { book, plane, moment } = filter;
	const order = ranks(aceHigh);
	const planes = planesOf(world);
	const nodes = new Map<string, GraphNode>();
	for (const c of [...world.characters.values()].sort(byName)) {
		const mine = planes.get(c.path) ?? new Set<string>();
		const books = booksOf(world, c);
		if (book && !books.has(book)) continue;
		if (plane && !mine.has(plane)) continue;
		const { cards } = stateAt(world, c, moment);
		const card = (book ? cards.get(book) : [...cards.values()][0]) ?? null;
		const rank = card ? order.indexOf(card.slice(0, -1)) : -1;
		nodes.set(c.path, {
			character: c, card, suit: card ? suitOf(card) : null,
			weight: rank >= 0 ? 1 - rank / (order.length - 1) : card ? 0.5 : 0,
			home: (c.home?.path ? world.planes.get(c.home.path) : undefined) ?? null,
			crossesPlanes: mine.size > 1,
			severalBooks: books.size > 1,
			dead: isDeadAt(world, c, moment),
		});
	}

	const edges: GraphEdge[] = [];
	const seen = new Set<string>();
	for (const { character } of nodes.values()) {
		for (const rel of character.relationships) {
			const target = rel.other.path;
			if (!target || !nodes.has(target)) continue;
			const time = relationshipTime(world, rel, moment);
			if (time === 'past' || time === 'later') continue;
			const inverses = inverseOf(rules, rel.label);
			const key = (from: string, label: string, to: string): string => `${from}\n${label}\n${to}`;
			if (seen.has(key(character.path, rel.label, target))) continue;
			seen.add(key(character.path, rel.label, target));
			for (const label of inverses) seen.add(key(target, label, character.path));
			edges.push({
				source: character.path, target, label: rel.label,
				oneWay: !inverses.includes(rel.label), certain: time === 'now',
			});
		}
	}
	return { nodes: [...nodes.values()], edges };
}

export interface Box {
	w: number;
	h: number;
}

export interface Point {
	x: number;
	y: number;
}

/** Brings points as close together as they can be while a cell centred on each stays clear of the others. */
export function settle(points: Point[], cell: Box): Point[] {
	const span = (values: number[]): number => Math.max(...values) - Math.min(...values) || 1;
	const spread = span(points.map((p) => p.x)) * span(points.map((p) => p.y));
	// Either the smallest scale with no overlap, or cells filling 60% of the space and then pushed apart.
	let clear = 0;
	points.forEach((a, i) => points.slice(i + 1).forEach((b) => {
		clear = Math.max(clear, Math.min(cell.w / Math.abs(a.x - b.x), cell.h / Math.abs(a.y - b.y)));
	}));
	const scale = Math.min(clear, Math.sqrt((points.length * cell.w * cell.h) / 0.6 / spread));
	const placed = points.map((p) => ({ x: p.x * scale, y: p.y * scale }));
	for (let round = 0, moved = true; moved && round < 400; round++) {
		moved = false;
		placed.forEach((a, i) => {
			for (const b of placed.slice(i + 1)) {
				const x = cell.w - Math.abs(a.x - b.x);
				const y = cell.h - Math.abs(a.y - b.y);
				if (x <= 0.5 || y <= 0.5) continue;
				moved = true;
				const key = x / cell.w < y / cell.h ? 'x' : 'y';
				const push = (key === 'x' ? x : y) / 2 * (a[key] <= b[key] ? 1 : -1);
				a[key] -= push;
				b[key] += push;
			}
		});
	}
	return placed;
}

/** Top left corners for boxes stacked in columns, using the number of columns that fills `area` best. */
export function packBoxes(boxes: Box[], area: Box, gap: number): Point[] {
	let best: Point[] = [];
	let bestZoom = -1;
	for (let count = 1; count <= boxes.length; count++) {
		const columns = Array.from({ length: count }, () => ({ w: 0, h: 0 }));
		const spots = boxes.map((box) => {
			const column = columns.reduce((a, b) => (b.h < a.h ? b : a));
			const y = column.h;
			column.w = Math.max(column.w, box.w);
			column.h += box.h + gap;
			return { column, y };
		});
		const left = (column: Box): number => columns.slice(0, columns.indexOf(column)).reduce((x, c) => x + c.w + gap, 0);
		const last = columns[count - 1] as Box;
		const zoom = Math.min(area.w / (left(last) + last.w), area.h / (Math.max(...columns.map((c) => c.h)) - gap));
		if (zoom > bestZoom) [best, bestZoom] = [spots.map(({ column, y }) => ({ x: left(column), y })), zoom];
	}
	return best;
}

/* ---------- Plot grid ---------- */

export interface PlotColumn {
	book: Book;
	/** Null for events in the book that have no chapter yet. */
	chapter: number | null;
}

export interface PlotRow {
	/** Null for events that belong to no plotline. */
	thread: Thread | null;
	cells: StoryEvent[][];
}

/**
 * One book shows every chapter and one spare to add to. Several books show
 * only the chapters in use, and at least one column each.
 */
export function chapterColumns(books: Book[], chaptersIn: (book: Book) => (number | null)[]): PlotColumn[] {
	return books.flatMap((book) => {
		const inUse = chaptersIn(book);
		const chapters = new Set(inUse.filter((chapter) => chapter !== null));
		const count = books.length === 1 ? Math.max(5, ...[...chapters].map((chapter) => chapter + 1)) : 0;
		for (let chapter = 1; chapter <= count; chapter++) chapters.add(chapter);
		const columns: PlotColumn[] = [...chapters].sort((a, b) => a - b).map((chapter) => ({ book, chapter }));
		if (inUse.includes(null) || columns.length === 0) columns.push({ book, chapter: null });
		return columns;
	});
}

/** Plotlines that only run through other books are left out. */
export function plotGrid(world: World, books: Book[]): { columns: PlotColumn[]; rows: PlotRow[] } {
	const inBook = new Map<string, StoryEvent[]>(books.map((b) => [b.path, []]));
	for (const event of world.events.values()) if (event.book?.path) inBook.get(event.book.path)?.push(event);
	const columns = chapterColumns(books, (book) => (inBook.get(book.path) as StoryEvent[]).map((e) => e.chapter));

	const shown = [...inBook.values()].flat().sort((a, b) => compareEvents(world, a, b));
	const cellsFor = (events: StoryEvent[]): StoryEvent[][] =>
		columns.map(({ book, chapter }) => events.filter((e) => e.book?.path === book.path && e.chapter === chapter));
	/** An event belongs to a plotline if either note says so. */
	const members = new Map<string, Set<string>>([...world.threads.values()].map((t) =>
		[t.path, new Set([t.opens?.path, t.resolves?.path].filter((path) => path != null))]));
	for (const e of world.events.values()) for (const ref of e.threads) if (ref.path) members.get(ref.path)?.add(e.path);
	const inOtherBook = (path: string): boolean => {
		const book = world.events.get(path)?.book?.path;
		return Boolean(book && world.books.has(book) && !inBook.has(book));
	};
	const placed = new Set([...members.values()].flatMap((paths) => [...paths]));
	const firstColumn = (row: PlotRow): number => {
		const i = row.cells.findIndex((cell) => cell.length > 0);
		return i < 0 ? Infinity : i;
	};
	const rows: PlotRow[] = [...world.threads.values()].sort(byName)
		.map((thread) => ({ thread, cells: cellsFor(shown.filter((e) => members.get(thread.path)?.has(e.path))) }))
		.filter(({ thread, cells }) => cells.some((cell) => cell.length > 0) || ![...(members.get(thread.path) ?? [])].some(inOtherBook));
	rows.sort((a, b) => {
		const [x, y] = [firstColumn(a), firstColumn(b)];
		return x === y ? 0 : x - y;
	});
	rows.push({ thread: null, cells: cellsFor(shown.filter((e) => !placed.has(e.path))) });
	return { columns, rows };
}

import { Change, Character, Stats, StoryEvent, World, compareDates } from './types';

/**
 * Whether `event` has happened by the time of `point`.
 * Null means the notes don't say: different planes, or nothing to compare.
 */
export function happenedBy(event: StoryEvent, point: StoryEvent): boolean | null {
	if (event.path === point.path) return true;
	const plane = event.plane?.path;
	if (!plane || plane !== point.plane?.path) return null;
	const byDate = event.when && point.when ? compareDates(event.when, point.when) : null;
	if (byDate) return byDate < 0;
	const sameBook = event.book?.path && event.book.path === point.book?.path;
	if (sameBook && event.chapter !== null && point.chapter !== null) return event.chapter <= point.chapter;
	return byDate === 0 ? true : null;
}

/** A point in the story: before anything changes, after everything has, or at an event. */
export type Moment = 'start' | 'end' | StoryEvent;

export interface CharacterState {
	stats: Stats;
	/** Book path to card. */
	cards: Map<string, string>;
	/** How many of the character's changes have happened. */
	applied: number;
	/** False when the character has changes but none can be placed relative to the chosen event. */
	placed: boolean;
}

export function usesCards(world: World, bookPath: string | null | undefined): boolean {
	return Boolean(bookPath && world.books.get(bookPath)?.cards);
}

/** The book a card change applies to: the event's book, or the character's only book with a deck. */
export function bookOfChange(world: World, character: Character, change: Change): string | null {
	const event = change.event.path ? world.events.get(change.event.path) : undefined;
	const mine = [event?.book?.path, ...new Set(character.books.map((b) => b.book.path))].filter((path) => usesCards(world, path));
	return mine[0] && (mine[0] === event?.book?.path || mine.length === 1) ? mine[0] : null;
}

/**
 * A character's stats and cards at a moment.
 *
 * Planes keep separate calendars, so the order of the Changes list is the
 * character's own order: the last change known to have happened brings every
 * change listed above it along.
 */
export function stateAt(world: World, character: Character, moment: Moment): CharacterState {
	const stats: Stats = { ...character.stats };
	const cards = new Map<string, string>();
	for (const { book, card } of character.books) if (book.path && card && usesCards(world, book.path)) cards.set(book.path, card);
	if (moment === 'start') return { stats, cards, applied: 0, placed: true };

	let applied = moment === 'end' ? character.changes.length : 0;
	let placed = moment === 'end' || character.changes.length === 0;
	if (moment !== 'end') {
		character.changes.forEach((change, i) => {
			const event = change.event.path ? world.events.get(change.event.path) : undefined;
			const happened = event ? happenedBy(event, moment) : null;
			if (happened !== null) placed = true;
			if (happened) applied = i + 1;
		});
	}
	for (const change of character.changes.slice(0, applied)) {
		Object.assign(stats, change.stats);
		const book = change.card ? bookOfChange(world, character, change) : null;
		if (book && change.card) cards.set(book, change.card);
	}
	return { stats, cards, applied, placed };
}

/** The books a character is in: those listed, plus any where a change gives them a card. */
export function booksOf(world: World, character: Character): Set<string> {
	const listed = character.books.map((b) => b.book.path);
	const given = character.changes.map((change) => (change.card ? bookOfChange(world, character, change) : null));
	return new Set([...listed, ...given].filter((path) => path !== null));
}

/** True once a character has died by the event, as far as one calendar can tell. */
export function isDeadBy(character: Character, point: StoryEvent): boolean {
	return Boolean(
		character.died && point.when && character.home?.path && character.home.path === point.plane?.path
		&& compareDates(character.died, point.when) <= 0,
	);
}

/** At the end, only a death the story reaches counts. */
export function isDeadAt(world: World, character: Character, moment: Moment): boolean {
	if (!character.died || moment === 'start') return false;
	return moment === 'end' ? [...world.events.values()].some((e) => isDeadBy(character, e)) : isDeadBy(character, moment);
}

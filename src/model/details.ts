/** What a hover card says about an event. */

import { showCard, Book, Character, Change, Hint, StoryEvent, Thread, Twist, World } from './types';

export interface EventDetails {
	planeName: string;
	book: Book | null;
	characters: string[];
	threads: { thread: Thread; opens: boolean; resolves: boolean }[];
	hints: { twist: Twist; hint: Hint }[];
	changes: { character: Character; text: string }[];
}

/** "str 50, K♠ (takes the throne)" */
export function showChange(world: World, change: Change): string {
	const values = world.format.stats.filter((s) => change.stats[s] !== undefined).map((s) => `${s} ${change.stats[s]}`);
	if (change.card) values.push(showCard(change.card));
	return values.length > 0 && change.note ? `${values.join(', ')} (${change.note})` : values.join(', ') || change.note;
}

export function eventDetails(world: World, event: StoryEvent): EventDetails {
	const { path } = event;
	const named = new Set(event.threads.map((t) => t.path));
	return {
		planeName: (event.plane?.path && world.planes.get(event.plane.path)?.name) || '',
		book: (event.book?.path ? world.books.get(event.book.path) : undefined) ?? null,
		characters: event.characters.map((ref) => (ref.path && world.characters.get(ref.path)?.name) || ref.text),
		threads: [...world.threads.values()].map((thread) => ({ thread, opens: thread.opens?.path === path, resolves: thread.resolves?.path === path }))
			.filter(({ thread, opens, resolves }) => opens || resolves || named.has(thread.path)),
		hints: [...world.twists.values()].flatMap((twist) => twist.hints.filter((hint) => hint.at?.path === path).map((hint) => ({ twist, hint }))),
		changes: [...world.characters.values()].flatMap((character) => character.changes.filter((change) => change.event.path === path)
			.map((change) => ({ character, text: showChange(world, change) }))),
	};
}

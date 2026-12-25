import { an, andList, count, listed, t } from '../i18n';
import { formulaProblem } from './formulas';
import { bookOfChange, happenedBy, isDeadBy, stateAt, usesCards } from './state';
import { compareReading, readingPlace, revealOf, showPlace } from './twists';
import { Character, Finding, HINT_HEADING, HintKind, Ref, Relationship, Rules, StoryEvent, World, compareDates, showCard } from './types';

type Check = (world: World, rules: Rules) => Finding[];

const CHECKS: Check[] = [
	brokenLinks, sharedNames, statValues, formulas, missingCards, cardClashes, lifespans, twoPlacesAtOnce, changeOrder,
	relationshipClashes, openThreads, eventPlanes, bookOrder, twists,
];

export function runChecks(world: World, rules: Rules): Finding[] {
	const all = [...world.readFindings, ...CHECKS.flatMap((check) => check(world, rules))];
	const order = { problem: 0, gap: 1 };
	// Plain comparison, because localeCompare can order names differently on another computer.
	const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
	return all.sort((a, b) =>
		order[a.severity] - order[b.severity] || compare(a.path, b.path) || (a.line ?? -1) - (b.line ?? -1)
		|| compare(a.message, b.message));
}

/** With one book there is nothing to put in order. */
function bookOrder(world: World): Finding[] {
	const books = [...world.books.values()];
	return books.length < 2 ? [] : books.filter(({ order }) => order === null).map(({ path }): Finding => ({
		severity: 'gap', path, message: t('No order yet, so the checks can\'t tell what readers have already seen by this book.'),
	}));
}

function brokenLinks(world: World): Finding[] {
	const found: Finding[] = [];
	const check = (path: string, ref: Ref | null, target: Map<string, unknown>, kind: string, line?: number): void => {
		if (!ref || (ref.path && target.has(ref.path))) return;
		const message = ref.path
			? t('[[{name}]] is linked as {a}, but that note isn\'t marked "story: {kind}".', { name: ref.text, a: an(kind), kind })
			: t('[[{name}]] is linked as {a}, but there is no note with that name.', { name: ref.text, a: an(kind) });
		found.push({ severity: 'problem', path, message, ...(line === undefined ? {} : { line }) });
	};
	for (const b of world.books.values()) for (const p of b.planes) check(b.path, p, world.planes, 'plane');
	for (const t of world.threads.values()) {
		check(t.path, t.opens, world.events, 'event');
		check(t.path, t.resolves, world.events, 'event');
	}
	for (const e of world.events.values()) {
		check(e.path, e.plane, world.planes, 'plane');
		check(e.path, e.book, world.books, 'book');
		for (const c of e.characters) check(e.path, c, world.characters, 'character');
		for (const t of e.threads) check(e.path, t, world.threads, 'thread');
	}
	const places = new Map<string, unknown>([...world.events, ...world.books]);
	for (const t of world.twists.values()) for (const h of t.hints) check(t.path, h.at, places, 'event or book', h.line);
	for (const c of world.characters.values()) {
		check(c.path, c.home, world.planes, 'plane');
		for (const b of c.books) check(c.path, b.book, world.books, 'book', b.line);
		for (const r of c.relationships) {
			check(c.path, r.other, world.characters, 'character', r.line);
			check(c.path, r.from, world.events, 'event', r.line);
			check(c.path, r.until, world.events, 'event', r.line);
		}
		for (const ch of c.changes) check(c.path, ch.event, world.events, 'event', ch.line);
	}
	return found;
}

function sharedNames(world: World): Finding[] {
	const owners = new Map<string, Character[]>();
	for (const c of world.characters.values()) {
		for (const name of new Set([c.name, ...c.aliases].map((n) => n.toLowerCase()))) {
			owners.set(name, [...(owners.get(name) ?? []), c]);
		}
	}
	const found: Finding[] = [];
	for (const [name, list] of owners) {
		const first = list[0] as Character;
		for (const other of list.slice(1)) {
			const shown = [other.name, ...other.aliases].find((n) => n.toLowerCase() === name) ?? name;
			found.push({
				severity: 'problem', path: other.path,
				message: t('The name "{name}" is also used by {other} ({path}). Merge them if they are the same person.', { name: shown, other: first.name, path: first.path }),
			});
		}
	}
	return found;
}

function statValues(world: World, { statMin, statMax }: Rules): Finding[] {
	const found: Finding[] = [];
	for (const c of world.characters.values()) {
		const { stats: names } = world.format;
		const missing = names.filter((s) => c.stats[s] === undefined);
		if (missing.length > 0) {
			found.push({
				severity: 'gap', path: c.path,
				message: missing.length === names.length ? t('No stats yet.') : t('Missing stats: {stats}.', { stats: listed(missing) }),
			});
		}
		const outside = (stats: Character['stats'], line?: number): void => {
			for (const s of names) {
				const value = stats[s];
				if (value === undefined || (value >= statMin && value <= statMax)) continue;
				found.push({
					severity: 'problem', path: c.path, message: t('{stat} is {value}, outside {min} to {max}.', { stat: s, value, min: statMin, max: statMax }),
					...(line === undefined ? {} : { line }),
				});
			}
		};
		outside(c.stats);
		for (const change of c.changes) outside(change.stats, change.line);
	}
	return found;
}

function formulas(world: World): Finding[] {
	return [...world.formulas.values()].flatMap((formula): Finding[] => {
		const problem = formulaProblem(formula, world.formulas, world.format.stats);
		return problem ? [{ severity: 'problem', path: formula.path, line: formula.line, message: `${t('{label}: ', { label: formula.name })}${problem}` }] : [];
	});
}

/** Only books marked "cards: true" have a deck, so the others never ask for cards. */
function missingCards(world: World): Finding[] {
	const found: Finding[] = [];
	const unmarked = new Set<string>();
	for (const c of world.characters.values()) {
		const seen = new Set<string>();
		for (const { book, card, line } of c.books) {
			if (book.path && seen.has(book.path)) {
				found.push({ severity: 'problem', path: c.path, line, message: t('{book} is listed twice. Keep one line per book.', { book: book.text }) });
			}
			if (book.path) seen.add(book.path);
			if (!card && usesCards(world, book.path)) found.push({ severity: 'gap', path: c.path, line, message: t('No card yet in {book}.', { book: book.text }) });
			if (card && book.path && world.books.has(book.path) && !usesCards(world, book.path)) unmarked.add(book.path);
		}
		for (const change of c.changes) {
			if (change.card && change.event.path && !bookOfChange(world, c, change)) {
				found.push({
					severity: 'problem', path: c.path, line: change.line,
					message: t('Can\'t tell which book this card change belongs to. Put {event} in a book that uses cards.', { event: change.event.text }),
				});
			}
		}
	}
	for (const path of unmarked) {
		found.push({ severity: 'problem', path, message: t('Characters have cards in this book, but it isn\'t marked "cards: true", so they aren\'t used.') });
	}
	return found;
}

/**
 * Two characters with one card at the same time. That can only begin at the
 * start of a book or when someone takes the card, so only those moments are
 * looked at, and only the characters who ever hold that card.
 */
function cardClashes(world: World): Finding[] {
	const starters = new Map<string, Character[]>();
	const everHeld = new Map<string, Set<Character>>();
	const taken: { key: string; taker: Character; event: StoryEvent }[] = [];
	const note = (key: string, c: Character): void => {
		everHeld.set(key, (everHeld.get(key) ?? new Set<Character>()).add(c));
	};
	for (const c of world.characters.values()) {
		for (const [book, card] of stateAt(world, c, 'start').cards) {
			const key = `${book}\n${card}`;
			starters.set(key, [...(starters.get(key) ?? []), c]);
			note(key, c);
		}
		for (const change of c.changes) {
			const event = change.event.path ? world.events.get(change.event.path) : undefined;
			const book = change.card && event ? bookOfChange(world, c, change) : null;
			if (!book || !event) continue;
			const key = `${book}\n${change.card}`;
			taken.push({ key, taker: c, event });
			note(key, c);
		}
	}

	const found: Finding[] = [];
	const reported = new Set<string>();
	const report = (key: string, a: Character, b: Character, from: StoryEvent | null): void => {
		const [first, other] = a.path < b.path ? [a, b] : [b, a];
		const id = `${key}\n${first.path}\n${other.path}`;
		if (reported.has(id)) return;
		reported.add(id);
		const [book, card] = key.split('\n') as [string, string];
		const about = { card: showCard(card), book: world.books.get(book)?.name ?? book, other: first.name };
		found.push({
			severity: 'problem', path: other.path,
			message: from ? t('Holds {card} in {book} at the same time as {other}, from {event}.', { ...about, event: from.name })
				: t('Holds {card} in {book} at the same time as {other}.', about),
		});
	};
	const holds = (c: Character, key: string, point: StoryEvent): boolean => {
		if (isDeadBy(c, point)) return false;
		const { cards, placed } = stateAt(world, c, point);
		if (!placed && c.changes.some((change) => change.card)) return false;
		const [book, card] = key.split('\n') as [string, string];
		return cards.get(book) === card;
	};

	for (const [key, list] of starters) for (const other of list.slice(1)) report(key, list[0] as Character, other, null);
	for (const { key, taker, event } of taken) {
		if (!holds(taker, key, event)) continue;
		for (const other of everHeld.get(key) ?? []) {
			if (other !== taker && holds(other, key, event)) report(key, taker, other, event);
		}
	}
	return found;
}

function lifespans(world: World): Finding[] {
	const found: Finding[] = [];
	for (const c of world.characters.values()) {
		if (c.born && c.died && compareDates(c.died, c.born) < 0) {
			found.push({ severity: 'problem', path: c.path, message: t('Died before being born.') });
		}
	}
	for (const e of world.events.values()) {
		if (!e.when) continue;
		for (const ref of e.characters) {
			const c = ref.path ? world.characters.get(ref.path) : undefined;
			if (!c || !c.home?.path || c.home.path !== e.plane?.path) continue;
			if (c.born && compareDates(e.when, c.born) < 0) {
				found.push({ severity: 'problem', path: e.path, message: t('{name} is in this event but hasn\'t been born yet.', { name: c.name }) });
			}
			if (c.died && compareDates(e.when, c.died) > 0) {
				found.push({ severity: 'problem', path: e.path, message: t('{name} is in this event but has already died.', { name: c.name }) });
			}
		}
	}
	return found;
}

function twoPlacesAtOnce(world: World): Finding[] {
	const found: Finding[] = [];
	const seen = new Map<string, StoryEvent>();
	const placeKey = (e: StoryEvent): string => (e.place?.path ?? e.place?.text ?? '').toLowerCase();
	for (const e of world.events.values()) {
		if (e.when?.length !== 3 || !e.place || !e.plane?.path) continue;
		for (const path of new Set(e.characters.map((c) => c.path))) {
			const c = path ? world.characters.get(path) : undefined;
			if (!c) continue;
			const key = `${c.path}\n${e.plane.path}\n${e.when.join('-')}`;
			const earlier = seen.get(key);
			if (!earlier) seen.set(key, e);
			else if (placeKey(earlier) !== placeKey(e)) {
				found.push({
					severity: 'gap', path: e.path,
					message: t('{name} is at {place} here and at {other} in {event} on the same day. Fine if they travelled.', {
						name: c.name, place: e.place.text, other: earlier.place?.text ?? '', event: earlier.name,
					}),
				});
			}
		}
	}
	return found;
}

function changeOrder(world: World): Finding[] {
	const found: Finding[] = [];
	for (const c of world.characters.values()) {
		const latest = new Map<string, StoryEvent>();
		for (const change of c.changes) {
			const event = change.event.path ? world.events.get(change.event.path) : undefined;
			const plane = event?.plane?.path;
			if (!event || !plane) continue;
			const before = latest.get(plane);
			if (before && before.path !== event.path && happenedBy(before, event) === false) {
				found.push({
					severity: 'problem', path: c.path, line: change.line,
					message: t('{event} happens before {other}, but is listed after it.', { event: event.name, other: before.name }),
				});
			} else {
				latest.set(plane, event);
			}
		}
	}
	return found;
}

function relationshipClashes(world: World, rules: Rules): Finding[] {
	interface Entry { from: Character; to: Character; rel: Relationship }
	const pairs = new Map<string, Entry[]>();
	for (const from of world.characters.values()) {
		for (const rel of from.relationships) {
			const to = rel.other.path ? world.characters.get(rel.other.path) : undefined;
			if (!to) continue;
			const key = [from.path, to.path].sort().join('\n');
			pairs.set(key, [...(pairs.get(key) ?? []), { from, to, rel }]);
		}
	}

	/** Every label that means the same thing seen from the other side. */
	const inverseOf = (label: string): string[] =>
		rules.inverses.flatMap(([a, b]) => (a === label ? [b] : b === label ? [a] : []));
	const opposed = (a: string, b: string): boolean =>
		rules.opposites.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
	/** Two one-way labels on the same side of a pair, such as "father of" and "parent of". */
	const sameSide = (a: string, b: string): boolean => {
		const inverses = inverseOf(a);
		if (inverses.length === 0 || inverses.includes(a)) return false;
		return a === b || inverseOf(b).some((label) => inverses.includes(label));
	};

	const eventAt = (ref: Ref | null): StoryEvent | undefined => (ref?.path ? world.events.get(ref.path) : undefined);
	const endsBefore = (a: Relationship, b: Relationship): boolean => {
		const end = eventAt(a.until);
		const start = eventAt(b.from);
		return Boolean(end && start && happenedBy(end, start));
	};
	/** Dated relationships whose order can't be worked out are given the benefit of the doubt. */
	const mayBeApart = (a: Relationship, b: Relationship): boolean => {
		if (endsBefore(a, b) || endsBefore(b, a)) return true;
		const unknown = (x: Relationship, y: Relationship): boolean => {
			const end = eventAt(x.until);
			const start = eventAt(y.from);
			return Boolean(x.until && y.from && (!end || !start || happenedBy(end, start) === null));
		};
		return unknown(a, b) || unknown(b, a);
	};

	const found: Finding[] = [];
	for (const entries of pairs.values()) {
		entries.forEach((a, i) => {
			for (const b of entries.slice(i + 1)) {
				const facing = a.from.path !== b.from.path;
				const both = { a: a.rel.label, noteA: a.from.name, b: b.rel.label, noteB: b.from.name };
				const at = { path: b.from.path, line: b.rel.line };
				if (mayBeApart(a.rel, b.rel)) continue;
				if (opposed(a.rel.label, b.rel.label)) {
					found.push({ severity: 'problem', ...at, message: t('"{a}" (in {noteA}) and "{b}" (in {noteB}) contradict each other. Add from and until events if it changed.', both) });
				} else if (facing && sameSide(a.rel.label, b.rel.label)) {
					found.push({ severity: 'problem', ...at, message: t('"{a}" (in {noteA}) and "{b}" (in {noteB}) can\'t both be true: each says they are the "{a}" one.', both) });
				} else if (facing && (a.rel.label === b.rel.label || inverseOf(a.rel.label).includes(b.rel.label))) {
					found.push({ severity: 'gap', ...at, message: t('This relationship is also written in {noteA}. Keep it in one note; it shows on both.', both) });
				}
			}
		});
	}
	return found;
}

function openThreads(world: World): Finding[] {
	const used = new Set([...world.events.values()].flatMap((e) => e.threads.map((ref) => ref.path)));
	const found: Finding[] = [];
	for (const thread of world.threads.values()) {
		if (!thread.resolves && (thread.opens || used.has(thread.path))) {
			found.push({ severity: 'gap', path: thread.path, message: t('This plotline opens but has no resolving event yet.') });
		}
	}
	return found;
}

function eventPlanes(world: World): Finding[] {
	return [...world.events.values()].filter((e) => !e.plane)
		.map((e) => ({ severity: 'gap', path: e.path, message: t('No plane yet, so this event can\'t be placed in time.') }));
}

/** Whether each twist is set up before it is revealed, as readers go through the books. */
function twists(world: World): Finding[] {
	const found: Finding[] = [];
	for (const twist of world.twists.values()) {
		const gap = (message: string): void => void found.push({ severity: 'gap', path: twist.path, message });
		const reveal = revealOf(twist);
		const end = reveal ? readingPlace(world, reveal) : null;
		const hidden = twist.hints.filter((h) => h.kind !== 'reveal');
		const before = new Set<HintKind>();
		const loose = new Map<HintKind, number>();
		let unsure = false;

		for (const hint of twist.hints) {
			if (hint.kind === 'reveal' && hint !== reveal) {
				found.push({ severity: 'gap', path: twist.path, line: hint.line, message: t('Only the first reveal is used. Make a separate twist for a second one.') });
			}
		}
		for (const hint of hidden) {
			const place = readingPlace(world, hint);
			if (!place) loose.set(hint.kind, (loose.get(hint.kind) ?? 0) + 1);
			if (!place || !end) continue;
			const order = compareReading(place, end);
			if (order === null) unsure = true;
			else if (order < 0) before.add(hint.kind);
			else if (order > 0) {
				found.push({
					severity: 'problem', path: twist.path, line: hint.line,
					message: t('This {kind} is in {place}, after the reveal in {end}.', { kind: t(hint.kind), place: showPlace(place), end: showPlace(end) }),
				});
			}
		}

		if (!twist.truth) gap(t('The truth isn\'t written down yet.'));
		if (!end) gap(t('The reveal has no place in a book yet.'));
		if (unsure) {
			gap(t('Can\'t tell whether everything here comes before the reveal. Give each place a chapter, and each book an order.'));
		} else if (end) {
			if (!before.has('clue')) gap(t('No clue comes before the reveal, so it may seem to come from nowhere.'));
			if (twist.believed && !before.has('false lead')) gap(t('No false lead comes before the reveal, so nothing points readers at what they should think.'));
		}
		const parts = [...loose].map(([kind, n]) => count(n, `{n} ${kind}`, `{n} ${HINT_HEADING[kind].toLowerCase()}`));
		if (parts.length > 0) gap(t('Not in a book yet: {hints}.', { hints: andList(parts) }));
		const unexplained = hidden.filter((h) => h.kind === 'false lead' && !h.meaning).length;
		if (unexplained > 0) gap(count(unexplained, '{n} false lead has no real explanation yet.', '{n} false leads have no real explanation yet.'));
	}
	return found;
}

/* ---------- Story Checks.md ---------- */

export const REPORT_MARK = '<!-- Written by the Story Deck plugin. Edits here are replaced. -->';

/** The same findings always give the same text, so two synced computers don't fight over the file. */
/** `read` says what the notes were read as, so a change to the format can be checked. */
export function reportText(findings: Finding[], read: string[] = []): string {
	const list = (severity: Finding['severity']): string[] => findings.filter((f) => f.severity === severity)
		.map((f) => `- \`${f.path}\`${f.line === undefined ? '' : ` line ${f.line + 1}`}: ${f.message}`);
	const problems = list('problem');
	const gaps = list('gap');
	return [
		REPORT_MARK, '# Story checks', '', ...(read.length > 0 ? [...read, ''] : []),
		`## Problems (${problems.length})`, ...(problems.length > 0 ? problems : ['None.']), '',
		`## Gaps and things to look at (${gaps.length})`, ...(gaps.length > 0 ? gaps : ['None.']), '',
	].join('\n');
}

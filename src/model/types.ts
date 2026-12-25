import { t } from '../i18n';
import type { Format } from './format';
import type { Formula } from './formulas';

export const KINDS = ['plane', 'book', 'character', 'event', 'thread', 'twist', 'formulas', 'format'] as const;
export type Kind = (typeof KINDS)[number];

/** The stats when the vault's format note doesn't list its own. */
export const DEFAULT_STATS = ['str', 'dex', 'int', 'cha', 'beauty', 'aura'];
export type Stats = Partial<Record<string, number>>;

/* ---------- Cards ---------- */

export const SUITS = ['S', 'H', 'D', 'C'] as const;
export type Suit = (typeof SUITS)[number];
export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_WORD: Record<Suit, string> = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
export const JOKERS = ['Joker1', 'Joker2'] as const;
const RANKS_LOW_TO_HIGH = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/** Ranks from most to least important. */
export function ranks(aceHigh: boolean): string[] {
	const down = [...RANKS_LOW_TO_HIGH].reverse();
	return aceHigh ? ['A', ...down] : [...down, 'A'];
}

const RANK_WORD: Record<string, string> = {
	ACE: 'A', KING: 'K', QUEEN: 'Q', JACK: 'J', TEN: '10', NINE: '9', EIGHT: '8', SEVEN: '7', SIX: '6', FIVE: '5', FOUR: '4', THREE: '3', TWO: '2',
};

/** By the first character of its name. */
const SUIT_CHINESE: Record<string, Suit> = { 黑: 'S', 红: 'H', 方: 'D', 梅: 'C', 草: 'C' };

/** Returns the canonical code (9S, 10H, Joker1), or null if the text is not a card. Reads "Jack of Spades" and "黑桃J" too. */
export function parseCard(text: string): string | null {
	const chinese = /^(?:(黑桃|红桃|红心|方块|方片|梅花|草花)\s*(10|[2-9]|[AJQKajqk])|(大王)|(小王))$/.exec(text.trim());
	if (chinese) return chinese[3] ? 'Joker1' : chinese[4] ? 'Joker2' : (chinese[2] as string).toUpperCase() + SUIT_CHINESE[(chinese[1] as string)[0] as string];
	const words = /^(?:THE\s+)?(\w+)\s+OF\s+(SPADE|HEART|DIAMOND|CLUB)S?$/.exec(text.trim().toUpperCase());
	const t = words ? `${RANK_WORD[words[1] as string] ?? words[1]}${(words[2] as string)[0]}` : text.trim().toUpperCase();
	const joker = /^JOKER\s*([12])$/.exec(t);
	if (joker) return `Joker${joker[1]}`;
	const m = /^(10|[2-9]|[AJQK])\s*([SHDC♠♥♦♣])\uFE0F?$/.exec(t);
	if (!m) return null;
	const suit = SUITS.find((s) => s === m[2] || SUIT_SYMBOL[s] === m[2]);
	return suit ? `${m[1]}${suit}` : null;
}

export function suitOf(card: string): Suit | null {
	return SUITS.find((s) => card.endsWith(s)) ?? null;
}

/** 9S becomes 9♠. */
export function showCard(card: string): string {
	const suit = suitOf(card);
	return suit ? card.slice(0, -1) + SUIT_SYMBOL[suit] : card === 'Joker1' ? t('Joker 1') : t('Joker 2');
}

/* ---------- Dates in a plane's own calendar ---------- */

/** Year, then optional month and day. Made-up calendars may have more than 12 months. */
export type StoryDate = readonly number[];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY_FIRST = new RegExp(`^(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?)?${MONTH},?\\s+(\\d{1,7})$`);
const MONTH_FIRST = new RegExp(`^${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{1,7})$`);

/** Reads "1187", "1187-10-02", "2 October 1187", "October 2, 1187", "1187 AD", "44 BC" and "1187年10月2日". */
export function parseDate(value: unknown): StoryDate | null {
	const text = String(value).trim().toLowerCase();
	const chinese = /^(?:公元)?(前)?\s*(\d{1,7})\s*年(?:\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*[日号])?)?$/.exec(text);
	if (chinese) return [Number(chinese[2]) * (chinese[1] ? -1 : 1), ...[chinese[3], chinese[4]].filter((part) => part !== undefined).map(Number)];
	const plain = text.replace(/^(?:c\.|ca\.|circa)\s*/, '').replace(/^ad\s+|\s*(?:ad|ce|bce?)$/g, '');
	const before = /\d\s*bce?$/.test(text);
	const year = (part: string | undefined): number => (before ? -Number(part) : Number(part));
	const month = (part: string | undefined): number => MONTHS.indexOf((part as string).slice(0, 3)) + 1;
	const day = DAY_FIRST.exec(plain);
	if (day) return [year(day[3]), month(day[2]), ...(day[1] ? [Number(day[1])] : [])];
	const named = MONTH_FIRST.exec(plain);
	if (named) return [year(named[3]), month(named[1]), Number(named[2])];
	const m = /^(-?\d{1,7})(?:-(\d{1,2})(?:-(\d{1,3}))?)?$/.exec(plain);
	if (!m) return null;
	return [year(m[1]), ...[m[2], m[3]].filter((part) => part !== undefined).map(Number)];
}

/**
 * Compares only the parts both dates have, so 1187 and 1187-10-02 compare as 0:
 * the notes don't say which came first.
 */
export function compareDates(a: StoryDate, b: StoryDate): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		const diff = (a[i] as number) - (b[i] as number);
		if (diff !== 0) return Math.sign(diff);
	}
	return 0;
}

/* ---------- Notes ---------- */

/** A link as written, plus the note it points at (null if there is no such note). */
export interface Ref {
	text: string;
	path: string | null;
}

export interface RawNote {
	path: string;
	/** Undefined when the properties block exists but can't be read. */
	frontmatter: Record<string, unknown> | undefined;
	content: string;
	tags?: string[];
}

interface Base {
	path: string;
	name: string;
}

export interface Plane extends Base {
	kind: 'plane';
}

export interface Book extends Base {
	kind: 'book';
	planes: Ref[];
	order: number | null;
	/** Whether this book uses the deck of cards. */
	cards: boolean;
}

export interface Appearance {
	book: Ref;
	card: string | null;
	/** Undefined when it doesn't come from a line under Books. */
	line: number | undefined;
}

export interface Relationship {
	label: string;
	other: Ref;
	from: Ref | null;
	until: Ref | null;
	line: number;
}

export interface Change {
	event: Ref;
	stats: Stats;
	card: string | null;
	note: string;
	line: number;
}

export interface Character extends Base {
	kind: 'character';
	aliases: string[];
	home: Ref | null;
	born: StoryDate | null;
	died: StoryDate | null;
	stats: Stats;
	books: Appearance[];
	relationships: Relationship[];
	changes: Change[];
}

export interface StoryEvent extends Base {
	kind: 'event';
	plane: Ref | null;
	when: StoryDate | null;
	place: Ref | null;
	book: Ref | null;
	chapter: number | null;
	characters: Ref[];
	threads: Ref[];
	/** How the note's own text begins. */
	about: string;
}

export interface Thread extends Base {
	kind: 'thread';
	opens: Ref | null;
	resolves: Ref | null;
}

/** The headings these are written under are in HINT_HEADING. */
export const HINT_KINDS = ['clue', 'false lead', 'guess', 'reveal'] as const;
export type HintKind = (typeof HINT_KINDS)[number];
export const HINT_HEADING: Record<HintKind, string> = { clue: 'Clues', 'false lead': 'False leads', guess: 'Guesses', reveal: 'Reveal' };
export const HINT_NAME: Record<HintKind, string> = { clue: 'Clue', 'false lead': 'False lead', guess: 'Guess', reveal: 'Reveal' };

/** For "3 planes" and so on. A thread is called a plotline everywhere the author sees it. */
export const KIND_PLURAL: Record<Kind, string> = {
	plane: 'planes', book: 'books', character: 'characters', event: 'events', thread: 'plotlines', twist: 'twists', formulas: 'formulas', format: 'format',
};

/** A step of a twist: a clue to the truth, a false lead away from it, what readers guess by then, or the reveal. */
export interface Hint {
	kind: HintKind;
	/** The event or book it is in. Null when it has no place yet. */
	at: Ref | null;
	/** Only used with a book. An event has its own chapter. */
	chapter: number | null;
	/** What readers see, or what they guess. */
	text: string;
	/** What it really means. */
	meaning: string;
	line: number;
	/** The list item exactly as written. */
	raw: string;
}

/** Something readers are led to think, and the truth behind it. */
export interface Twist extends Base {
	kind: 'twist';
	believed: string;
	truth: string;
	hints: Hint[];
}

/** "problem" is wrong or contradictory. "gap" is missing, or only worth a look. */
export type Severity = 'problem' | 'gap';

export interface Finding {
	severity: Severity;
	path: string;
	/** Zero-based line in the note, when the finding is about one line. */
	line?: number;
	message: string;
}

export interface World {
	/** What this vault calls things. */
	format: Format;
	planes: Map<string, Plane>;
	books: Map<string, Book>;
	characters: Map<string, Character>;
	events: Map<string, StoryEvent>;
	threads: Map<string, Thread>;
	twists: Map<string, Twist>;
	/** Lower-case name to formula, in the order they are written. */
	formulas: Map<string, Formula>;
	/** The note new formulas go in, if there is one. */
	formulasPath: string | null;
	/** Findings from reading the notes, before any checks across notes. */
	readFindings: Finding[];
}

export interface Rules {
	statMin: number;
	statMax: number;
	/** Pairs such as ["mentor of", "student of"]. */
	inverses: [string, string][];
	/** Pairs that can't both be true at once, such as ["ally of", "enemy of"]. */
	opposites: [string, string][];
}
